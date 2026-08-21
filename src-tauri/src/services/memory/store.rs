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
        db.with_memory_index(|conn| {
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
        db.with_memory_index(|conn| {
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
        let referenced = db.with_memory_index(|conn| {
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

#[derive(Debug)]
struct StagedBody {
    body_path: String,
    path: PathBuf,
    cleanup: bool,
}

impl StagedBody {
    fn new(body_path: String, path: PathBuf) -> Self {
        Self {
            body_path,
            path,
            cleanup: true,
        }
    }

    fn body_path(&self) -> &str {
        &self.body_path
    }

    fn commit(mut self) -> String {
        self.cleanup = false;
        std::mem::take(&mut self.body_path)
    }
}

impl Drop for StagedBody {
    fn drop(&mut self) {
        if self.cleanup {
            let _ = fs::remove_file(&self.path);
        }
    }
}

fn is_supported_body_name(name: &str) -> bool {
    is_owned_body_name(name)
        || name
            .strip_suffix(BODY_FILE_SUFFIX)
            .is_some_and(|id| id.len() <= ID_MAX_LENGTH && is_id(id))
}

fn is_owned_body_name(name: &str) -> bool {
    name.strip_prefix(BODY_FILE_PREFIX)
        .and_then(|value| value.strip_suffix(BODY_FILE_SUFFIX))
        .is_some_and(is_simple_uuid)
}

fn is_owned_orphan_name(name: &str) -> bool {
    is_owned_body_name(name)
        || name
            .strip_prefix(BODY_TEMP_PREFIX)
            .and_then(|value| value.strip_suffix(BODY_TEMP_SUFFIX))
            .is_some_and(is_simple_uuid)
}

fn is_simple_uuid(value: &str) -> bool {
    value.len() == 32 && value.bytes().all(|byte| byte.is_ascii_hexdigit())
}

struct CreateRow<'a> {
    id: &'a str,
    slug: &'a str,
    scope: &'a str,
    workspace_path: Option<&'a str>,
    r#type: &'a str,
    editable: &'a MemoryEditableDraftDto,
    resolved: &'a ResolvedConfidence,
    relations: &'a [MaterializedRelation],
    body_path: &'a str,
    timestamp: &'a str,
}

#[derive(Debug, Clone)]
struct MemoryRow {
    id: String,
    revision: i64,
    slug: String,
    scope: String,
    workspace_path: Option<String>,
    r#type: String,
    description: String,
    confidence: String,
    confidence_auto_downgraded: bool,
    review_status: String,
    body_path: String,
    source_quote: Option<String>,
    reasoning: Option<String>,
    supersedes: String,
    conflicts_with: String,
    aliases: String,
    created_at: String,
    updated_at: String,
}

struct ResolvedConfidence {
    confidence: String,
    confidence_auto_downgraded: bool,
}

#[derive(Debug, Clone)]
#[allow(dead_code)]
struct MaterializedRelation {
    kind: String,
    target_id: Option<String>,
    target_slug: String,
    target_description: Option<String>,
    availability: String,
}

struct RelationSource<'a> {
    id: &'a str,
    slug: &'a str,
    scope: &'a str,
    workspace_path: Option<&'a str>,
}

struct BrowseCandidate {
    row: MemoryRow,
    matched: Option<BrowseMatch>,
}

#[derive(Clone)]
struct BrowseMatch {
    field: String,
    excerpt: String,
}

const MAX_ENTRIES: usize = 500;
const QUERY_MAX_LENGTH: usize = 200;
/// Trigram FTS5 tokenizer requires ≥3 codepoints to produce any token.
/// Keep in sync with MEMORY_QUERY_MIN_LENGTH in src/domain/memory.ts.
const QUERY_MIN_LENGTH: usize = 3;
const PAGE_LIMIT_MAX: i64 = 50;
const BODY_MAX_BYTES: usize = 8 * 1024;
const SLUG_MAX_LENGTH: usize = 120;
const ID_MAX_LENGTH: usize = 96;
const DESCRIPTION_MAX_LENGTH: usize = 500;
const SOURCE_QUOTE_MAX_LENGTH: usize = 1_000;
const REASONING_MAX_LENGTH: usize = 2_000;
const ALIAS_MAX_LENGTH: usize = 120;
const MAX_ALIASES: usize = 12;
const MAX_RELATIONS: usize = 16;
const MATCH_EXCERPT_MAX_LENGTH: usize = 180;
const FTS_MATCH_LIMIT: i64 = 1000;

const WRITABLE_TYPES: &[&str] = &["user", "feedback", "project", "reference"];
const ALL_TYPES: &[&str] = &["user", "feedback", "project", "reference", "daily"];
const SCOPES: &[&str] = &["global", "project"];
const CONFIDENCE_LEVELS: &[&str] = &["low", "medium", "high"];
const RELATION_KINDS: &[&str] = &["supersedes", "conflicts-with"];
const MATCH_FIELDS: &[&str] = &["slug", "description", "body", "alias", "source-quote"];

fn now_iso() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

fn canonical_workspace(path: &str) -> String {
    path.trim().replace('\\', "/")
}

fn normalize_query(value: &str) -> String {
    let trimmed = value.trim();
    let mut out = String::with_capacity(trimmed.len());
    let mut last_space = false;
    for ch in trimmed.chars() {
        if ch.is_whitespace() {
            if !last_space {
                out.push(' ');
            }
            last_space = true;
        } else {
            out.push(ch);
            last_space = false;
        }
    }
    out.to_lowercase()
}

fn load_memory_row(conn: &Connection, id: &str) -> Option<MemoryRow> {
    conn.query_row(
        "SELECT id, revision, slug, scope, workspace_path, type, description, confidence,
                confidence_auto_downgraded, review_status, body_path, source_quote, reasoning,
                supersedes, conflicts_with, aliases, created_at, updated_at
         FROM memory_meta WHERE id = ?1",
        params![id],
        memory_row_mapper,
    )
    .ok()
}

fn memory_row_mapper(row: &rusqlite::Row) -> rusqlite::Result<MemoryRow> {
    Ok(MemoryRow {
        id: row.get(0)?,
        revision: row.get(1)?,
        slug: row.get(2)?,
        scope: row.get(3)?,
        workspace_path: row.get(4)?,
        r#type: row.get(5)?,
        description: row.get(6)?,
        confidence: row.get(7)?,
        confidence_auto_downgraded: row.get::<_, i64>(8)? != 0,
        review_status: row.get(9)?,
        body_path: row.get(10)?,
        source_quote: row.get(11)?,
        reasoning: row.get(12)?,
        supersedes: row.get(13)?,
        conflicts_with: row.get(14)?,
        aliases: row.get(15)?,
        created_at: row.get(16)?,
        updated_at: row.get(17)?,
    })
}

fn row_visible(row: &MemoryRow, workspace_path: &str) -> bool {
    row.scope == "global" || row.workspace_path.as_deref() == Some(workspace_path)
}

fn select_fts_match_slugs(conn: &Connection, normalized_query: &str) -> Result<Vec<String>> {
    let mut stmt = conn
        .prepare(
            "SELECT slug FROM memory_fts_tri
             WHERE text MATCH ?
             ORDER BY rank
             LIMIT ?",
        )
        .context("prepare Memory FTS tri match statement")?;
    let rows = match stmt.query_map(params![normalized_query, FTS_MATCH_LIMIT], |row| {
        row.get::<_, String>(0)
    }) {
        Ok(rows) => rows,
        Err(_) => {
            return Err(ServiceError::validation(
                "query",
                "Memory query was rejected by the search index",
            )
            .into());
        }
    };
    let mut slugs = Vec::new();
    for row in rows {
        match row {
            Ok(slug) => slugs.push(slug),
            // FTS5 parses the MATCH expression lazily during row iteration, so
            // syntax errors surface here rather than at query_map time. Surface
            // them as validation errors so callers can map to HTTP 400 rather
            // than 500; benign per-row corruption is also folded in because the
            // FTS index is derived and rebuildable.
            Err(_) => {
                return Err(ServiceError::validation(
                    "query",
                    "Memory query was rejected by the search index",
                )
                .into());
            }
        }
    }
    Ok(slugs)
}

fn collect_browse_candidates(
    store: &MemoryStore,
    conn: &Connection,
    workspace_path: &str,
    scope_filter: &str,
    type_filter: &str,
    normalized_query: &str,
) -> Result<Vec<BrowseCandidate>> {
    if normalized_query.is_empty() {
        collect_browse_no_query(conn, workspace_path, scope_filter, type_filter)
    } else {
        collect_browse_with_query(
            store,
            conn,
            workspace_path,
            scope_filter,
            type_filter,
            normalized_query,
        )
    }
}

fn collect_browse_no_query(
    conn: &Connection,
    workspace_path: &str,
    scope_filter: &str,
    type_filter: &str,
) -> Result<Vec<BrowseCandidate>> {
    let mut sql = String::from(
        "SELECT id, revision, slug, scope, workspace_path, type, description, confidence,
                confidence_auto_downgraded, review_status, body_path, source_quote, reasoning,
                supersedes, conflicts_with, aliases, created_at, updated_at
         FROM memory_meta
         WHERE (scope = 'global' OR workspace_path = ?)",
    );
    let mut params_vec: Vec<&dyn rusqlite::ToSql> = vec![&workspace_path];
    if scope_filter != "all" {
        sql.push_str(" AND scope = ?");
        params_vec.push(&scope_filter);
    }
    if type_filter != "all" {
        sql.push_str(" AND type = ?");
        params_vec.push(&type_filter);
    }
    sql.push_str(" ORDER BY updated_at DESC, slug ASC");

    let mut stmt = conn
        .prepare(&sql)
        .context("prepare Memory browse (no query) statement")?;
    let rows = stmt
        .query_map(params_vec.as_slice(), memory_row_mapper)
        .context("query Memory browse (no query) rows")?;
    let mut candidates = Vec::new();
    for row in rows {
        let row = row.context("read Memory browse (no query) row")?;
        candidates.push(BrowseCandidate { row, matched: None });
    }
    Ok(candidates)
}

fn collect_browse_with_query(
    store: &MemoryStore,
    conn: &Connection,
    workspace_path: &str,
    scope_filter: &str,
    type_filter: &str,
    normalized_query: &str,
) -> Result<Vec<BrowseCandidate>> {
    // Bail out early when the FTS index has no hits; this also lets us treat any
    // FTS syntax error as a validation error before we touch memory_meta.
    let fts_slugs = select_fts_match_slugs(conn, normalized_query)?;
    if fts_slugs.is_empty() {
        return Ok(Vec::new());
    }

    let placeholders = vec!["?"; fts_slugs.len()].join(",");
    let mut sql = format!(
        "SELECT id, revision, slug, scope, workspace_path, type, description, confidence,
                confidence_auto_downgraded, review_status, body_path, source_quote, reasoning,
                supersedes, conflicts_with, aliases, created_at, updated_at
         FROM memory_meta
         WHERE slug IN ({placeholders})
         AND (scope = 'global' OR workspace_path = ?)"
    );
    let mut params_vec: Vec<&dyn rusqlite::ToSql> = Vec::new();
    for slug in &fts_slugs {
        params_vec.push(slug);
    }
    params_vec.push(&workspace_path);
    if scope_filter != "all" {
        sql.push_str(" AND scope = ?");
        params_vec.push(&scope_filter);
    }
    if type_filter != "all" {
        sql.push_str(" AND type = ?");
        params_vec.push(&type_filter);
    }

    let mut stmt = conn
        .prepare(&sql)
        .context("prepare Memory browse (with query) statement")?;
    let rows = stmt
        .query_map(params_vec.as_slice(), memory_row_mapper)
        .context("query Memory browse (with query) rows")?;
    let mut candidates = Vec::new();
    for row in rows {
        let row = row.context("read Memory browse (with query) row")?;
        let body = store
            .read_body_for_match(&row.body_path)
            .unwrap_or_default();
        let aliases: Vec<String> = serde_json::from_str(&row.aliases).unwrap_or_default();
        let matched = compute_field_priority_match(&row, &body, &aliases, normalized_query)
            .map(|(field, excerpt)| BrowseMatch { field, excerpt });
        if let Some(matched) = matched {
            candidates.push(BrowseCandidate {
                row,
                matched: Some(matched),
            });
        }
    }
    candidates.sort_by(compare_browse_candidates);
    Ok(candidates)
}

fn compute_field_priority_match(
    row: &MemoryRow,
    body: &str,
    aliases: &[String],
    normalized_query: &str,
) -> Option<(String, String)> {
    // Field priority MUST stay aligned with MEMORY_MATCH_FIELDS in
    // src/domain/memory.ts and the Mock's createMemoryMatch candidate walk.
    // Order: slug → description → body → each alias (storage order) → source-quote.
    let static_candidates: [(&str, &str); 3] = [
        ("slug", &row.slug),
        ("description", &row.description),
        ("body", body),
    ];
    for (field, value) in static_candidates {
        if !value.is_empty() {
            if let Some(excerpt) = matching_excerpt(value, normalized_query) {
                return Some((field.to_string(), excerpt));
            }
        }
    }
    for alias in aliases {
        if !alias.is_empty() {
            if let Some(excerpt) = matching_excerpt(alias, normalized_query) {
                return Some(("alias".to_string(), excerpt));
            }
        }
    }
    if let Some(source_quote) = row.source_quote.as_deref() {
        if !source_quote.is_empty() {
            if let Some(excerpt) = matching_excerpt(source_quote, normalized_query) {
                return Some(("source-quote".to_string(), excerpt));
            }
        }
    }
    None
}

fn matching_excerpt(value: &str, normalized_query: &str) -> Option<String> {
    let normalized_value = value.to_lowercase();
    let match_index = normalized_value.find(normalized_query)?;
    let leading_room = (MATCH_EXCERPT_MAX_LENGTH.saturating_sub(normalized_query.len())) / 2;
    let start = match_index.saturating_sub(leading_room);
    let end = (start + MATCH_EXCERPT_MAX_LENGTH).min(value.len());
    let mut prefix = if start > 0 { "..." } else { "" }.to_string();
    prefix.push_str(&value[start..end]);
    if end < value.len() {
        prefix.push_str("...");
    }
    Some(prefix)
}

fn compare_browse_candidates(
    left: &BrowseCandidate,
    right: &BrowseCandidate,
) -> std::cmp::Ordering {
    use std::cmp::Ordering;
    if let (Some(lm), Some(rm)) = (left.matched.as_ref(), right.matched.as_ref()) {
        let left_rank = MATCH_FIELDS
            .iter()
            .position(|field| *field == lm.field)
            .unwrap_or(MATCH_FIELDS.len());
        let right_rank = MATCH_FIELDS
            .iter()
            .position(|field| *field == rm.field)
            .unwrap_or(MATCH_FIELDS.len());
        if left_rank != right_rank {
            return left_rank.cmp(&right_rank);
        }
    }
    let time_diff = right.row.updated_at.cmp(&left.row.updated_at);
    if time_diff != Ordering::Equal {
        return time_diff;
    }
    left.row.slug.cmp(&right.row.slug)
}

fn project_browse_item(candidate: &BrowseCandidate) -> MemoryBrowseItemDto {
    let summary = project_summary(&candidate.row);
    let match_field = candidate.matched.clone().map(|m| MemoryMatchDto {
        field: m.field,
        excerpt: m.excerpt,
    });
    MemoryBrowseItemDto {
        memory: summary,
        match_field,
    }
}

fn project_summary(row: &MemoryRow) -> MemorySummaryDto {
    let (supersedes, conflicts) = parse_relation_counts(&row.supersedes, &row.conflicts_with);
    MemorySummaryDto {
        id: row.id.clone(),
        revision: row.revision,
        slug: row.slug.clone(),
        scope: row.scope.clone(),
        workspace_path: row.workspace_path.clone(),
        r#type: row.r#type.clone(),
        description: row.description.clone(),
        confidence: row.confidence.clone(),
        confidence_auto_downgraded: row.confidence_auto_downgraded,
        review_status: row.review_status.clone(),
        source_quote: row.source_quote.clone(),
        created_at: row.created_at.clone(),
        updated_at: row.updated_at.clone(),
        relation_counts: MemoryRelationCounts {
            supersedes,
            conflicts_with: conflicts,
        },
    }
}

fn project_detail(tx: &Connection, row: MemoryRow, body: String) -> Result<MemoryDetailDto> {
    let aliases: Vec<String> = serde_json::from_str(&row.aliases).unwrap_or_default();
    let relations = project_relations(tx, &row)?;
    Ok(MemoryDetailDto {
        summary: project_summary(&row),
        body,
        reasoning: row.reasoning.clone(),
        aliases,
        relations,
    })
}

fn project_relations(tx: &Connection, row: &MemoryRow) -> Result<Vec<MemoryRelationDto>> {
    let supersedes: Vec<String> = serde_json::from_str(&row.supersedes).unwrap_or_default();
    let conflicts: Vec<String> = serde_json::from_str(&row.conflicts_with).unwrap_or_default();
    let mut relations = Vec::new();
    for slug in supersedes {
        relations.push(resolve_relation_target(
            tx,
            "supersedes",
            &slug,
            &row.scope,
            row.workspace_path.as_deref(),
        )?);
    }
    for slug in conflicts {
        relations.push(resolve_relation_target(
            tx,
            "conflicts-with",
            &slug,
            &row.scope,
            row.workspace_path.as_deref(),
        )?);
    }
    Ok(relations)
}

fn resolve_relation_target(
    tx: &Connection,
    kind: &str,
    target_slug: &str,
    source_scope: &str,
    source_workspace: Option<&str>,
) -> Result<MemoryRelationDto> {
    let target = tx
        .query_row(
            "SELECT id, slug, description, scope, workspace_path FROM memory_meta WHERE slug = ?1",
            params![target_slug],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, Option<String>>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, Option<String>>(4)?,
                ))
            },
        )
        .ok();
    match target {
        Some((id, slug, description, scope, workspace_path)) => {
            let available = !(scope == "project"
                && (source_scope == "global" || source_workspace != workspace_path.as_deref()));
            Ok(MemoryRelationDto {
                kind: kind.to_string(),
                target_id: Some(id),
                target_slug: slug,
                target_description: description,
                availability: if available { "available" } else { "missing" }.to_string(),
            })
        }
        None => Ok(MemoryRelationDto {
            kind: kind.to_string(),
            target_id: None,
            target_slug: target_slug.to_string(),
            target_description: None,
            availability: "missing".to_string(),
        }),
    }
}

fn parse_relation_counts(supersedes: &str, conflicts: &str) -> (i64, i64) {
    let sup: Vec<String> = serde_json::from_str(supersedes).unwrap_or_default();
    let con: Vec<String> = serde_json::from_str(conflicts).unwrap_or_default();
    (sup.len() as i64, con.len() as i64)
}

fn split_relations(relations: &[MaterializedRelation]) -> (String, String) {
    let mut supersedes: Vec<String> = Vec::new();
    let mut conflicts: Vec<String> = Vec::new();
    for relation in relations {
        if relation.availability == "available" || relation.availability == "missing" {
            if relation.kind == "supersedes" {
                supersedes.push(relation.target_slug.clone());
            } else {
                conflicts.push(relation.target_slug.clone());
            }
        }
    }
    (
        serde_json::to_string(&supersedes).unwrap_or_else(|_| "[]".to_string()),
        serde_json::to_string(&conflicts).unwrap_or_else(|_| "[]".to_string()),
    )
}

fn materialize_relations(
    tx: &Transaction,
    drafts: &[MemoryRelationDraftDto],
    source: RelationSource,
) -> Result<Vec<MaterializedRelation>> {
    if drafts.len() > MAX_RELATIONS {
        return Err(
            ServiceError::validation("relations", "Memory relations list is too long").into(),
        );
    }
    let mut relations = Vec::new();
    for draft in drafts {
        if draft.target_slug == source.slug {
            return Err(
                ServiceError::validation("relations", "Memory cannot relate to itself").into(),
            );
        }
        if !is_relation_kind(&draft.kind) {
            return Err(
                ServiceError::validation("relations", "Memory relation kind is invalid").into(),
            );
        }
        let target = tx
            .query_row(
                "SELECT id, slug, description, scope, workspace_path FROM memory_meta WHERE slug = ?1",
                params![draft.target_slug],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, Option<String>>(2)?,
                        row.get::<_, String>(3)?,
                        row.get::<_, Option<String>>(4)?,
                    ))
                },
            )
            .ok();
        match target {
            Some((id, slug, description, scope, workspace_path)) => {
                if id == source.id {
                    return Err(ServiceError::validation(
                        "relations",
                        "Memory cannot relate to itself",
                    )
                    .into());
                }
                if scope == "project"
                    && (source.scope == "global"
                        || source.workspace_path != workspace_path.as_deref())
                {
                    return Err(ServiceError::validation(
                        "relations",
                        "Memory relation crosses workspace visibility",
                    )
                    .into());
                }
                relations.push(MaterializedRelation {
                    kind: draft.kind.clone(),
                    target_id: Some(id),
                    target_slug: slug,
                    target_description: description,
                    availability: "available".to_string(),
                });
            }
            None => {
                return Err(ServiceError::not_found(
                    "relations",
                    "Memory relation target is unavailable",
                )
                .into());
            }
        }
    }
    Ok(relations)
}

