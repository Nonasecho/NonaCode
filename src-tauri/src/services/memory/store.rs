use std::{
    collections::HashSet,
    fs::{self, OpenOptions},
    io::{Read, Write},
    path::{Component, Path, PathBuf},
    sync::{
        atomic::{AtomicU32, Ordering},
        Mutex,
    },
    time::{Duration, SystemTime},
};

use anyhow::{Context, Result};
use chrono::{SecondsFormat, Utc};
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    db::AppDatabase,
    services::{error::ServiceError, workspace_files::fs_util::is_link_like},
};

use super::{catalog, paths, schema};

/// Discriminator byte length appended to a slug-derived memory id.
const ID_DISCRIMINATOR_LEN: usize = 8;

/// Per-memory body file directory under the memory root.
const BODIES_DIR: &str = "bodies";

/// Only reclaim crash leftovers after they have been unreferenced for long
/// enough that another process cannot plausibly still be publishing them.
const ORPHAN_BODY_GRACE: Duration = Duration::from_secs(24 * 60 * 60);
const BODY_FILE_PREFIX: &str = "memory-body-";
const BODY_FILE_SUFFIX: &str = ".md";
const BODY_TEMP_PREFIX: &str = ".memory-body-";
const BODY_TEMP_SUFFIX: &str = ".tmp";
const BODY_STAGE_ATTEMPTS: usize = 16;

#[derive(Debug)]
pub struct MemoryStore {
    root_dir: PathBuf,
    global_scope_dir: PathBuf,
    projects_scope_dir: PathBuf,
    bodies_dir: PathBuf,
    limits: MemoryLimits,
    mutation_guard: Mutex<()>,
    body_read_count: AtomicU32,
}

