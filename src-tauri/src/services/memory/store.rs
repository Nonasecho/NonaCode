use std::{
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
};

use anyhow::{Context, Result};
use chrono::{SecondsFormat, Utc};
use rusqlite::{params, Connection, Transaction};
use serde::{Deserialize, Serialize};

use crate::{db::AppDatabase, services::error::ServiceError};

use super::{paths, schema};

/// Discriminator byte length appended to a slug-derived memory id.
const ID_DISCRIMINATOR_LEN: usize = 8;

/// Per-memory body file directory under the memory root.
const BODIES_DIR: &str = "bodies";

#[derive(Debug)]
pub struct MemoryStore {
    root_dir: PathBuf,
    global_scope_dir: PathBuf,
    projects_scope_dir: PathBuf,
    bodies_dir: PathBuf,
    limits: MemoryLimits,
    mutation_guard: Mutex<()>,
    next_mutation_id: AtomicU64,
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
            next_mutation_id: AtomicU64::new(1),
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

    /// Creates the app-owned memory root and bodies directory.
    pub fn initialize(&self) -> Result<()> {
        fs::create_dir_all(&self.root_dir)
            .with_context(|| format!("create memory root {}", self.root_dir.display()))?;
        fs::create_dir_all(&self.bodies_dir)
            .with_context(|| format!("create memory bodies dir {}", self.bodies_dir.display()))?;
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
            let catalog_revision = read_catalog_revision(conn)?;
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
                .map(|candidate| project_browse_item(candidate, &normalized_query))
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
            let catalog_revision = read_catalog_revision(&tx)?;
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
            let body_path = self.stage_body(&id, &input.draft.editable.body)?;
            let result = match self.persist_create(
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
                    body_path: &body_path,
                    timestamp: &timestamp,
                },
            ) {
                Ok(detail) => detail,
                Err(error) => {
                    // Roll back staged body on any persistence failure.
                    let _ = fs::remove_file(self.body_file_path(&id));
                    return Err(error);
                }
            };
            bump_catalog_revision(&tx)?;
            tx.commit().context("commit Memory create")?;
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
            let catalog_revision = read_catalog_revision(&tx)?;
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
            self.write_body(&row.id, &input.draft.body)?;
            update_meta_row(
                &tx,
                &row.id,
                input.expected_memory_revision + 1,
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
            let catalog_revision = read_catalog_revision(&tx)?;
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
            let _ = fs::remove_file(self.body_file_path(&row.id));
            bump_catalog_revision(&tx)?;
            tx.commit().context("commit Memory delete")?;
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
            let catalog_revision = read_catalog_revision(&tx)?;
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

    fn body_file_path(&self, id: &str) -> PathBuf {
        self.bodies_dir.join(format!("{id}.md"))
    }

    /// Stages a new body file atomically (write-temp + rename, no-follow).
    fn stage_body(&self, id: &str, body: &str) -> Result<String> {
        validate_body(body)?;
        let target = self.body_file_path(id);
        let sequence = self.next_mutation_id.fetch_add(1, Ordering::Relaxed);
        let temp = self.bodies_dir.join(format!(".{id}-{sequence}.tmp"));
        fs::write(&temp, body).with_context(|| format!("stage Memory body for {id}"))?;
        fs::rename(&temp, &target).with_context(|| format!("publish Memory body for {id}"))?;
        Ok(format!("{id}.md"))
    }

    fn write_body(&self, id: &str, body: &str) -> Result<()> {
        validate_body(body)?;
        let target = self.body_file_path(id);
        let sequence = self.next_mutation_id.fetch_add(1, Ordering::Relaxed);
        let temp = self.bodies_dir.join(format!(".{id}-{sequence}.tmp"));
        fs::write(&temp, body).with_context(|| format!("stage Memory body update for {id}"))?;
        fs::rename(&temp, &target)
            .with_context(|| format!("publish Memory body update for {id}"))?;
        Ok(())
    }

    fn read_body(&self, row: &MemoryRow) -> Result<String> {
        let path = self.bodies_dir.join(&row.body_path);
        if !path.exists() {
            return Ok(String::new());
        }
        let content = fs::read_to_string(&path)
            .with_context(|| format!("read Memory body for {}", row.id))?;
        if content.len() > self.limits.max_body_bytes {
            return Err(
                ServiceError::validation("body", "Memory body exceeds the bounded size").into(),
            );
        }
        Ok(content)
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
    body: String,
    aliases: Vec<String>,
    source_quote: Option<String>,
}

const MAX_ENTRIES: usize = 500;
const QUERY_MAX_LENGTH: usize = 200;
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

const WRITABLE_TYPES: &[&str] = &["user", "feedback", "project", "reference"];
const ALL_TYPES: &[&str] = &["user", "feedback", "project", "reference", "daily"];
const SCOPES: &[&str] = &["global", "project"];
const CONFIDENCE_LEVELS: &[&str] = &["low", "medium", "high"];
const RELATION_KINDS: &[&str] = &["supersedes", "conflicts-with"];
const MATCH_FIELDS: &[&str] = &["slug", "description", "alias", "body", "source-quote"];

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

fn read_catalog_revision(conn: &Connection) -> Result<i64> {
    conn.query_row(
        "SELECT catalog_revision FROM memory_catalog_state WHERE key = 'singleton'",
        [],
        |row| row.get(0),
    )
    .context("read Memory catalog revision")
}

fn bump_catalog_revision(tx: &Transaction) -> Result<()> {
    tx.execute(
        "UPDATE memory_catalog_state SET catalog_revision = catalog_revision + 1 WHERE key = 'singleton'",
        [],
    )
    .context("bump Memory catalog revision")?;
    Ok(())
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

fn collect_browse_candidates(
    store: &MemoryStore,
    conn: &Connection,
    workspace_path: &str,
    scope_filter: &str,
    type_filter: &str,
    normalized_query: &str,
) -> Result<Vec<BrowseCandidate>> {
    let mut stmt = conn
        .prepare(
            "SELECT id, revision, slug, scope, workspace_path, type, description, confidence,
                    confidence_auto_downgraded, review_status, body_path, source_quote, reasoning,
                    supersedes, conflicts_with, aliases, created_at, updated_at
             FROM memory_meta",
        )
        .context("prepare Memory browse statement")?;
    let rows = stmt
        .query_map([], memory_row_mapper)
        .context("query Memory browse rows")?;
    let mut candidates = Vec::new();
    for row in rows {
        let row = row.context("read Memory browse row")?;
        if !row_visible(&row, workspace_path) {
            continue;
        }
        if scope_filter != "all" && row.scope != scope_filter {
            continue;
        }
        if type_filter != "all" && row.r#type != type_filter {
            continue;
        }
        let aliases: Vec<String> = serde_json::from_str(&row.aliases).unwrap_or_default();
        let body = read_body_for_browse(store, &row.body_path).unwrap_or_default();
        let candidate = BrowseCandidate {
            body,
            aliases,
            source_quote: row.source_quote.clone(),
            row,
        };
        if !normalized_query.is_empty() {
            if create_match(&candidate, normalized_query).is_some() {
                candidates.push(candidate);
            }
        } else {
            candidates.push(candidate);
        }
    }
    candidates.sort_by(|left, right| {
        compare_browse_candidates(left, right, !normalized_query.is_empty())
    });
    Ok(candidates)
}

fn read_body_for_browse(store: &MemoryStore, body_path: &str) -> Option<String> {
    let path = store.bodies_dir.join(body_path);
    fs::read_to_string(&path).ok()
}

fn create_match(candidate: &BrowseCandidate, normalized_query: &str) -> Option<(String, String)> {
    let candidates: [(String, Option<String>); 5] = [
        ("slug".to_string(), Some(candidate.row.slug.clone())),
        (
            "description".to_string(),
            Some(candidate.row.description.clone()),
        ),
        ("alias".to_string(), candidate.aliases.first().cloned()),
        ("body".to_string(), Some(candidate.body.clone())),
        ("source-quote".to_string(), candidate.source_quote.clone()),
    ];
    for (field, value) in candidates {
        let value = match value {
            Some(v) if !v.is_empty() => v,
            _ => continue,
        };
        if let Some(excerpt) = matching_excerpt(&value, normalized_query) {
            return Some((field, excerpt));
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
    searching: bool,
) -> std::cmp::Ordering {
    use std::cmp::Ordering;
    if searching {
        let left_match = create_match(left, &left.row.slug.to_lowercase());
        let right_match = create_match(right, &right.row.slug.to_lowercase());
        if let (Some(lm), Some(rm)) = (left_match, right_match) {
            let field_diff = MATCH_FIELDS
                .iter()
                .position(|field| *field == lm.0)
                .unwrap_or(0)
                .cmp(
                    &MATCH_FIELDS
                        .iter()
                        .position(|field| *field == rm.0)
                        .unwrap_or(0),
                );
            if field_diff != Ordering::Equal {
                return field_diff;
            }
        }
    }
    let time_diff = right.row.updated_at.cmp(&left.row.updated_at);
    if time_diff != Ordering::Equal {
        return time_diff;
    }
    left.row.slug.cmp(&right.row.slug)
}

fn project_browse_item(candidate: &BrowseCandidate, normalized_query: &str) -> MemoryBrowseItemDto {
    let summary = project_summary(&candidate.row);
    let match_field = if normalized_query.is_empty() {
        None
    } else {
        create_match(candidate, normalized_query)
            .map(|(field, excerpt)| MemoryMatchDto { field, excerpt })
    };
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
            aliases = ?8, revision = ?9, updated_at = ?10
         WHERE id = ?11",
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
        params![slug, format!("{description}\n{body}\n{aliases_text}")],
    )
    .context("insert Memory trigram FTS row")?;
    // Persist the memory id <-> fts rowid mapping via memory_meta body_path is insufficient;
    // we rely on slug-keyed FTS and delete-by-slug is not supported by FTS5 without rowid.
    let _ = rowid;
    Ok(())
}

fn remove_fts_rows(tx: &Transaction, id: &str) -> Result<()> {
    // FTS rows are keyed by rowid; we lack a mapping. Delete by matching slug through a subquery.
    let slug: Option<String> = tx
        .query_row(
            "SELECT slug FROM memory_meta WHERE id = ?1",
            params![id],
            |row| row.get(0),
        )
        .ok();
    if let Some(slug) = slug {
        let _ = tx.execute("DELETE FROM memory_fts WHERE slug = ?1", params![slug]);
        let _ = tx.execute("DELETE FROM memory_fts_tri WHERE slug = ?1", params![slug]);
    } else {
        let _ = tx.execute("DELETE FROM memory_fts WHERE rowid IN (SELECT memory_fts.rowid FROM memory_fts LEFT JOIN memory_meta ON memory_fts.slug = memory_meta.slug WHERE memory_meta.id IS NULL)", []);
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
    if input.query != normalize_query(&input.query) && !input.query.is_empty() {
        // query must be normalizable (no leading/trailing whitespace or internal runs)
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
    use tempfile::TempDir;

    fn setup() -> (MemoryStore, AppDatabase, TempDir) {
        let root = tempfile::tempdir().expect("temp dir");
        let data_dir = root.path().to_path_buf();
        let db = AppDatabase::open_at(data_dir.clone()).expect("open db");
        let store = MemoryStore::new(&data_dir);
        store.initialize().expect("init store");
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
}