#[allow(clippy::too_many_arguments)]
fn update_meta_row(
    tx: &Transaction,
    id: &str,
    next_revision: i64,
    body_path: &str,
    draft: &MemoryEditableDraftDto,
    resolved: &ResolvedConfidence,
    relations: &[MaterializedRelation],
    timestamp: &str,
    body: &str,
) -> Result<()> {
    let aliases_json = serde_json::to_string(&draft.aliases).context("serialize aliases")?;
    let (supersedes, conflicts) = split_relations(relations);
    tx.execute(
        "UPDATE memory_meta SET
            description = ?1, confidence = ?2, confidence_auto_downgraded = ?3,
            source_quote = ?4, reasoning = ?5, supersedes = ?6, conflicts_with = ?7,
            aliases = ?8, revision = ?9, body_path = ?10, updated_at = ?11
         WHERE id = ?12",
        params![
            draft.description,
            resolved.confidence,
            resolved.confidence_auto_downgraded as i64,
            draft.source_quote,
            draft.reasoning,
            supersedes,
            conflicts,
            aliases_json,
            next_revision,
            body_path,
            timestamp,
            id,
        ],
    )
    .context("update Memory meta row")?;
    let slug: String = tx
        .query_row(
            "SELECT slug FROM memory_meta WHERE id = ?1",
            params![id],
            |row| row.get(0),
        )
        .context("read Memory slug for FTS")?;
    upsert_fts_rows(tx, id, &slug, &draft.description, body, &draft.aliases)?;
    Ok(())
}