#[derive(Debug, Clone, Copy, Serialize)]
pub struct MemoryLimits {
    pub max_body_bytes: usize,
    pub max_daily_body_bytes: usize,
    pub daily_near_limit_bytes: usize,
    pub max_scope_entries: usize,
    pub default_daily_retention_days: i64,
    pub recent_days_limit: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryCapabilities {
    pub adapter: &'static str,
    pub persistence: &'static str,
    pub search: &'static str,
    pub scope: &'static str,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryRelationCounts {
    pub supersedes: i64,
    pub conflicts_with: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemorySummaryDto {
    pub id: String,
    pub revision: i64,
    pub slug: String,
    pub scope: String,
    pub workspace_path: Option<String>,
    pub r#type: String,
    pub description: String,
    pub confidence: String,
    pub confidence_auto_downgraded: bool,
    pub review_status: String,
    pub source_quote: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub relation_counts: MemoryRelationCounts,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryRelationDto {
    pub kind: String,
    pub target_id: Option<String>,
    pub target_slug: String,
    pub target_description: Option<String>,
    pub availability: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryDetailDto {
    #[serde(flatten)]
    pub summary: MemorySummaryDto,
    pub body: String,
    pub reasoning: Option<String>,
    pub aliases: Vec<String>,
    pub relations: Vec<MemoryRelationDto>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryMatchDto {
    pub field: String,
    pub excerpt: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryBrowseItemDto {
    pub memory: MemorySummaryDto,
    pub match_field: Option<MemoryMatchDto>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryBrowsePageDto {
    pub catalog_revision: i64,
    pub workspace_path: String,
    pub normalized_query: String,
    pub scope_filter: String,
    pub type_filter: String,
    pub items: Vec<MemoryBrowseItemDto>,
    pub total: i64,
    pub next_cursor: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryBrowseInputDto {
    pub workspace_path: String,
    pub query: String,
    pub scope_filter: String,
    pub type_filter: String,
    pub cursor: Option<String>,
    pub limit: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryReadInputDto {
    pub workspace_path: String,
    pub memory_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryRelationDraftDto {
    pub kind: String,
    pub target_slug: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryEditableDraftDto {
    pub description: String,
    pub body: String,
    pub confidence: String,
    pub source_quote: Option<String>,
    pub reasoning: Option<String>,
    pub aliases: Vec<String>,
    pub relations: Vec<MemoryRelationDraftDto>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryCreateDraftDto {
    pub slug: String,
    pub scope: String,
    pub r#type: String,
    #[serde(flatten)]
    pub editable: MemoryEditableDraftDto,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryCreateInputDto {
    pub action: String,
    pub workspace_path: String,
    pub expected_catalog_revision: i64,
    pub draft: MemoryCreateDraftDto,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryUpdateInputDto {
    pub action: String,
    pub workspace_path: String,
    pub memory_id: String,
    pub expected_memory_revision: i64,
    pub draft: MemoryEditableDraftDto,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryDeleteInputDto {
    pub action: String,
    pub workspace_path: String,
    pub memory_id: String,
    pub expected_catalog_revision: i64,
    pub expected_memory_revision: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryAcceptInputDto {
    pub action: String,
    pub workspace_path: String,
    pub memory_id: String,
    pub expected_memory_revision: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryCreateResultDto {
    pub action: String,
    pub catalog_revision: i64,
    pub memory: MemoryDetailDto,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryUpdateResultDto {
    pub action: String,
    pub catalog_revision: i64,
    pub memory: MemoryDetailDto,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryDeleteResultDto {
    pub action: String,
    pub catalog_revision: i64,
    pub deleted_memory_id: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryAcceptResultDto {
    pub action: String,
    pub catalog_revision: i64,
    pub memory: MemoryDetailDto,
}

impl MemoryStore {
    pub fn new(data_dir: impl AsRef<Path>) -> Self {
        let data_dir = data_dir.as_ref();
        let root_dir = paths::memory_root(data_dir);
        let global_scope_dir = paths::global_scope_dir(data_dir);
        let projects_scope_dir = paths::projects_scope_dir(data_dir);
        let bodies_dir = root_dir.join(BODIES_DIR);
        Self {
            root_dir,
            global_scope_dir,
            projects_scope_dir,
            bodies_dir,
            limits: MemoryLimits {
                max_body_bytes: schema::MAX_BODY_BYTES,
                max_daily_body_bytes: schema::MAX_DAILY_BODY_BYTES,
                daily_near_limit_bytes: schema::DAILY_NEAR_LIMIT_BYTES,
                max_scope_entries: schema::MAX_SCOPE_ENTRIES,
                default_daily_retention_days: schema::DEFAULT_DAILY_RETENTION_DAYS,
                recent_days_limit: schema::RECENT_DAYS_LIMIT,
            },
            mutation_guard: Mutex::new(()),
            body_read_count: AtomicU32::new(0),
        }
    }

    pub fn root_dir(&self) -> &Path {
        &self.root_dir
    }

    pub fn global_scope_dir(&self) -> &Path {
        &self.global_scope_dir
    }

    pub fn projects_scope_dir(&self) -> &Path {
        &self.projects_scope_dir
    }

    pub fn limits(&self) -> MemoryLimits {
        self.limits
    }

    pub fn capabilities(&self) -> MemoryCapabilities {
        MemoryCapabilities {
            adapter: "tauri",
            persistence: "filesystem",
            search: "fts-trigram",
            scope: "application",
        }
    }

    /// Creates the app-owned directories and reclaims old, unreferenced body
    /// files left behind by an interrupted cross-store mutation.
    pub fn initialize(&self, db: &AppDatabase) -> Result<()> {
        fs::create_dir_all(&self.root_dir)
            .with_context(|| format!("create memory root {}", self.root_dir.display()))?;
        fs::create_dir_all(&self.bodies_dir)
            .with_context(|| format!("create memory bodies dir {}", self.bodies_dir.display()))?;
        self.cleanup_orphaned_bodies(db, ORPHAN_BODY_GRACE)?;
        Ok(())
    }

    pub fn browse(
        &self,
        db: &AppDatabase,
        input: &MemoryBrowseInputDto,
    ) -> Result<MemoryBrowsePageDto> {
        let _guard = self.lock_catalog();
        validate_browse_input(input)?;
        let workspace_path = canonical_workspace(&input.workspace_path);
        let normalized_query = normalize_query(&input.query);
        db.with_memory_index_read(|conn| {
            let catalog_revision = catalog::read_catalog_revision(conn)?;
            let candidates = collect_browse_candidates(
                self,
                conn,
                &workspace_path,
                &input.scope_filter,
                &input.type_filter,
                &normalized_query,
            )?;
            let total = candidates.len() as i64;
            let offset = cursor_offset(input.cursor.as_deref(), catalog_revision)?;
            let usize_offset = offset as usize;
            if usize_offset > candidates.len() {
                return Err(ServiceError::validation(
                    "cursor",
                    "Memory cursor exceeds the filtered result count",
                )
                .into());
            }
            let end = (usize_offset + input.limit as usize).min(candidates.len());
            let page: Vec<MemoryBrowseItemDto> = candidates[usize_offset..end]
                .iter()
                .map(project_browse_item)
                .collect();
            let next_offset = end as i64;
            Ok(MemoryBrowsePageDto {
                catalog_revision,
                workspace_path: input.workspace_path.clone(),
                normalized_query,
                scope_filter: input.scope_filter.clone(),
                type_filter: input.type_filter.clone(),
                items: page,
                total,
                next_cursor: cursor_from_offset(next_offset, total, catalog_revision),
            })
        })
    }

    pub fn read(&self, db: &AppDatabase, input: &MemoryReadInputDto) -> Result<MemoryDetailDto> {
        let _guard = self.lock_catalog();
        validate_read_input(input)?;
        let workspace_path = canonical_workspace(&input.workspace_path);
        db.with_memory_index_read(|conn| {
            let row = load_memory_row(conn, &input.memory_id)
                .ok_or_else(|| ServiceError::not_found("memory", "Memory entry was not found"))?;
            if !row_visible(&row, &workspace_path) {
                return Err(ServiceError::not_found("memory", "Memory entry was not found").into());
            }
            let body = self.read_body(&row).context("read Memory body")?;
            project_detail(conn, row, body)
        })
    }

    pub fn create(
        &self,
        db: &AppDatabase,
        input: &MemoryCreateInputDto,
    ) -> Result<MemoryCreateResultDto> {
        let _guard = self.lock_catalog();
        validate_create_input(input)?;
        let workspace_path = canonical_workspace(&input.workspace_path);
        let timestamp = now_iso();
        db.with_memory_index_mut(|conn| {
            let tx = conn
                .transaction()
                .context("start Memory create transaction")?;
            let catalog_revision = catalog::read_catalog_revision(&tx)?;
            if catalog_revision != input.expected_catalog_revision {
                return Err(ServiceError::validation(
                    "expectedCatalogRevision",
                    "Memory catalog revision is stale",
                )
                .into());
            }
            let count: i64 = tx
                .query_row("SELECT COUNT(*) FROM memory_meta", [], |row| row.get(0))
                .context("count Memory entries")?;
            if count >= MAX_ENTRIES as i64 {
                return Err(ServiceError::validation("catalog", "Memory catalog is full").into());
            }
            let exists: bool = tx
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM memory_meta WHERE slug = ?1)",
                    params![input.draft.slug],
                    |row| row.get(0),
                )
                .context("check Memory slug collision")?;
            if exists {
                return Err(ServiceError::validation("slug", "Memory slug already exists").into());
            }
            let id = generate_memory_id(&tx, &input.draft.slug)?;
            let workspace_for_row = if input.draft.scope == "project" {
                Some(workspace_path.as_str())
            } else {
                None
            };
            let resolved = resolve_confidence(
                &input.draft.editable.confidence,
                &input.draft.editable.source_quote,
            );
            let relations = materialize_relations(
                &tx,
                &input.draft.editable.relations,
                RelationSource {
                    id: &id,
                    slug: &input.draft.slug,
                    scope: &input.draft.scope,
                    workspace_path: workspace_for_row,
                },
            )?;
            let staged_body = self.stage_body(&input.draft.editable.body)?;
            let result = self.persist_create(
                &tx,
                &CreateRow {
                    id: &id,
                    slug: &input.draft.slug,
                    scope: &input.draft.scope,
                    workspace_path: workspace_for_row,
                    r#type: &input.draft.r#type,
                    editable: &input.draft.editable,
                    resolved: &resolved,
                    relations: &relations,
                    body_path: staged_body.body_path(),
                    timestamp: &timestamp,
                },
            )?;
            catalog::bump_catalog_revision(&tx)?;
            tx.commit().context("commit Memory create")?;
            staged_body.commit();
            Ok(MemoryCreateResultDto {
                action: "create".to_string(),
                catalog_revision: catalog_revision + 1,
                memory: result,
            })
        })
    }

    pub fn update(
        &self,
        db: &AppDatabase,
        input: &MemoryUpdateInputDto,
    ) -> Result<MemoryUpdateResultDto> {
        let _guard = self.lock_catalog();
        validate_update_input(input)?;
        let workspace_path = canonical_workspace(&input.workspace_path);
        let timestamp = now_iso();
        db.with_memory_index_mut(|conn| {
            let tx = conn
                .transaction()
                .context("start Memory update transaction")?;
            let catalog_revision = catalog::read_catalog_revision(&tx)?;
            let row = load_memory_row(&tx, &input.memory_id)
                .ok_or_else(|| ServiceError::not_found("memory", "Memory entry was not found"))?;
            if !row_visible(&row, &workspace_path) {
                return Err(ServiceError::not_found("memory", "Memory entry was not found").into());
            }
            if row.revision != input.expected_memory_revision {
                return Err(ServiceError::validation(
                    "expectedMemoryRevision",
                    "Memory revision is stale",
                )
                .into());
            }
            let resolved = resolve_confidence(&input.draft.confidence, &input.draft.source_quote);
            let relations = materialize_relations(
                &tx,
                &input.draft.relations,
                RelationSource {
                    id: &row.id,
                    slug: &row.slug,
                    scope: &row.scope,
                    workspace_path: row.workspace_path.as_deref(),
                },
            )?;
            let next_revision = input.expected_memory_revision + 1;
            let staged_body = self.stage_body(&input.draft.body)?;
            update_meta_row(
                &tx,
                &row.id,
                next_revision,
                staged_body.body_path(),
                &input.draft,
                &resolved,
                &relations,
                &timestamp,
                &input.draft.body,
            )?;
            let updated_row = load_memory_row(&tx, &row.id)
                .ok_or_else(|| ServiceError::not_found("memory", "Memory entry was not found"))?;
            let body = self.read_body(&updated_row)?;
            let detail = project_detail(&tx, updated_row, body)?;
            tx.commit().context("commit Memory update")?;
            let body_path = staged_body.commit();
            if row.body_path != body_path {
                self.remove_body_best_effort(&row.body_path, &row.id, "superseded");
            }
            Ok(MemoryUpdateResultDto {
                action: "update".to_string(),
                catalog_revision,
                memory: detail,
            })
        })
    }

    pub fn delete(
        &self,
        db: &AppDatabase,
        input: &MemoryDeleteInputDto,
    ) -> Result<MemoryDeleteResultDto> {
        let _guard = self.lock_catalog();
        validate_delete_input(input)?;
        let workspace_path = canonical_workspace(&input.workspace_path);
        db.with_memory_index_mut(|conn| {
            let tx = conn
                .transaction()
                .context("start Memory delete transaction")?;
            let catalog_revision = catalog::read_catalog_revision(&tx)?;
            if catalog_revision != input.expected_catalog_revision {
                return Err(ServiceError::validation(
                    "expectedCatalogRevision",
                    "Memory catalog revision is stale",
                )
                .into());
            }
            let row = load_memory_row(&tx, &input.memory_id)
                .ok_or_else(|| ServiceError::not_found("memory", "Memory entry was not found"))?;
            if !row_visible(&row, &workspace_path) {
                return Err(ServiceError::not_found("memory", "Memory entry was not found").into());
            }
            if row.revision != input.expected_memory_revision {
                return Err(ServiceError::validation(
                    "expectedMemoryRevision",
                    "Memory revision is stale",
                )
                .into());
            }
            remove_fts_rows(&tx, &row.id)?;
            let removed = tx
                .execute("DELETE FROM memory_meta WHERE id = ?1", params![row.id])
                .context("delete Memory meta row")?;
            if removed == 0 {
                return Err(ServiceError::not_found("memory", "Memory entry was not found").into());
            }
            catalog::bump_catalog_revision(&tx)?;
            tx.commit().context("commit Memory delete")?;
            self.remove_body_best_effort(&row.body_path, &row.id, "deleted");
            Ok(MemoryDeleteResultDto {
                action: "delete".to_string(),
                catalog_revision: catalog_revision + 1,
                deleted_memory_id: row.id,
            })
        })
    }

    pub fn accept(
        &self,
        db: &AppDatabase,
        input: &MemoryAcceptInputDto,
    ) -> Result<MemoryAcceptResultDto> {
        let _guard = self.lock_catalog();
        validate_accept_input(input)?;
        let workspace_path = canonical_workspace(&input.workspace_path);
        let timestamp = now_iso();
        db.with_memory_index_mut(|conn| {
            let tx = conn
                .transaction()
                .context("start Memory accept transaction")?;
            let catalog_revision = catalog::read_catalog_revision(&tx)?;
            let row = load_memory_row(&tx, &input.memory_id)
                .ok_or_else(|| ServiceError::not_found("memory", "Memory entry was not found"))?;
            if !row_visible(&row, &workspace_path) {
                return Err(ServiceError::not_found("memory", "Memory entry was not found").into());
            }
            if row.revision != input.expected_memory_revision {
                return Err(ServiceError::validation(
                    "expectedMemoryRevision",
                    "Memory revision is stale",
                )
                .into());
            }
            if row.r#type == "daily" || row.review_status != "unreviewed" {
                return Err(ServiceError::validation(
                    "reviewStatus",
                    "Only unreviewed ordinary Memory can be accepted",
                )
                .into());
            }
            update_review_status(
                &tx,
                &row.id,
                input.expected_memory_revision + 1,
                "reviewed",
                &timestamp,
            )?;
            let accepted_row = load_memory_row(&tx, &row.id)
                .ok_or_else(|| ServiceError::not_found("memory", "Memory entry was not found"))?;
            let body = self.read_body(&accepted_row)?;
            let detail = project_detail(&tx, accepted_row, body)?;
            tx.commit().context("commit Memory accept")?;
            Ok(MemoryAcceptResultDto {
                action: "accept".to_string(),
                catalog_revision,
                memory: detail,
            })
        })
    }

    fn resolve_body_path(&self, body_path: &str) -> Result<PathBuf> {
        let mut components = Path::new(body_path).components();
        let is_single_normal =
            matches!(components.next(), Some(Component::Normal(_))) && components.next().is_none();
        if !is_single_normal || !is_supported_body_name(body_path) {
            return Err(ServiceError::validation(
                "bodyPath",
                "Memory body path is outside the app-owned body store",
            )
            .into());
        }
        Ok(self.bodies_dir.join(body_path))
    }

    /// Writes a new immutable body to a globally unique, create-new path. Until
    /// the SQLite transaction commits the RAII guard removes it on every error
    /// path; an interrupted process is reconciled during the next initialize.
    fn stage_body(&self, body: &str) -> Result<StagedBody> {
        validate_body(body)?;
        for _ in 0..BODY_STAGE_ATTEMPTS {
            let body_path = format!(
                "{BODY_FILE_PREFIX}{}{BODY_FILE_SUFFIX}",
                Uuid::new_v4().simple()
            );
            let target = self.bodies_dir.join(&body_path);
            let mut file = match OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&target)
            {
                Ok(file) => file,
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(error) => {
                    return Err(anyhow::Error::new(error).context("create staged Memory body"))
                }
            };
            let outcome = file
                .write_all(body.as_bytes())
                .context("write staged Memory body")
                .and_then(|()| file.sync_all().context("sync staged Memory body"));
            if let Err(error) = outcome {
                drop(file);
                let _ = fs::remove_file(&target);
                return Err(error);
            }
            return Ok(StagedBody::new(body_path, target));
        }
        Err(
            ServiceError::conflict("memory_body", "unable to reserve a unique Memory body file")
                .into(),
        )
    }

    fn read_body(&self, row: &MemoryRow) -> Result<String> {
        let path = self.resolve_body_path(&row.body_path)?;
        let metadata = match fs::symlink_metadata(&path) {
            Ok(metadata) => metadata,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(String::new()),
            Err(error) => {
                return Err(anyhow::Error::new(error)
                    .context(format!("inspect Memory body for {}", row.id)))
            }
        };
        if is_link_like(&metadata) || !metadata.is_file() {
            return Err(ServiceError::validation(
                "bodyPath",
                "Memory body path must reference a regular app-owned file",
            )
            .into());
        }
        if metadata.len() > self.limits.max_body_bytes as u64 {
            return Err(
                ServiceError::validation("body", "Memory body exceeds the bounded size").into(),
            );
        }
        let mut bytes = Vec::new();
        let mut file =
            fs::File::open(&path).with_context(|| format!("open Memory body for {}", row.id))?;
        Read::by_ref(&mut file)
            .take(self.limits.max_body_bytes as u64 + 1)
            .read_to_end(&mut bytes)
            .with_context(|| format!("read Memory body for {}", row.id))?;
        if bytes.len() > self.limits.max_body_bytes {
            return Err(
                ServiceError::validation("body", "Memory body exceeds the bounded size").into(),
            );
        }
        let content = String::from_utf8(bytes)
            .with_context(|| format!("decode Memory body for {}", row.id))?;
        Ok(content)
    }

    /// Best-effort body read for browse field-priority matching.
    ///
    /// Skips size validation (browse tolerates oversized bodies for excerpt
    /// projection) and counts every read for test observability — the no-query
    /// browse path must perform zero body reads.
    fn read_body_for_match(&self, body_path: &str) -> Option<String> {
        self.body_read_count.fetch_add(1, Ordering::Relaxed);
        let path = self.resolve_body_path(body_path).ok()?;
        let metadata = fs::symlink_metadata(&path).ok()?;
        if is_link_like(&metadata) || !metadata.is_file() {
            return None;
        }
        fs::read_to_string(&path).ok()
    }

    fn remove_body_best_effort(&self, body_path: &str, memory_id: &str, reason: &'static str) {
        let path = match self.resolve_body_path(body_path) {
            Ok(path) => path,
            Err(error) => {
                tracing::warn!(target: "memory", %memory_id, reason, error = %error, "refusing to remove invalid Memory body path");
                return;
            }
        };
        if let Err(error) = fs::remove_file(path) {
            if error.kind() != std::io::ErrorKind::NotFound {
                tracing::warn!(target: "memory", %memory_id, reason, error = %error, "failed to reclaim committed Memory body");
            }
        }
    }

    fn cleanup_orphaned_bodies(&self, db: &AppDatabase, grace: Duration) -> Result<()> {
        let referenced = db.with_memory_index_read(|conn| {
            let mut statement = conn
                .prepare("SELECT body_path FROM memory_meta")
                .context("prepare referenced Memory body query")?;
            let rows = statement
                .query_map([], |row| row.get::<_, String>(0))
                .context("query referenced Memory bodies")?;
            let mut paths = HashSet::new();
            for row in rows {
                paths.insert(row.context("read referenced Memory body path")?);
            }
            Ok(paths)
        })?;
        let now = SystemTime::now();
        for entry in fs::read_dir(&self.bodies_dir).context("scan Memory body store")? {
            let entry = match entry {
                Ok(entry) => entry,
                Err(error) => {
                    tracing::warn!(target: "memory", error = %error, "failed to inspect Memory body entry during recovery");
                    continue;
                }
            };
            let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
                continue;
            };
            if referenced.contains(&name) || !is_owned_orphan_name(&name) {
                continue;
            }
            let metadata = match fs::symlink_metadata(entry.path()) {
                Ok(metadata) => metadata,
                Err(error) => {
                    tracing::warn!(target: "memory", error = %error, "failed to inspect orphaned Memory body");
                    continue;
                }
            };
            if !metadata.file_type().is_file() {
                continue;
            }
            let old_enough = metadata
                .modified()
                .ok()
                .and_then(|modified| now.duration_since(modified).ok())
                .is_some_and(|age| age >= grace);
            if !old_enough {
                continue;
            }
            if let Err(error) = fs::remove_file(entry.path()) {
                tracing::warn!(target: "memory", %name, error = %error, "failed to reclaim orphaned Memory body");
            }
        }
        Ok(())
    }

    #[cfg(test)]
    pub(crate) fn body_read_count(&self) -> u32 {
        self.body_read_count.load(Ordering::Relaxed)
    }

    fn lock_catalog(&self) -> std::sync::MutexGuard<'_, ()> {
        self.mutation_guard
            .lock()
            .unwrap_or_else(|poison| poison.into_inner())
    }

    fn persist_create(&self, tx: &Transaction, row: &CreateRow) -> Result<MemoryDetailDto> {
        let aliases_json =
            serde_json::to_string(&row.editable.aliases).context("serialize aliases")?;
        let (supersedes, conflicts) = split_relations(row.relations);
        tx.execute(
            "INSERT INTO memory_meta
                (id, slug, type, scope, description, confidence, confidence_auto_downgraded,
                 review_status, body_path, source_quote, reasoning, supersedes, conflicts_with,
                 aliases, workspace_path, revision, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)",
            params![
                row.id,
                row.slug,
                row.r#type,
                row.scope,
                row.editable.description,
                row.resolved.confidence,
                row.resolved.confidence_auto_downgraded as i64,
                "reviewed",
                row.body_path,
                row.editable.source_quote,
                row.editable.reasoning,
                supersedes,
                conflicts,
                aliases_json,
                row.workspace_path,
                1,
                row.timestamp,
                row.timestamp,
            ],
        )
        .context("insert Memory meta row")?;
        upsert_fts_rows(
            tx,
            row.id,
            row.slug,
            &row.editable.description,
            &row.editable.body,
            &row.editable.aliases,
        )?;
        let stored = load_memory_row(tx, row.id)
            .ok_or_else(|| ServiceError::not_found("memory", "Memory entry was not found"))?;
        let body = self.read_body(&stored)?;
        project_detail(tx, stored, body)
    }
}

#[path = "store_tail.rs"]
mod tail;
pub(crate) use self::tail::*;

#[cfg(test)]
#[path = "store_tests.rs"] mod tests; 