fn update_review_status(
    tx: &Transaction,
    id: &str,
    next_revision: i64,
    status: &str,
    timestamp: &str,
) -> Result<()> {
    tx.execute(
        "UPDATE memory_meta SET review_status = ?1, revision = ?2, updated_at = ?3 WHERE id = ?4",
        params![status, next_revision, timestamp, id],
    )
    .context("update Memory review status")?;
    Ok(())
}

fn upsert_fts_rows(
    tx: &Transaction,
    id: &str,
    slug: &str,
    description: &str,
    body: &str,
    aliases: &[String],
) -> Result<()> {
    let aliases_text = aliases.join(" ");
    remove_fts_rows(tx, id)?;
    tx.execute(
        "INSERT INTO memory_fts (rowid, slug, description, body, aliases) VALUES (NULL, ?1, ?2, ?3, ?4)",
        params![slug, description, body, aliases_text],
    )
    .context("insert Memory FTS row")?;
    let rowid: i64 = tx.last_insert_rowid();
    tx.execute(
        "INSERT INTO memory_fts_tri (rowid, slug, text) VALUES (NULL, ?1, ?2)",
        params![
            slug,
            format!("{slug}\n{description}\n{body}\n{aliases_text}")
        ],
    )
    .context("insert Memory trigram FTS row")?;
    // Persist the memory id <-> fts rowid mapping via memory_meta body_path is insufficient;
    // we rely on slug-keyed FTS and delete-by-slug is not supported by FTS5 without rowid.
    let _ = rowid;
    Ok(())
}

fn remove_fts_rows(tx: &Transaction, id: &str) -> Result<()> {
    // FTS rows are keyed by rowid; until a durable rowid mapping is stored,
    // remove both indexes by the unique Memory slug and fail the surrounding
    // metadata transaction closed if either index cannot be updated.
    let slug: Option<String> = tx
        .query_row(
            "SELECT slug FROM memory_meta WHERE id = ?1",
            params![id],
            |row| row.get(0),
        )
        .optional()
        .context("read Memory slug for FTS removal")?;
    if let Some(slug) = slug {
        tx.execute("DELETE FROM memory_fts WHERE slug = ?1", params![slug])
            .context("delete Memory FTS row")?;
        tx.execute("DELETE FROM memory_fts_tri WHERE slug = ?1", params![slug])
            .context("delete Memory trigram FTS row")?;
    } else {
        // No metadata row means there is no trustworthy slug mapping for this
        // id. Callers deleting an existing Memory resolve the row first; create
        // is the only expected no-row path and has no prior FTS rows to remove.
        return Ok(());
    }
    Ok(())
}

fn generate_memory_id(tx: &Transaction, slug: &str) -> Result<String> {
    let mut id = slug.to_string();
    if id.len() > ID_MAX_LENGTH - ID_DISCRIMINATOR_LEN - 1 {
        id = id[ID_MAX_LENGTH - ID_DISCRIMINATOR_LEN - 1..].to_string();
    }
    let sequence = next_id_sequence(tx)?;
    let discriminator = format!("{sequence:08x}");
    let id = format!("{id}-{discriminator}");
    Ok(id)
}

fn next_id_sequence(tx: &Transaction) -> Result<u64> {
    let count: i64 = tx
        .query_row("SELECT COUNT(*) FROM memory_meta", [], |row| row.get(0))
        .context("count Memory entries for id")?;
    Ok(count as u64 + 1)
}

fn cursor_offset(cursor: Option<&str>, catalog_revision: i64) -> Result<i64> {
    match cursor {
        None => Ok(0),
        Some(value) => {
            let parts: Vec<&str> = value.split(':').collect();
            if parts.len() != 2 {
                return Err(
                    ServiceError::validation("cursor", "Memory cursor is malformed").into(),
                );
            }
            let revision: i64 = parts[0]
                .parse()
                .map_err(|_| ServiceError::validation("cursor", "Memory cursor is malformed"))?;
            let offset: i64 = parts[1]
                .parse()
                .map_err(|_| ServiceError::validation("cursor", "Memory cursor is malformed"))?;
            if revision != catalog_revision {
                return Err(ServiceError::validation(
                    "cursor",
                    "Memory cursor is stale for the current catalog revision",
                )
                .into());
            }
            Ok(offset)
        }
    }
}

fn cursor_from_offset(offset: i64, total: i64, catalog_revision: i64) -> Option<String> {
    if offset < total {
        Some(format!("{catalog_revision}:{offset}"))
    } else {
        None
    }
}

fn resolve_confidence(confidence: &str, source_quote: &Option<String>) -> ResolvedConfidence {
    if confidence == "high" {
        if let Some(quote) = source_quote {
            if quote.len() >= 5 {
                return ResolvedConfidence {
                    confidence: "high".to_string(),
                    confidence_auto_downgraded: false,
                };
            }
            return ResolvedConfidence {
                confidence: if quote.is_empty() {
                    "low".to_string()
                } else {
                    "medium".to_string()
                },
                confidence_auto_downgraded: true,
            };
        }
        return ResolvedConfidence {
            confidence: "low".to_string(),
            confidence_auto_downgraded: true,
        };
    }
    if confidence == "medium" && source_quote.is_none() {
        return ResolvedConfidence {
            confidence: "low".to_string(),
            confidence_auto_downgraded: true,
        };
    }
    ResolvedConfidence {
        confidence: confidence.to_string(),
        confidence_auto_downgraded: false,
    }
}

fn is_relation_kind(value: &str) -> bool {
    RELATION_KINDS.contains(&value)
}

// --- Validation helpers ---

fn validate_browse_input(input: &MemoryBrowseInputDto) -> Result<()> {
    require_workspace_path(&input.workspace_path)?;
    if input.query.len() > QUERY_MAX_LENGTH {
        return Err(ServiceError::validation("query", "Memory query is too long").into());
    }
    if !input.query.is_empty() && input.query.chars().count() < QUERY_MIN_LENGTH {
        return Err(ServiceError::validation(
            "query",
            "Memory query must be at least 3 characters",
        )
        .into());
    }
    if input.scope_filter != "all" && !SCOPES.contains(&input.scope_filter.as_str()) {
        return Err(
            ServiceError::validation("scopeFilter", "Memory scope filter is invalid").into(),
        );
    }
    if input.type_filter != "all" && !ALL_TYPES.contains(&input.type_filter.as_str()) {
        return Err(ServiceError::validation("typeFilter", "Memory type filter is invalid").into());
    }
    if input.limit <= 0 || input.limit > PAGE_LIMIT_MAX {
        return Err(ServiceError::validation("limit", "Memory page limit is invalid").into());
    }
    Ok(())
}

fn validate_read_input(input: &MemoryReadInputDto) -> Result<()> {
    require_workspace_path(&input.workspace_path)?;
    require_memory_id(&input.memory_id)?;
    Ok(())
}

fn validate_create_input(input: &MemoryCreateInputDto) -> Result<()> {
    if input.action != "create" {
        return Err(ServiceError::validation("action", "Memory create action is invalid").into());
    }
    require_workspace_path(&input.workspace_path)?;
    if input.expected_catalog_revision <= 0 {
        return Err(ServiceError::validation(
            "expectedCatalogRevision",
            "Memory catalog revision must be positive",
        )
        .into());
    }
    validate_create_draft(&input.draft)?;
    Ok(())
}

fn validate_create_draft(draft: &MemoryCreateDraftDto) -> Result<()> {
    require_slug(&draft.slug)?;
    if !SCOPES.contains(&draft.scope.as_str()) {
        return Err(ServiceError::validation("scope", "Memory scope is invalid").into());
    }
    if !WRITABLE_TYPES.contains(&draft.r#type.as_str()) {
        return Err(ServiceError::validation("type", "Memory type is invalid").into());
    }
    validate_editable_draft(&draft.editable)?;
    Ok(())
}

fn validate_update_input(input: &MemoryUpdateInputDto) -> Result<()> {
    if input.action != "update" {
        return Err(ServiceError::validation("action", "Memory update action is invalid").into());
    }
    require_workspace_path(&input.workspace_path)?;
    require_memory_id(&input.memory_id)?;
    if input.expected_memory_revision <= 0 {
        return Err(ServiceError::validation(
            "expectedMemoryRevision",
            "Memory revision must be positive",
        )
        .into());
    }
    validate_editable_draft(&input.draft)?;
    Ok(())
}

fn validate_delete_input(input: &MemoryDeleteInputDto) -> Result<()> {
    if input.action != "delete" {
        return Err(ServiceError::validation("action", "Memory delete action is invalid").into());
    }
    require_workspace_path(&input.workspace_path)?;
    require_memory_id(&input.memory_id)?;
    if input.expected_catalog_revision <= 0 {
        return Err(ServiceError::validation(
            "expectedCatalogRevision",
            "Memory catalog revision must be positive",
        )
        .into());
    }
    if input.expected_memory_revision <= 0 {
        return Err(ServiceError::validation(
            "expectedMemoryRevision",
            "Memory revision must be positive",
        )
        .into());
    }
    Ok(())
}

fn validate_accept_input(input: &MemoryAcceptInputDto) -> Result<()> {
    if input.action != "accept" {
        return Err(ServiceError::validation("action", "Memory accept action is invalid").into());
    }
    require_workspace_path(&input.workspace_path)?;
    require_memory_id(&input.memory_id)?;
    if input.expected_memory_revision <= 0 {
        return Err(ServiceError::validation(
            "expectedMemoryRevision",
            "Memory revision must be positive",
        )
        .into());
    }
    Ok(())
}

fn validate_editable_draft(draft: &MemoryEditableDraftDto) -> Result<()> {
    require_canonical_text(&draft.description, DESCRIPTION_MAX_LENGTH, "description")?;
    validate_body(&draft.body)?;
    if !CONFIDENCE_LEVELS.contains(&draft.confidence.as_str()) {
        return Err(ServiceError::validation("confidence", "Memory confidence is invalid").into());
    }
    if let Some(quote) = &draft.source_quote {
        require_canonical_text(quote, SOURCE_QUOTE_MAX_LENGTH, "sourceQuote")?;
    }
    if let Some(reasoning) = &draft.reasoning {
        require_canonical_text(reasoning, REASONING_MAX_LENGTH, "reasoning")?;
    }
    validate_aliases(&draft.aliases)?;
    validate_relation_drafts(&draft.relations)?;
    Ok(())
}

fn validate_body(body: &str) -> Result<()> {
    if body.is_empty() || body.len() > BODY_MAX_BYTES {
        return Err(ServiceError::validation("body", "Memory body is required and bounded").into());
    }
    Ok(())
}

fn validate_aliases(aliases: &[String]) -> Result<()> {
    if aliases.len() > MAX_ALIASES {
        return Err(ServiceError::validation("aliases", "Memory alias list is too long").into());
    }
    let mut seen = std::collections::HashSet::new();
    for alias in aliases {
        require_canonical_text(alias, ALIAS_MAX_LENGTH, "alias")?;
        let normalized = alias.to_lowercase();
        if !seen.insert(normalized) {
            return Err(ServiceError::validation("aliases", "Memory alias is duplicated").into());
        }
    }
    Ok(())
}

fn validate_relation_drafts(relations: &[MemoryRelationDraftDto]) -> Result<()> {
    if relations.len() > MAX_RELATIONS {
        return Err(
            ServiceError::validation("relations", "Memory relations list is too long").into(),
        );
    }
    let mut seen = std::collections::HashSet::new();
    for draft in relations {
        if !is_relation_kind(&draft.kind) {
            return Err(
                ServiceError::validation("relations", "Memory relation kind is invalid").into(),
            );
        }
        require_slug(&draft.target_slug)?;
        let key = (draft.kind.clone(), draft.target_slug.to_lowercase());
        if !seen.insert(key) {
            return Err(
                ServiceError::validation("relations", "Memory relation is duplicated").into(),
            );
        }
    }
    Ok(())
}

fn require_workspace_path(value: &str) -> Result<()> {
    if value.is_empty() || value.len() > 512 || value.contains('\0') {
        return Err(
            ServiceError::validation("workspacePath", "Memory workspace path is invalid").into(),
        );
    }
    Ok(())
}

fn require_memory_id(value: &str) -> Result<()> {
    if value.is_empty() || value.len() > ID_MAX_LENGTH || value != value.trim() || !is_id(value) {
        return Err(ServiceError::validation("memoryId", "Memory ID is invalid").into());
    }
    Ok(())
}

fn require_slug(value: &str) -> Result<()> {
    if value.is_empty() || value.len() > SLUG_MAX_LENGTH || value != value.trim() || !is_slug(value)
    {
        return Err(ServiceError::validation("slug", "Memory slug is invalid").into());
    }
    Ok(())
}

fn require_canonical_text(value: &str, max_length: usize, field: &'static str) -> Result<()> {
    if value.is_empty() || value.len() > max_length || value != value.trim() || value.contains('\0')
    {
        return Err(ServiceError::validation(
            field,
            "Memory text is required, trimmed, and bounded",
        )
        .into());
    }
    Ok(())
}

fn is_id(value: &str) -> bool {
    let mut chars = value.chars();
    match chars.next() {
        Some(c) if c.is_ascii_alphanumeric() => {}
        _ => return false,
    }
    for ch in chars.clone() {
        if !(ch.is_ascii_alphanumeric() || matches!(ch, '.' | '_' | ':' | '-')) {
            return false;
        }
    }
    let mut last_was_sep = false;
    for ch in value.chars() {
        if matches!(ch, '.' | '_' | ':' | '-') {
            if last_was_sep {
                return false;
            }
            last_was_sep = true;
        } else {
            last_was_sep = false;
        }
    }
    !last_was_sep
}

fn is_slug(value: &str) -> bool {
    let mut chars = value.chars();
    match chars.next() {
        Some(c) if c.is_ascii_alphanumeric() => {}
        _ => return false,
    }
    for ch in chars {
        if !(ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_' | '.' | ':')) {
            return false;
        }
    }
    !value.ends_with(['-', '_', '.', ':'])
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::AppDatabase;
    use rusqlite::params;
    use tempfile::TempDir;

    fn setup() -> (MemoryStore, AppDatabase, TempDir) {
        let root = tempfile::tempdir().expect("temp dir");
        let data_dir = root.path().to_path_buf();
        let db = AppDatabase::open_at(data_dir.clone()).expect("open db");
        let store = MemoryStore::new(&data_dir);
        store.initialize(&db).expect("init store");
        (store, db, root)
    }

    fn create_input(slug: &str, scope: &str) -> MemoryCreateInputDto {
        create_input_with_revision(slug, scope, 1)
    }

    fn create_input_with_revision(slug: &str, scope: &str, revision: i64) -> MemoryCreateInputDto {
        MemoryCreateInputDto {
            action: "create".to_string(),
            workspace_path: "/mock/workspace".to_string(),
            expected_catalog_revision: revision,
            draft: MemoryCreateDraftDto {
                slug: slug.to_string(),
                scope: scope.to_string(),
                r#type: "user".to_string(),
                editable: MemoryEditableDraftDto {
                    description: "A test memory.".to_string(),
                    body: "This is the body of the test memory entry.".to_string(),
                    confidence: "medium".to_string(),
                    source_quote: Some("source".to_string()),
                    reasoning: Some("reasoning text".to_string()),
                    aliases: vec!["alias-one".to_string()],
                    relations: vec![],
                },
            },
        }
    }

    fn body_path_for(db: &AppDatabase, memory_id: &str) -> String {
        db.with_memory_index(|conn| {
            conn.query_row(
                "SELECT body_path FROM memory_meta WHERE id = ?1",
                params![memory_id],
                |row| row.get(0),
            )
            .context("read body path")
        })
        .expect("body path")
    }

    fn body_file_names(store: &MemoryStore) -> Vec<String> {
        let mut names = fs::read_dir(&store.bodies_dir)
            .expect("read bodies")
            .map(|entry| {
                entry
                    .expect("body entry")
                    .file_name()
                    .to_string_lossy()
                    .into_owned()
            })
            .collect::<Vec<_>>();
        names.sort();
        names
    }

    fn install_catalog_bump_failure(db: &AppDatabase) {
        db.with_memory_index(|conn| {
            conn.execute_batch(
                "CREATE TEMP TRIGGER fail_catalog_bump
                 BEFORE UPDATE OF catalog_revision ON memory_catalog_state
                 WHEN OLD.key = 'singleton'
                 BEGIN
                   SELECT RAISE(ABORT, 'injected catalog bump failure');
                 END;",
            )
            .context("install catalog bump failure")?;
            Ok(())
        })
        .expect("install catalog trigger");
    }

    fn install_trigram_insert_failure(db: &AppDatabase) {
        db.with_memory_index(|conn| {
            conn.execute_batch(
                "ALTER TABLE memory_fts_tri RENAME TO memory_fts_tri_backing;
                 CREATE VIEW memory_fts_tri AS
                   SELECT rowid, slug, text FROM memory_fts_tri_backing;
                 CREATE TRIGGER pass_memory_fts_tri_delete
                 INSTEAD OF DELETE ON memory_fts_tri
                 BEGIN
                   DELETE FROM memory_fts_tri_backing WHERE rowid = OLD.rowid;
                 END;
                 CREATE TRIGGER fail_memory_fts_tri_insert
                 INSTEAD OF INSERT ON memory_fts_tri
                 BEGIN
                   SELECT RAISE(ABORT, 'injected trigram FTS insert failure');
                 END;",
            )
            .context("install trigram FTS insert failure")?;
            Ok(())
        })
        .expect("install trigram FTS trigger");
    }

    #[test]
    fn create_rolls_back_database_and_body_when_catalog_bump_fails() {
        let (store, db, _root) = setup();
        install_catalog_bump_failure(&db);

        let error = store
            .create(&db, &create_input("failed-create", "global"))
            .expect_err("catalog bump must fail");

        assert!(format!("{error:#}").contains("injected catalog bump failure"));
        db.with_memory_index(|conn| {
            let meta: i64 =
                conn.query_row("SELECT COUNT(*) FROM memory_meta", [], |row| row.get(0))?;
            let full: i64 =
                conn.query_row("SELECT COUNT(*) FROM memory_fts", [], |row| row.get(0))?;
            let tri: i64 =
                conn.query_row("SELECT COUNT(*) FROM memory_fts_tri", [], |row| row.get(0))?;
            assert_eq!((meta, full, tri), (0, 0, 0));
            assert_eq!(catalog::read_catalog_revision(conn)?, 1);
            Ok(())
        })
        .expect("verify rollback");
        assert!(body_file_names(&store).is_empty());
    }

    #[test]
    fn update_rolls_back_database_and_staged_body_when_meta_update_fails() {
        let (store, db, _root) = setup();
        let created = store
            .create(&db, &create_input("failed-update", "global"))
            .expect("create");
        let old_body_path = body_path_for(&db, &created.memory.summary.id);
        db.with_memory_index(|conn| {
            conn.execute_batch(
                "CREATE TEMP TRIGGER fail_memory_meta_update
                 BEFORE UPDATE ON memory_meta
                 BEGIN
                   SELECT RAISE(ABORT, 'injected memory_meta update failure');
                 END;",
            )?;
            Ok(())
        })
        .expect("install update trigger");

        let error = store
            .update(
                &db,
                &MemoryUpdateInputDto {
                    action: "update".to_string(),
                    workspace_path: "/mock/workspace".to_string(),
                    memory_id: created.memory.summary.id.clone(),
                    expected_memory_revision: 1,
                    draft: MemoryEditableDraftDto {
                        description: "new description".to_string(),
                        body: "new body marker".to_string(),
                        confidence: "medium".to_string(),
                        source_quote: Some("source".to_string()),
                        reasoning: None,
                        aliases: vec!["new-alias-marker".to_string()],
                        relations: vec![],
                    },
                },
            )
            .expect_err("meta update must fail");

        assert!(format!("{error:#}").contains("injected memory_meta update failure"));
        assert_eq!(body_file_names(&store), vec![old_body_path.clone()]);
        assert_eq!(
            fs::read_to_string(
                store
                    .resolve_body_path(&old_body_path)
                    .expect("old body path")
            )
            .expect("old body"),
            created.memory.body
        );
        db.with_memory_index(|conn| {
            let (revision, body_path): (i64, String) = conn.query_row(
                "SELECT revision, body_path FROM memory_meta WHERE id = ?1",
                params![created.memory.summary.id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )?;
            assert_eq!(revision, 1);
            assert_eq!(body_path, old_body_path);
            let new_full: i64 = conn.query_row(
                "SELECT COUNT(*) FROM memory_fts WHERE memory_fts MATCH 'newaliasmarker'",
                [],
                |row| row.get(0),
            )?;
            assert_eq!(new_full, 0);
            Ok(())
        })
        .expect("verify update rollback");
    }

    #[test]
    fn update_rolls_back_metadata_full_fts_and_body_when_trigram_fts_fails() {
        let (store, db, _root) = setup();
        let mut input = create_input("failed-fts-update", "global");
        input.draft.editable.aliases = vec!["old-search-marker".to_string()];
        let created = store.create(&db, &input).expect("create");
        let old_body_path = body_path_for(&db, &created.memory.summary.id);
        install_trigram_insert_failure(&db);

        let error = store
            .update(
                &db,
                &MemoryUpdateInputDto {
                    action: "update".to_string(),
                    workspace_path: "/mock/workspace".to_string(),
                    memory_id: created.memory.summary.id.clone(),
                    expected_memory_revision: 1,
                    draft: MemoryEditableDraftDto {
                        description: "new search marker".to_string(),
                        body: "new FTS body marker".to_string(),
                        confidence: "medium".to_string(),
                        source_quote: Some("source".to_string()),
                        reasoning: None,
                        aliases: vec!["replacement-search-marker".to_string()],
                        relations: vec![],
                    },
                },
            )
            .expect_err("trigram insert must fail");

        assert!(format!("{error:#}").contains("injected trigram FTS insert failure"));
        assert_eq!(body_file_names(&store), vec![old_body_path.clone()]);
        db.with_memory_index(|conn| {
            let (revision, body_path, aliases): (i64, String, String) = conn.query_row(
                "SELECT revision, body_path, aliases FROM memory_meta WHERE id = ?1",
                params![created.memory.summary.id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )?;
            assert_eq!(revision, 1);
            assert_eq!(body_path, old_body_path);
            assert!(aliases.contains("old-search-marker"));
            let fts_aliases: String = conn.query_row(
                "SELECT aliases FROM memory_fts WHERE slug = 'failed-fts-update'",
                [],
                |row| row.get(0),
            )?;
            assert!(fts_aliases.contains("old-search-marker"));
            assert!(!fts_aliases.contains("replacement-search-marker"));
            Ok(())
        })
        .expect("verify FTS rollback");
    }

    #[test]
    fn delete_rolls_back_database_and_preserves_body_when_catalog_bump_fails() {
        let (store, db, _root) = setup();
        let created = store
            .create(&db, &create_input("failed-delete", "global"))
            .expect("create");
        let body_path = body_path_for(&db, &created.memory.summary.id);
        install_catalog_bump_failure(&db);

        let error = store
            .delete(
                &db,
                &MemoryDeleteInputDto {
                    action: "delete".to_string(),
                    workspace_path: "/mock/workspace".to_string(),
                    memory_id: created.memory.summary.id.clone(),
                    expected_catalog_revision: 2,
                    expected_memory_revision: 1,
                },
            )
            .expect_err("catalog bump must fail");

        assert!(format!("{error:#}").contains("injected catalog bump failure"));
        assert_eq!(body_file_names(&store), vec![body_path]);
        let read = store
            .read(
                &db,
                &MemoryReadInputDto {
                    workspace_path: "/mock/workspace".to_string(),
                    memory_id: created.memory.summary.id,
                },
            )
            .expect("rolled-back memory remains readable");
        assert_eq!(read.body, created.memory.body);
        db.with_memory_index(|conn| {
            assert_eq!(catalog::read_catalog_revision(conn)?, 2);
            let full: i64 =
                conn.query_row("SELECT COUNT(*) FROM memory_fts", [], |row| row.get(0))?;
            let tri: i64 =
                conn.query_row("SELECT COUNT(*) FROM memory_fts_tri", [], |row| row.get(0))?;
            assert_eq!((full, tri), (1, 1));
            Ok(())
        })
        .expect("verify delete rollback");
    }

    #[test]
    fn legacy_body_path_is_readable_and_migrated_on_update() {
        let (store, db, _root) = setup();
        let created = store
            .create(&db, &create_input("legacy-body", "global"))
            .expect("create");
        let current = body_path_for(&db, &created.memory.summary.id);
        let legacy = format!("{}.md", created.memory.summary.id);
        fs::rename(
            store.resolve_body_path(&current).expect("current body"),
            store.resolve_body_path(&legacy).expect("legacy body"),
        )
        .expect("move to legacy name");
        db.with_memory_index(|conn| {
            conn.execute(
                "UPDATE memory_meta SET body_path = ?1 WHERE id = ?2",
                params![legacy, created.memory.summary.id],
            )?;
            Ok(())
        })
        .expect("point at legacy body");

        assert_eq!(
            store
                .read(
                    &db,
                    &MemoryReadInputDto {
                        workspace_path: "/mock/workspace".to_string(),
                        memory_id: created.memory.summary.id.clone(),
                    },
                )
                .expect("read legacy")
                .body,
            created.memory.body
        );
        store
            .update(
                &db,
                &MemoryUpdateInputDto {
                    action: "update".to_string(),
                    workspace_path: "/mock/workspace".to_string(),
                    memory_id: created.memory.summary.id.clone(),
                    expected_memory_revision: 1,
                    draft: MemoryEditableDraftDto {
                        description: "updated legacy".to_string(),
                        body: "migrated immutable body".to_string(),
                        confidence: "medium".to_string(),
                        source_quote: Some("source".to_string()),
                        reasoning: None,
                        aliases: vec![],
                        relations: vec![],
                    },
                },
            )
            .expect("migrate legacy body");

        let migrated = body_path_for(&db, &created.memory.summary.id);
        assert!(is_owned_body_name(&migrated));
        assert!(!store.bodies_dir.join(legacy).exists());
    }

    #[test]
    fn invalid_database_body_path_cannot_escape_body_store() {
        let (store, db, _root) = setup();
        let created = store
            .create(&db, &create_input("path-escape", "global"))
            .expect("create");
        let outside = store.root_dir.join("outside.md");
        fs::write(&outside, "must remain").expect("outside fixture");
        db.with_memory_index(|conn| {
            conn.execute(
                "UPDATE memory_meta SET body_path = '../outside.md' WHERE id = ?1",
                params![created.memory.summary.id],
            )?;
            Ok(())
        })
        .expect("inject invalid body path");

        let error = store
            .read(
                &db,
                &MemoryReadInputDto {
                    workspace_path: "/mock/workspace".to_string(),
                    memory_id: created.memory.summary.id.clone(),
                },
            )
            .expect_err("escaping path must be rejected");
        assert!(format!("{error:#}").contains("body path"));
        store
            .delete(
                &db,
                &MemoryDeleteInputDto {
                    action: "delete".to_string(),
                    workspace_path: "/mock/workspace".to_string(),
                    memory_id: created.memory.summary.id,
                    expected_catalog_revision: 2,
                    expected_memory_revision: 1,
                },
            )
            .expect("delete metadata while refusing escaped cleanup");
        assert_eq!(
            fs::read_to_string(outside).expect("outside survives"),
            "must remain"
        );
    }

    #[test]
    fn initialize_reclaims_only_old_unreferenced_owned_bodies() {
        let (store, db, _root) = setup();
        let created = store
            .create(&db, &create_input("cleanup-reference", "global"))
            .expect("create");
        let referenced = body_path_for(&db, &created.memory.summary.id);
        let orphan = format!(
            "{BODY_FILE_PREFIX}{}{BODY_FILE_SUFFIX}",
            Uuid::new_v4().simple()
        );
        let unknown = "user-note.md";
        fs::write(store.bodies_dir.join(&orphan), "orphan").expect("orphan fixture");
        fs::write(store.bodies_dir.join(unknown), "unknown").expect("unknown fixture");

        store
            .cleanup_orphaned_bodies(&db, Duration::ZERO)
            .expect("cleanup bodies");

        assert!(store.bodies_dir.join(referenced).exists());
        assert!(!store.bodies_dir.join(orphan).exists());
        assert!(store.bodies_dir.join(unknown).exists());
    }

    #[test]
    fn create_and_read_round_trip() {
        let (store, db, _root) = setup();
        let created = store
            .create(&db, &create_input("alpha-memory", "global"))
            .expect("create");
        assert_eq!(created.memory.summary.id, created.memory.summary.id);
        assert_eq!(created.catalog_revision, 2);
        assert_eq!(created.memory.summary.revision, 1);
        assert_eq!(created.memory.summary.slug, "alpha-memory");
        assert_eq!(
            created.memory.body,
            "This is the body of the test memory entry."
        );
        let read = store
            .read(
                &db,
                &MemoryReadInputDto {
                    workspace_path: "/mock/workspace".to_string(),
                    memory_id: created.memory.summary.id.clone(),
                },
            )
            .expect("read");
        assert_eq!(read.summary.slug, "alpha-memory");
        assert_eq!(read.body, created.memory.body);
    }

    #[test]
    fn create_rejects_duplicate_slug() {
        let (store, db, _root) = setup();
        store
            .create(&db, &create_input("dup-slug", "global"))
            .expect("first create");
        let err = store
            .create(&db, &create_input("dup-slug", "global"))
            .expect_err("duplicate");
        assert!(err.to_string().contains("slug") || err.to_string().contains("Memory"));
    }

    #[test]
    fn create_rejects_stale_catalog_revision() {
        let (store, db, _root) = setup();
        let mut input = create_input("stale-rev", "global");
        input.expected_catalog_revision = 5;
        let err = store.create(&db, &input).expect_err("stale revision");
        assert!(err.to_string().contains("catalog") || err.to_string().contains("revision"));
    }

    #[test]
    fn browse_isolates_project_scope() {
        let (store, db, _root) = setup();
        let global = create_input_with_revision("global-mem", "global", 2);
        let project = create_input("project-mem", "project");
        let created_project = store.create(&db, &project).expect("create project");
        store.create(&db, &global).expect("create global");
        let page = store
            .browse(
                &db,
                &MemoryBrowseInputDto {
                    workspace_path: "/other/workspace".to_string(),
                    query: String::new(),
                    scope_filter: "all".to_string(),
                    type_filter: "all".to_string(),
                    cursor: None,
                    limit: 50,
                },
            )
            .expect("browse other");
        // global visible, project not visible in other workspace
        assert!(page
            .items
            .iter()
            .any(|item| item.memory.slug == "global-mem"));
        assert!(!page
            .items
            .iter()
            .any(|item| item.memory.slug == "project-mem"));
        let same_workspace = store
            .browse(
                &db,
                &MemoryBrowseInputDto {
                    workspace_path: "/mock/workspace".to_string(),
                    query: String::new(),
                    scope_filter: "all".to_string(),
                    type_filter: "all".to_string(),
                    cursor: None,
                    limit: 50,
                },
            )
            .expect("browse same");
        assert!(same_workspace
            .items
            .iter()
            .any(|item| item.memory.slug == "project-mem"));
        let _ = created_project;
    }

    #[test]
    fn update_bumps_revision_without_catalog_change() {
        let (store, db, _root) = setup();
        let created = store
            .create(&db, &create_input("update-mem", "global"))
            .expect("create");
        let update_input = MemoryUpdateInputDto {
            action: "update".to_string(),
            workspace_path: "/mock/workspace".to_string(),
            memory_id: created.memory.summary.id.clone(),
            expected_memory_revision: 1,
            draft: MemoryEditableDraftDto {
                description: "Updated description.".to_string(),
                body: "Updated body content for the memory entry.".to_string(),
                confidence: "high".to_string(),
                source_quote: Some("quoted source".to_string()),
                reasoning: None,
                aliases: vec![],
                relations: vec![],
            },
        };
        let updated = store.update(&db, &update_input).expect("update");
        assert_eq!(updated.memory.summary.revision, 2);
        assert_eq!(updated.catalog_revision, 2); // unchanged from create's bump
        assert_eq!(
            updated.memory.body,
            "Updated body content for the memory entry."
        );
    }

    #[test]
    fn update_replaces_fts_rows_without_leaving_old_search_terms() {
        let (store, db, _root) = setup();
        let mut input = create_input("fts-update", "global");
        input.draft.editable.aliases = vec!["oldaliasterm".to_string()];
        let created = store.create(&db, &input).expect("create");
        let old_term = "oldaliasterm";
        let before = store
            .browse(
                &db,
                &MemoryBrowseInputDto {
                    workspace_path: "/mock/workspace".to_string(),
                    query: old_term.to_string(),
                    scope_filter: "all".to_string(),
                    type_filter: "all".to_string(),
                    cursor: None,
                    limit: 50,
                },
            )
            .expect("browse old term");
        assert_eq!(before.items.len(), 1);

        store
            .update(
                &db,
                &MemoryUpdateInputDto {
                    action: "update".to_string(),
                    workspace_path: "/mock/workspace".to_string(),
                    memory_id: created.memory.summary.id.clone(),
                    expected_memory_revision: 1,
                    draft: MemoryEditableDraftDto {
                        description: "replacement description".to_string(),
                        body: "replacement body".to_string(),
                        confidence: "medium".to_string(),
                        source_quote: Some("source".to_string()),
                        reasoning: None,
                        aliases: vec!["replacement-alias".to_string()],
                        relations: vec![],
                    },
                },
            )
            .expect("update");

        let old_results = store
            .browse(
                &db,
                &MemoryBrowseInputDto {
                    workspace_path: "/mock/workspace".to_string(),
                    query: old_term.to_string(),
                    scope_filter: "all".to_string(),
                    type_filter: "all".to_string(),
                    cursor: None,
                    limit: 50,
                },
            )
            .expect("browse removed term");
        assert!(old_results.items.is_empty());

        db.with_memory_index(|conn| {
            let full_rows: i64 = conn.query_row(
                "SELECT COUNT(*) FROM memory_fts WHERE slug = 'fts-update'",
                [],
                |row| row.get(0),
            )?;
            let tri_rows: i64 = conn.query_row(
                "SELECT COUNT(*) FROM memory_fts_tri WHERE slug = 'fts-update'",
                [],
                |row| row.get(0),
            )?;
            assert_eq!(full_rows, 1);
            assert_eq!(tri_rows, 1);
            Ok(())
        })
        .expect("count FTS rows");
    }

    #[test]
    fn delete_bumps_catalog_revision() {
        let (store, db, _root) = setup();
        let created = store
            .create(&db, &create_input("delete-mem", "global"))
            .expect("create");
        let delete_input = MemoryDeleteInputDto {
            action: "delete".to_string(),
            workspace_path: "/mock/workspace".to_string(),
            memory_id: created.memory.summary.id.clone(),
            expected_catalog_revision: 2,
            expected_memory_revision: 1,
        };
        let deleted = store.delete(&db, &delete_input).expect("delete");
        assert_eq!(deleted.catalog_revision, 3);
        let err = store
            .read(
                &db,
                &MemoryReadInputDto {
                    workspace_path: "/mock/workspace".to_string(),
                    memory_id: created.memory.summary.id.clone(),
                },
            )
            .expect_err("deleted memory gone");
        assert!(err.to_string().contains("Memory"));
    }

    #[test]
    fn accept_rejects_daily_and_reviewed() {
        let (store, db, _root) = setup();
        let created = store
            .create(&db, &create_input("accept-mem", "global"))
            .expect("create");
        // Created memories are 'reviewed' by default, so accept should reject.
        let accept_input = MemoryAcceptInputDto {
            action: "accept".to_string(),
            workspace_path: "/mock/workspace".to_string(),
            memory_id: created.memory.summary.id.clone(),
            expected_memory_revision: 1,
        };
        let err = store
            .accept(&db, &accept_input)
            .expect_err("reviewed reject");
        assert!(err.to_string().contains("reviewed") || err.to_string().contains("Memory"));
    }

    #[test]
    fn browse_paginates_via_cursor() {
        let (store, db, _root) = setup();
        for i in 0..5 {
            store
                .create(
                    &db,
                    &create_input_with_revision(&format!("mem-{i}"), "global", 1 + i),
                )
                .expect("create");
        }
        let first = store
            .browse(
                &db,
                &MemoryBrowseInputDto {
                    workspace_path: "/mock/workspace".to_string(),
                    query: String::new(),
                    scope_filter: "all".to_string(),
                    type_filter: "all".to_string(),
                    cursor: None,
                    limit: 2,
                },
            )
            .expect("browse page 1");
        assert_eq!(first.items.len(), 2);
        assert_eq!(first.total, 5);
        assert!(first.next_cursor.is_some());
        let cursor = first.next_cursor.unwrap();
        let second = store
            .browse(
                &db,
                &MemoryBrowseInputDto {
                    workspace_path: "/mock/workspace".to_string(),
                    query: String::new(),
                    scope_filter: "all".to_string(),
                    type_filter: "all".to_string(),
                    cursor: Some(cursor),
                    limit: 2,
                },
            )
            .expect("browse page 2");
        assert_eq!(second.items.len(), 2);
    }

    #[test]
    fn browse_rejects_stale_cursor() {
        let (store, db, _root) = setup();
        store
            .create(&db, &create_input("cursor-mem", "global"))
            .expect("create");
        let err = store
            .browse(
                &db,
                &MemoryBrowseInputDto {
                    workspace_path: "/mock/workspace".to_string(),
                    query: String::new(),
                    scope_filter: "all".to_string(),
                    type_filter: "all".to_string(),
                    cursor: Some("999:0".to_string()),
                    limit: 2,
                },
            )
            .expect_err("stale cursor");
        assert!(err.to_string().contains("cursor") || err.to_string().contains("Memory"));
    }

    #[test]
    fn migration_adds_catalog_columns() {
        let (_store, db, _root) = setup();
        let version: i64 = db
            .with_memory_index(|conn| {
                conn.query_row("PRAGMA user_version", [], |row| row.get(0))
                    .map_err(|e| anyhow::anyhow!(e))
            })
            .expect("read version");
        assert_eq!(version, 4);
        let exists = db
            .with_memory_index(|conn| {
                conn.query_row(
                    "SELECT COUNT(*) FROM pragma_table_info('memory_meta') WHERE name = 'id'",
                    [],
                    |row| row.get::<_, i64>(0),
                )
                .map_err(|e| anyhow::anyhow!(e))
            })
            .expect("check column");
        assert_eq!(exists, 1);
    }

    fn make_editable(description: &str, body: &str) -> MemoryEditableDraftDto {
        MemoryEditableDraftDto {
            description: description.to_string(),
            body: body.to_string(),
            confidence: "medium".to_string(),
            source_quote: None,
            reasoning: None,
            aliases: Vec::new(),
            relations: Vec::new(),
        }
    }

    fn create_with_editable(
        store: &MemoryStore,
        db: &AppDatabase,
        slug: &str,
        scope: &str,
        workspace_path: &str,
        editable: MemoryEditableDraftDto,
        revision: i64,
    ) -> MemoryCreateResultDto {
        store
            .create(
                db,
                &MemoryCreateInputDto {
                    action: "create".to_string(),
                    workspace_path: workspace_path.to_string(),
                    expected_catalog_revision: revision,
                    draft: MemoryCreateDraftDto {
                        slug: slug.to_string(),
                        scope: scope.to_string(),
                        r#type: "user".to_string(),
                        editable,
                    },
                },
            )
            .expect("create")
    }

    fn assert_validation_field(error: &anyhow::Error, expected_field: &'static str) {
        assert!(
            matches!(
                error.downcast_ref::<ServiceError>(),
                Some(ServiceError::Validation { field, .. }) if *field == expected_field
            ),
            "expected ServiceError::Validation on `{}`; got: {:?}",
            expected_field,
            error
        );
    }

    #[test]
    fn browse_no_query_does_not_read_body() {
        let (store, db, _root) = setup();
        create_with_editable(
            &store,
            &db,
            "alpha",
            "global",
            "/mock/workspace",
            make_editable("alpha memory", "alpha body content"),
            1,
        );
        create_with_editable(
            &store,
            &db,
            "beta",
            "global",
            "/mock/workspace",
            make_editable("beta memory", "beta body content"),
            2,
        );
        create_with_editable(
            &store,
            &db,
            "gamma",
            "global",
            "/mock/workspace",
            make_editable("gamma memory", "gamma body content"),
            3,
        );

        let reads_before = store.body_read_count();
        let page = store
            .browse(
                &db,
                &MemoryBrowseInputDto {
                    workspace_path: "/mock/workspace".to_string(),
                    query: String::new(),
                    scope_filter: "all".to_string(),
                    type_filter: "all".to_string(),
                    cursor: None,
                    limit: 50,
                },
            )
            .expect("browse");
        let reads_after = store.body_read_count();

        assert_eq!(page.items.len(), 3);
        assert_eq!(
            reads_after - reads_before,
            0,
            "no-query browse must not read body files"
        );
        for item in &page.items {
            assert!(
                item.match_field.is_none(),
                "no-query browse must not produce match fields"
            );
        }
    }

    #[test]
    fn browse_with_query_uses_fts_match() {
        let (store, db, _root) = setup();
        create_with_editable(
            &store,
            &db,
            "alpha",
            "global",
            "/mock/workspace",
            make_editable("alpha description", "kernel scheduler notes"),
            1,
        );
        create_with_editable(
            &store,
            &db,
            "beta",
            "global",
            "/mock/workspace",
            make_editable("beta description", "kernel memory management notes"),
            2,
        );
        create_with_editable(
            &store,
            &db,
            "gamma",
            "global",
            "/mock/workspace",
            make_editable("gamma description", "completely different topic"),
            3,
        );

        let page = store
            .browse(
                &db,
                &MemoryBrowseInputDto {
                    workspace_path: "/mock/workspace".to_string(),
                    query: "kernel".to_string(),
                    scope_filter: "all".to_string(),
                    type_filter: "all".to_string(),
                    cursor: None,
                    limit: 50,
                },
            )
            .expect("browse");

        assert_eq!(page.items.len(), 2);
        // slugs ("alpha", "beta") and descriptions ("alpha description", ...) do not
        // contain "kernel"; the match must come from the body field.
        assert!(page
            .items
            .iter()
            .all(|item| item.match_field.as_ref().map(|m| m.field.as_str()) == Some("body")));
        assert_eq!(page.total, 2);
    }

    #[test]
    fn browse_field_priority_slug_over_description() {
        let (store, db, _root) = setup();
        let editable = make_editable("priority entry", "unrelated body");
        create_with_editable(
            &store,
            &db,
            "priority-slug",
            "global",
            "/mock/workspace",
            editable,
            1,
        );

        let page = store
            .browse(
                &db,
                &MemoryBrowseInputDto {
                    workspace_path: "/mock/workspace".to_string(),
                    query: "priority".to_string(),
                    scope_filter: "all".to_string(),
                    type_filter: "all".to_string(),
                    cursor: None,
                    limit: 50,
                },
            )
            .expect("browse");

        assert_eq!(page.items.len(), 1);
        let matched = page.items[0]
            .match_field
            .as_ref()
            .expect("match field present");
        assert_eq!(matched.field, "slug");
    }

    #[test]
    fn browse_field_priority_body_over_alias() {
        let (store, db, _root) = setup();
        let mut editable = make_editable("placeholder description", "priority body content");
        editable.aliases = vec!["priority-alias".to_string()];
        create_with_editable(
            &store,
            &db,
            "neutral-slug",
            "global",
            "/mock/workspace",
            editable,
            1,
        );

        let page = store
            .browse(
                &db,
                &MemoryBrowseInputDto {
                    workspace_path: "/mock/workspace".to_string(),
                    query: "priority".to_string(),
                    scope_filter: "all".to_string(),
                    type_filter: "all".to_string(),
                    cursor: None,
                    limit: 50,
                },
            )
            .expect("browse");

        assert_eq!(page.items.len(), 1);
        let matched = page.items[0]
            .match_field
            .as_ref()
            .expect("match field present");
        assert_eq!(
            matched.field, "body",
            "body must outrank alias per MEMORY_MATCH_FIELDS"
        );
    }

    #[test]
    fn browse_alias_priority_picks_non_first_alias() {
        // Mock/Rust parity: Rust used to check only aliases.first(), so a
        // memory whose nth-alias (n > 0) matched the query returned no
        // match metadata, while the Mock iterated every alias and produced
        // an alias hit. With the fix, Rust must iterate all aliases.
        let (store, db, _root) = setup();
        let mut editable = make_editable("neutral description", "neutral body content");
        editable.aliases = vec![
            "alpha one".to_string(),
            "beta discoverable".to_string(),
            "gamma three".to_string(),
        ];
        create_with_editable(
            &store,
            &db,
            "neutral-slug",
            "global",
            "/mock/workspace",
            editable,
            1,
        );

        let page = store
            .browse(
                &db,
                &MemoryBrowseInputDto {
                    workspace_path: "/mock/workspace".to_string(),
                    query: "beta discoverable".to_string(),
                    scope_filter: "all".to_string(),
                    type_filter: "all".to_string(),
                    cursor: None,
                    limit: 50,
                },
            )
            .expect("browse");

        assert_eq!(page.items.len(), 1, "row must surface via FTS on the alias");
        let matched = page.items[0]
            .match_field
            .as_ref()
            .expect("match metadata required for alias hit");
        assert_eq!(
            matched.field, "alias",
            "non-first alias must produce an alias match"
        );
        assert!(
            matched.excerpt.contains("beta discoverable"),
            "excerpt must contain the matching alias; got: {}",
            matched.excerpt
        );
    }

    #[test]
    fn browse_trigram_matches_chinese_substring() {
        let (store, db, _root) = setup();
        create_with_editable(
            &store,
            &db,
            "chinese",
            "global",
            "/mock/workspace",
            make_editable("内存条目", "连接池配置需要仔细调整以避免泄漏"),
            1,
        );

        let page = store
            .browse(
                &db,
                &MemoryBrowseInputDto {
                    workspace_path: "/mock/workspace".to_string(),
                    // trigram tokenizer requires at least 3 codepoints; "连接池"
                    // exercises CJK substring matching while satisfying that floor.
                    query: "连接池".to_string(),
                    scope_filter: "all".to_string(),
                    type_filter: "all".to_string(),
                    cursor: None,
                    limit: 50,
                },
            )
            .expect("browse");

        assert_eq!(page.items.len(), 1);
        let matched = page.items[0]
            .match_field
            .as_ref()
            .expect("match field present");
        assert_eq!(matched.field, "body");
    }

    #[test]
    fn browse_trigram_matches_substring_inside_word() {
        // trigram tokenizer performs substring matching (unlike unicode61 word-level);
        // a query that is part of a larger token must still match.
        let (store, db, _root) = setup();
        create_with_editable(
            &store,
            &db,
            "substring",
            "global",
            "/mock/workspace",
            make_editable("connector design", "the mongodb connection pool is robust"),
            1,
        );

        let page = store
            .browse(
                &db,
                &MemoryBrowseInputDto {
                    workspace_path: "/mock/workspace".to_string(),
                    query: "connect".to_string(),
                    scope_filter: "all".to_string(),
                    type_filter: "all".to_string(),
                    cursor: None,
                    limit: 50,
                },
            )
            .expect("browse");

        // FTS hit + compute_field_priority_match returns first field hit.
        // description "connector design" matches "connect" first.
        assert_eq!(page.items.len(), 1);
    }

    #[test]
    fn browse_query_too_long_returns_validation_error() {
        let (store, db, _root) = setup();
        create_with_editable(
            &store,
            &db,
            "length-target",
            "global",
            "/mock/workspace",
            make_editable("length description", "length body content"),
            1,
        );
        // validate_browse_input enforces QUERY_MAX_LENGTH and surfaces a
        // validation("query", ...) error before any SQL runs.
        let too_long = "a".repeat(QUERY_MAX_LENGTH + 1);
        let err = store
            .browse(
                &db,
                &MemoryBrowseInputDto {
                    workspace_path: "/mock/workspace".to_string(),
                    query: too_long,
                    scope_filter: "all".to_string(),
                    type_filter: "all".to_string(),
                    cursor: None,
                    limit: 50,
                },
            )
            .expect_err("over-length query must produce an Err");
        assert_validation_field(&err, "query");
    }

    #[test]
    fn browse_rejects_query_below_min_length() {
        let (store, db, _root) = setup();
        create_with_editable(
            &store,
            &db,
            "cjk-target",
            "global",
            "/mock/workspace",
            make_editable("cjk description", "连接池 is the body content"),
            1,
        );
        // CJK query "连接" is 2 codepoints; the trigram tokenizer would
        // silently return no matches. Surface a typed validation error instead.
        let err = store
            .browse(
                &db,
                &MemoryBrowseInputDto {
                    workspace_path: "/mock/workspace".to_string(),
                    query: "连接".to_string(),
                    scope_filter: "all".to_string(),
                    type_filter: "all".to_string(),
                    cursor: None,
                    limit: 50,
                },
            )
            .expect_err("sub-min-length query must produce an Err");
        assert!(
            matches!(
                err.downcast_ref::<ServiceError>(),
                Some(ServiceError::Validation { field, detail })
                    if *field == "query"
                        && detail == "Memory query must be at least 3 characters"
            ),
            "expected validation('query', min-length message); got: {:?}",
            err
        );
    }

    #[test]
    fn browse_fts_syntax_error_returns_validation_error() {
        let (store, db, _root) = setup();
        create_with_editable(
            &store,
            &db,
            "syntax-target",
            "global",
            "/mock/workspace",
            make_editable("syntax description", "syntax body content"),
            1,
        );
        // An unterminated FTS5 string literal (`"ab`, 3 codepoints so it
        // passes QUERY_MIN_LENGTH) reaches the trigram MATCH executor and
        // surfaces as a SqliteFailure during row iteration. select_fts_match_slugs
        // folds any FTS-level error into a validation("query", ...) so the IPC
        // layer returns 400, not 500. The message check pins this to the FTS
        // path (vs the min-length validator's "at least 3 characters" message).
        let err = store
            .browse(
                &db,
                &MemoryBrowseInputDto {
                    workspace_path: "/mock/workspace".to_string(),
                    query: "\"ab".to_string(),
                    scope_filter: "all".to_string(),
                    type_filter: "all".to_string(),
                    cursor: None,
                    limit: 50,
                },
            )
            .expect_err("FTS syntax error must produce an Err");
        assert!(
            matches!(
                err.downcast_ref::<ServiceError>(),
                Some(ServiceError::Validation { field, detail })
                    if *field == "query"
                        && detail == "Memory query was rejected by the search index"
            ),
            "expected FTS-layer validation('query', rejected-by-index); got: {:?}",
            err
        );
    }

    #[test]
    fn browse_stale_fts_row_filtered_by_join() {
        let (store, db, _root) = setup();
        create_with_editable(
            &store,
            &db,
            "real",
            "global",
            "/mock/workspace",
            make_editable("real description", "real body content"),
            1,
        );
        // inject an FTS row with no matching memory_meta slug.
        db.with_memory_index(|conn| {
            conn.execute(
                "INSERT INTO memory_fts_tri (rowid, slug, text) VALUES (NULL, 'ghost-slug', 'ghost marker content')",
                [],
            )
            .map_err(|e| anyhow::anyhow!(e))?;
            Ok::<_, anyhow::Error>(())
        })
        .expect("inject ghost FTS row");

        let page = store
            .browse(
                &db,
                &MemoryBrowseInputDto {
                    workspace_path: "/mock/workspace".to_string(),
                    query: "ghost".to_string(),
                    scope_filter: "all".to_string(),
                    type_filter: "all".to_string(),
                    cursor: None,
                    limit: 50,
                },
            )
            .expect("browse must not panic on stale FTS rows");

        assert_eq!(
            page.items.len(),
            0,
            "stale FTS rows must be filtered by the slug IN (...) JOIN"
        );
    }

    #[test]
    fn browse_cursor_pagination_with_query() {
        let (store, db, _root) = setup();
        // 25 memories whose body contains "kernel"; 25 distractors without it.
        for i in 0..50 {
            let is_kernel = i % 2 == 0;
            let body = if is_kernel {
                format!("kernel entry number {i}")
            } else {
                format!("distractor number {i}")
            };
            let slug = if is_kernel {
                format!("kernel-{i:02}")
            } else {
                format!("distractor-{i:02}")
            };
            create_with_editable(
                &store,
                &db,
                &slug,
                "global",
                "/mock/workspace",
                make_editable("description", &body),
                (i as i64) + 1,
            );
        }

        let mut all_slugs: Vec<String> = Vec::new();
        let mut cursor: Option<String> = None;
        loop {
            let page = store
                .browse(
                    &db,
                    &MemoryBrowseInputDto {
                        workspace_path: "/mock/workspace".to_string(),
                        query: "kernel".to_string(),
                        scope_filter: "all".to_string(),
                        type_filter: "all".to_string(),
                        cursor: cursor.clone(),
                        limit: 10,
                    },
                )
                .expect("browse page");
            assert_eq!(page.total, 25, "25 kernel memories match the query");
            for item in page.items {
                all_slugs.push(item.memory.slug.clone());
            }
            cursor = page.next_cursor;
            if cursor.is_none() {
                break;
            }
        }
        assert_eq!(all_slugs.len(), 25);
        // all kernels, no distractors
        assert!(all_slugs.iter().all(|slug| slug.starts_with("kernel-")));
        // no duplicates across pages
        let unique: std::collections::BTreeSet<&str> =
            all_slugs.iter().map(String::as_str).collect();
        assert_eq!(unique.len(), 25);
    }

    #[test]
    fn browse_workspace_scope_isolation_with_fts() {
        let (store, db, _root) = setup();
        create_with_editable(
            &store,
            &db,
            "global-kernel",
            "global",
            "/any/workspace",
            make_editable("global description", "kernel global body"),
            1,
        );
        create_with_editable(
            &store,
            &db,
            "workspace-a-kernel",
            "project",
            "/workspace/a",
            make_editable("a description", "kernel workspace a body"),
            2,
        );
        create_with_editable(
            &store,
            &db,
            "workspace-b-kernel",
            "project",
            "/workspace/b",
            make_editable("b description", "kernel workspace b body"),
            3,
        );

        let page_a = store
            .browse(
                &db,
                &MemoryBrowseInputDto {
                    workspace_path: "/workspace/a".to_string(),
                    query: "kernel".to_string(),
                    scope_filter: "all".to_string(),
                    type_filter: "all".to_string(),
                    cursor: None,
                    limit: 50,
                },
            )
            .expect("browse a");
        // global is visible from any workspace; project-a is visible from a; project-b is not.
        assert_eq!(page_a.items.len(), 2);
        let slugs: Vec<&str> = page_a
            .items
            .iter()
            .map(|item| item.memory.slug.as_str())
            .collect();
        assert!(slugs.contains(&"global-kernel"));
        assert!(slugs.contains(&"workspace-a-kernel"));
        assert!(!slugs.contains(&"workspace-b-kernel"));
    }
}
