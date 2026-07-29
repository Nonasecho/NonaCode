use std::collections::HashSet;

use anyhow::{Context, Result};
use chrono::{DateTime, Datelike, Duration, SecondsFormat, Utc};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::{
    db::AppDatabase,
    services::{
        error::ServiceError,
        provider_model_settings::store::{load_snapshot, ProviderModelSettingsSnapshot},
    },
};

// Bounded constants mirroring src/domain/memoryOrganizer.ts.
const SCOPE_LIMIT: i64 = 500;
const MAX_HISTORY: usize = 40;
const ID_MAX_LENGTH: usize = 128;
const TEXT_MAX_LENGTH: usize = 1_000;

const FREQUENCIES: [&str; 3] = ["none", "daily", "weekly"];
const TARGET_SCOPES: [&str; 4] = ["all", "global", "projects", "current-project"];
const MODES: [&str; 3] = ["conservative", "standard", "aggressive"];
const HISTORY_FILTERS: [&str; 4] = ["all", "running", "completed", "failed"];
const QUOTA_LEVELS: [&str; 5] = ["normal", "notice", "degraded", "critical", "exhausted"];

// ===========================================================================
// Wire DTOs (camelCase). Output DTOs Serialize; input DTOs Deserialize.
// ===========================================================================

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MemoryOrganizerModelRefDto {
    pub id: String,
    pub provider_id: String,
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MemoryOrganizerSettingsDraftDto {
    pub enabled: bool,
    pub model: Option<MemoryOrganizerModelRefDto>,
    pub frequency: String,
    pub local_time: String,
    pub weekday: Option<i64>,
    pub target_scope: String,
    pub mode: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MemoryOrganizerSettingsDto {
    #[serde(flatten)]
    pub draft: MemoryOrganizerSettingsDraftDto,
    pub revision: i64,
    pub next_run_at: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryOrganizerSettingsUpdateInputDto {
    pub expected_revision: i64,
    pub draft: MemoryOrganizerSettingsDraftDto,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MemoryQuotaScopeKeyDto {
    pub scope: String,
    pub workspace_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MemoryQuotaRowDto {
    #[serde(flatten)]
    pub key: MemoryQuotaScopeKeyDto,
    pub used: i64,
    pub limit: i64,
    pub headroom: i64,
    pub unreviewed_count: i64,
    pub archived_count: i64,
    pub oldest_unreviewed_age_days: Option<i64>,
    pub level: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MemoryQuotaSummaryDto {
    pub catalog_revision: i64,
    pub generated_at: String,
    pub rows: Vec<MemoryQuotaRowDto>,
    pub tightest_scope: Option<MemoryQuotaScopeKeyDto>,
    pub level: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryQuotaReadInputDto {
    pub workspace_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryOrganizerTokenUsageDto {
    pub input: i64,
    pub output: i64,
    pub total: i64,
}

// actionCounts is a fixed 5-key record; modeled as camelCase JSON on the wire.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MemoryOrganizerActionCountsDto {
    pub keep: i64,
    #[serde(rename = "merge-into")]
    pub merge_into: i64,
    pub delete: i64,
    #[serde(rename = "mark-review")]
    pub mark_review: i64,
    #[serde(rename = "rewrite-hint")]
    pub rewrite_hint: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryOrganizerRunSummaryDto {
    pub id: String,
    pub revision: i64,
    pub trigger: String,
    pub status: String,
    pub phase: String,
    pub target_scope: String,
    pub workspace_path: Option<String>,
    pub mode: String,
    pub model: MemoryOrganizerModelRefDto,
    pub started_at: String,
    pub completed_at: Option<String>,
    pub catalog_revision: i64,
    pub input_count: i64,
    pub final_count: i64,
    pub cluster_count: i64,
    pub compression_ratio: f64,
    pub token_usage: MemoryOrganizerTokenUsageDto,
    pub quota_headroom_at_start: i64,
    pub action_counts: MemoryOrganizerActionCountsDto,
    pub review_note_count: i64,
    pub rejection_count: i64,
    pub applied_decision_count: i64,
    pub total_decision_count: i64,
    pub failure_message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryOrganizerRunDetailDto {
    #[serde(flatten)]
    pub summary: MemoryOrganizerRunSummaryDto,
    // The nested detail fields are stored inside document_json and read back as
    // opaque JSON values so Task 3.2.2 can extend the decision/bucket/note shape
    // without a further migration. They pass through unchanged.
    pub settings: serde_json::Value,
    pub review_notes: serde_json::Value,
    pub rejection_buckets: serde_json::Value,
    pub decisions: serde_json::Value,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryOrganizerHistorySnapshotDto {
    pub revision: i64,
    pub status_filter: String,
    pub runs: Vec<MemoryOrganizerRunSummaryDto>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryOrganizerHistoryInputDto {
    pub status_filter: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryOrganizerRunReadInputDto {
    pub run_id: String,
}

// ===========================================================================
// Store
// ===========================================================================

#[derive(Debug, Default)]
pub struct MemoryOrganizerStore;

impl MemoryOrganizerStore {
    pub fn new() -> Self {
        Self
    }

    pub fn list_models(&self, db: &AppDatabase) -> Result<Vec<MemoryOrganizerModelRefDto>> {
        db.with_config(|connection| {
            let snapshot = load_snapshot(connection)?;
            let models = project_models(&snapshot)?;
            validate_model_catalog(&models)?;
            Ok(models)
        })
    }

    pub fn read_settings(&self, db: &AppDatabase) -> Result<MemoryOrganizerSettingsDto> {
        db.with_config(|connection| {
            let row = load_settings_row(connection)?;
            let settings = row_to_settings(&row);
            validate_settings(&settings)?;
            Ok(settings)
        })
    }

    pub fn update_settings(
        &self,
        db: &AppDatabase,
        input: MemoryOrganizerSettingsUpdateInputDto,
    ) -> Result<MemoryOrganizerSettingsDto> {
        validate_settings_update_input(&input)?;
        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start organizer settings mutation transaction")?;
            let current_row = load_settings_row(&transaction)?;
            let current = row_to_settings(&current_row);
            validate_settings(&current)?;
            if input.expected_revision != current.revision {
                return Err(ServiceError::validation(
                    "expectedRevision",
                    "Memory Organizer settings revision is stale",
                )
                .into());
            }
            let provider_snapshot = load_snapshot(&transaction)?;
            validate_model_available(&input.draft, &provider_snapshot)?;

            let next_run_at = calculate_next_run(&input.draft, Utc::now());
            let next = MemoryOrganizerSettingsDto {
                draft: input.draft.clone(),
                revision: current.revision + 1,
                next_run_at,
            };
            validate_settings(&next)?;
            persist_settings(&transaction, &next)?;
            transaction
                .commit()
                .context("commit organizer settings mutation transaction")?;
            Ok(next)
        })
    }

    pub fn read_quota(
        &self,
        db: &AppDatabase,
        input: MemoryQuotaReadInputDto,
    ) -> Result<MemoryQuotaSummaryDto> {
        validate_quota_read_input(&input)?;
        db.with_memory_index(|connection| {
            let catalog_revision = read_catalog_revision(connection)?;
            let now = Utc::now();
            let generated_at = now_iso();
            let rows = build_quota_rows(connection, &input, now)?;
            validate_quota_rows(&rows)?;
            let summary = MemoryQuotaSummaryDto {
                catalog_revision,
                generated_at,
                tightest_scope: tightest_scope(&rows),
                level: aggregate_level(&rows),
                rows,
            };
            validate_quota_summary(&summary)?;
            Ok(summary)
        })
    }

    pub fn list_history(
        &self,
        db: &AppDatabase,
        input: MemoryOrganizerHistoryInputDto,
    ) -> Result<MemoryOrganizerHistorySnapshotDto> {
        validate_history_input(&input)?;
        db.with_config(|connection| {
            let history_revision = read_history_revision(connection)?;
            let mut statement = connection
                .prepare(
                    "SELECT document_json
                     FROM memory_organizer_run
                     WHERE ?1 = 'all' OR status = ?1
                     ORDER BY started_at DESC
                     LIMIT ?2",
                )
                .context("prepare organizer history query")?;
            let runs = statement
                .query_map(params![input.status_filter, MAX_HISTORY as i64], |row| {
                    let document: String = row.get(0)?;
                    Ok(serde_json::from_str::<MemoryOrganizerRunSummaryDto>(
                        &document,
                    ))
                })
                .context("query organizer history")?
                .collect::<rusqlite::Result<Vec<serde_json::Result<MemoryOrganizerRunSummaryDto>>>>(
                )
                .context("collect organizer history")?;
            let runs = runs
                .into_iter()
                .collect::<serde_json::Result<Vec<_>>>()
                .context("decode organizer history documents")?;
            Ok(MemoryOrganizerHistorySnapshotDto {
                revision: history_revision,
                status_filter: input.status_filter,
                runs,
            })
        })
    }

    pub fn read_run(
        &self,
        db: &AppDatabase,
        input: MemoryOrganizerRunReadInputDto,
    ) -> Result<MemoryOrganizerRunDetailDto> {
        validate_run_read_input(&input)?;
        db.with_config(|connection| {
            let document: Option<String> = connection
                .query_row(
                    "SELECT document_json FROM memory_organizer_run WHERE id = ?1",
                    params![input.run_id],
                    |row| row.get(0),
                )
                .optional()
                .context("query organizer run")?;
            let document = document.ok_or_else(|| {
                ServiceError::not_found(
                    "memory_organizer_run",
                    "Memory Organizer run was not found",
                )
            })?;
            let detail = serde_json::from_str::<MemoryOrganizerRunDetailDto>(&document)
                .context("decode organizer run document")?;
            Ok(detail)
        })
    }
}

// ===========================================================================
// Projection and persistence
// ===========================================================================

fn project_models(
    snapshot: &ProviderModelSettingsSnapshot,
) -> Result<Vec<MemoryOrganizerModelRefDto>> {
    let models = snapshot
        .providers
        .iter()
        .filter(|provider| provider.enabled)
        .flat_map(|provider| {
            provider
                .models
                .iter()
                .filter(|model| model.enabled)
                .map(|model| MemoryOrganizerModelRefDto {
                    id: model.id.clone(),
                    provider_id: provider.id.clone(),
                    label: model.label.clone(),
                })
        })
        .collect::<Vec<_>>();
    Ok(models)
}

fn validate_model_available(
    draft: &MemoryOrganizerSettingsDraftDto,
    snapshot: &ProviderModelSettingsSnapshot,
) -> Result<()> {
    let Some(model) = draft.model.as_ref() else {
        return Ok(());
    };
    let available = snapshot.providers.iter().any(|provider| {
        provider.enabled
            && provider.models.iter().any(|candidate| {
                candidate.enabled
                    && candidate.id == model.id
                    && provider.id == model.provider_id
                    && candidate.label == model.label
            })
    });
    if !available {
        return Err(
            ServiceError::validation("model", "Memory Organizer Model is unavailable").into(),
        );
    }
    Ok(())
}

struct SettingsRow {
    revision: i64,
    enabled: bool,
    model_id: Option<String>,
    model_provider_id: Option<String>,
    model_label: Option<String>,
    frequency: String,
    local_time: String,
    weekday: Option<i64>,
    target_scope: String,
    mode: String,
    next_run_at: Option<String>,
}

fn load_settings_row(conn: &rusqlite::Connection) -> Result<SettingsRow> {
    conn.query_row(
        "SELECT revision, enabled, model_id, model_provider_id, model_label,
                frequency, local_time, weekday, target_scope, mode, next_run_at
         FROM memory_organizer_settings WHERE singleton_id = 1",
        [],
        |row| {
            Ok(SettingsRow {
                revision: row.get(0)?,
                enabled: row.get::<_, i64>(1)? != 0,
                model_id: row.get(2)?,
                model_provider_id: row.get(3)?,
                model_label: row.get(4)?,
                frequency: row.get(5)?,
                local_time: row.get(6)?,
                weekday: row.get(7)?,
                target_scope: row.get(8)?,
                mode: row.get(9)?,
                next_run_at: row.get(10)?,
            })
        },
    )
    .context("read organizer settings singleton")
}

fn row_to_settings(row: &SettingsRow) -> MemoryOrganizerSettingsDto {
    let model = match (&row.model_id, &row.model_provider_id, &row.model_label) {
        (Some(id), Some(provider_id), Some(label)) => Some(MemoryOrganizerModelRefDto {
            id: id.clone(),
            provider_id: provider_id.clone(),
            label: label.clone(),
        }),
        _ => None,
    };
    MemoryOrganizerSettingsDto {
        draft: MemoryOrganizerSettingsDraftDto {
            enabled: row.enabled,
            model,
            frequency: row.frequency.clone(),
            local_time: row.local_time.clone(),
            weekday: row.weekday,
            target_scope: row.target_scope.clone(),
            mode: row.mode.clone(),
        },
        revision: row.revision,
        next_run_at: row.next_run_at.clone(),
    }
}

fn persist_settings(
    tx: &rusqlite::Transaction,
    settings: &MemoryOrganizerSettingsDto,
) -> Result<()> {
    let (model_id, model_provider_id, model_label) = match &settings.draft.model {
        Some(model) => (
            Some(&model.id),
            Some(&model.provider_id),
            Some(&model.label),
        ),
        None => (None, None, None),
    };
    let enabled: i64 = if settings.draft.enabled { 1 } else { 0 };
    tx.execute(
        "UPDATE memory_organizer_settings
         SET revision = ?1, enabled = ?2, model_id = ?3, model_provider_id = ?4,
             model_label = ?5, frequency = ?6, local_time = ?7, weekday = ?8,
             target_scope = ?9, mode = ?10, next_run_at = ?11
         WHERE singleton_id = 1",
        params![
            settings.revision,
            enabled,
            model_id,
            model_provider_id,
            model_label,
            settings.draft.frequency,
            settings.draft.local_time,
            settings.draft.weekday,
            settings.draft.target_scope,
            settings.draft.mode,
            settings.next_run_at,
        ],
    )
    .context("persist organizer settings singleton")?;
    Ok(())
}

// ===========================================================================
// Quota projection
// ===========================================================================

struct QuotaAggregate {
    scope: String,
    workspace_path: Option<String>,
    used: i64,
    unreviewed_count: i64,
    oldest_unreviewed_at: Option<String>,
}

fn build_quota_rows(
    conn: &rusqlite::Connection,
    input: &MemoryQuotaReadInputDto,
    now: DateTime<Utc>,
) -> Result<Vec<MemoryQuotaRowDto>> {
    let mut statement = conn
        .prepare(
            "SELECT scope, workspace_path,
                    COUNT(*) AS used,
                    SUM(CASE WHEN review_status = 'unreviewed' THEN 1 ELSE 0 END) AS unreviewed,
                    MIN(CASE WHEN review_status = 'unreviewed' THEN updated_at END) AS oldest
             FROM memory_meta
             WHERE type <> 'daily'
               AND ((scope = 'global' AND workspace_path IS NULL)
                    OR (scope = 'project' AND workspace_path IS NOT NULL))
             GROUP BY scope, workspace_path",
        )
        .context("prepare organizer quota aggregation")?;
    let aggregates = statement
        .query_map([], |row| {
            let scope: String = row.get(0)?;
            let workspace_path: Option<String> = row.get(1)?;
            Ok(QuotaAggregate {
                scope,
                workspace_path,
                used: row.get(2)?,
                unreviewed_count: row.get(3)?,
                oldest_unreviewed_at: row.get(4)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()
        .context("query organizer quota aggregation")?;
    drop(statement);

    // The global scope row is always present (used 0 when the catalog is empty),
    // matching MockMemoryStore which seeds keys with the global scope unconditionally.
    let mut keys: Vec<MemoryQuotaScopeKeyDto> = vec![MemoryQuotaScopeKeyDto {
        scope: "global".to_owned(),
        workspace_path: None,
    }];
    for aggregate in &aggregates {
        if aggregate.scope == "project" {
            keys.push(MemoryQuotaScopeKeyDto {
                scope: "project".to_owned(),
                workspace_path: aggregate.workspace_path.clone(),
            });
        }
    }
    if let Some(workspace_path) = &input.workspace_path {
        let requested = MemoryQuotaScopeKeyDto {
            scope: "project".to_owned(),
            workspace_path: Some(workspace_path.clone()),
        };
        if !keys.iter().any(|key| {
            key.scope == requested.scope && key.workspace_path == requested.workspace_path
        }) {
            keys.push(requested);
        }
    }
    keys.sort_by_key(quota_key);

    let rows = keys
        .into_iter()
        .map(|key| {
            let aggregate = aggregates.iter().find(|aggregate| {
                aggregate.scope == key.scope && aggregate.workspace_path == key.workspace_path
            });
            let used = aggregate.map(|a| a.used).unwrap_or(0);
            let unreviewed_count = aggregate.map(|a| a.unreviewed_count).unwrap_or(0);
            let oldest = aggregate.and_then(|a| a.oldest_unreviewed_at.as_deref());
            let headroom = SCOPE_LIMIT - used;
            let oldest_unreviewed_age_days = oldest.and_then(|timestamp| {
                DateTime::parse_from_rfc3339(timestamp).ok().map(|parsed| {
                    let delta = now.signed_duration_since(parsed.with_timezone(&Utc));
                    delta.num_days().max(0)
                })
            });
            MemoryQuotaRowDto {
                key,
                used,
                limit: SCOPE_LIMIT,
                headroom,
                unreviewed_count,
                archived_count: 0,
                oldest_unreviewed_age_days,
                level: quota_level(headroom).to_owned(),
            }
        })
        .collect();
    Ok(rows)
}

fn quota_key(key: &MemoryQuotaScopeKeyDto) -> String {
    format!(
        "{}:{}",
        key.scope,
        key.workspace_path.as_deref().unwrap_or("")
    )
}

fn tightest_scope(rows: &[MemoryQuotaRowDto]) -> Option<MemoryQuotaScopeKeyDto> {
    rows.iter()
        .min_by(|a, b| {
            a.headroom
                .cmp(&b.headroom)
                .then_with(|| quota_key(&a.key).cmp(&quota_key(&b.key)))
        })
        .map(|row| MemoryQuotaScopeKeyDto {
            scope: row.key.scope.clone(),
            workspace_path: row.key.workspace_path.clone(),
        })
}

fn aggregate_level(rows: &[MemoryQuotaRowDto]) -> String {
    rows.iter()
        .map(|row| quota_level_index(&row.level))
        .max()
        .map(|index| QUOTA_LEVELS[index].to_owned())
        .unwrap_or_else(|| "normal".to_owned())
}

fn read_catalog_revision(conn: &rusqlite::Connection) -> Result<i64> {
    conn.query_row(
        "SELECT catalog_revision FROM memory_catalog_state WHERE key = 'singleton'",
        [],
        |row| row.get(0),
    )
    .context("read memory catalog revision")
}

fn read_history_revision(conn: &rusqlite::Connection) -> Result<i64> {
    conn.query_row(
        "SELECT history_revision FROM memory_organizer_history_state WHERE key = 'singleton'",
        [],
        |row| row.get(0),
    )
    .context("read organizer history revision")
}

// ===========================================================================
// Pure ports of TS domain functions (src/domain/memoryOrganizer.ts)
// ===========================================================================

fn now_iso() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

fn quota_level(headroom: i64) -> &'static str {
    if headroom <= 5 {
        "exhausted"
    } else if headroom <= 20 {
        "critical"
    } else if headroom <= 50 {
        "degraded"
    } else if headroom <= 100 {
        "notice"
    } else {
        "normal"
    }
}

fn quota_level_index(level: &str) -> usize {
    QUOTA_LEVELS
        .iter()
        .copied()
        .position(|value| value == level)
        .unwrap_or(0)
}

/// Port of `calculateMemoryOrganizerNextRun` (`src/domain/memoryOrganizer.ts:455`).
/// Produces byte-identical ISO strings (`...Z`, millis) for shared inputs.
fn calculate_next_run(
    draft: &MemoryOrganizerSettingsDraftDto,
    now: DateTime<Utc>,
) -> Option<String> {
    if !draft.enabled || draft.frequency == "none" {
        return None;
    }
    let (hour, minute) = parse_local_time(&draft.local_time)?;
    // candidate = today (UTC date) at hour:minute:00.000 UTC.
    let candidate = now
        .date_naive()
        .and_hms_opt(hour, minute, 0)
        .map(|naive| naive.and_utc())?;
    match draft.frequency.as_str() {
        "daily" => {
            let mut candidate = candidate;
            if candidate <= now {
                candidate += Duration::days(1);
            }
            Some(candidate.to_rfc3339_opts(SecondsFormat::Millis, true))
        }
        "weekly" => {
            let weekday = draft.weekday.unwrap_or(0); // 0 = Sunday, matching TS getUTCDay.
            let candidate_dow = candidate.weekday().num_days_from_sunday() as i64;
            let mut days = (weekday - candidate_dow + 7) % 7;
            if days == 0 && candidate <= now {
                days = 7;
            }
            let candidate = candidate + Duration::days(days);
            Some(candidate.to_rfc3339_opts(SecondsFormat::Millis, true))
        }
        _ => None,
    }
}

fn parse_local_time(local_time: &str) -> Option<(u32, u32)> {
    let (hour, minute) = local_time.split_once(':')?;
    let hour: u32 = hour.parse().ok()?;
    let minute: u32 = minute.parse().ok()?;
    Some((hour, minute))
}

// ===========================================================================
// Validators (Rust ports of src/domain/memoryOrganizer.ts validators)
// ===========================================================================

fn validation<T>(field: &'static str, detail: &str) -> Result<T> {
    Err(ServiceError::validation(field, detail.to_owned()).into())
}

fn is_canonical_id(value: &str) -> bool {
    is_canonical_text(value) && value.len() <= ID_MAX_LENGTH && is_match_id_grammar(value)
}

fn is_match_id_grammar(value: &str) -> bool {
    // Mirrors /^[a-z0-9]+(?:[._:-][a-z0-9]+)*$/: one or more lowercase-alphanumeric
    // segments separated by '.', '_', ':', or '-'.
    fn is_segment(segment: &str) -> bool {
        !segment.is_empty()
            && segment
                .chars()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
    }
    value.split(['.', '_', ':', '-']).all(is_segment)
}

fn is_canonical_text(value: &str) -> bool {
    !value.is_empty() && value == value.trim()
}

fn is_bounded_text(value: &str) -> bool {
    is_canonical_text(value) && value.chars().count() <= TEXT_MAX_LENGTH
}

fn is_valid_timestamp(value: &str) -> bool {
    is_canonical_text(value) && DateTime::parse_from_rfc3339(value).is_ok()
}

fn includes(values: &[&str], value: &str) -> bool {
    values.contains(&value)
}

fn validate_model_ref(value: &MemoryOrganizerModelRefDto) -> Result<()> {
    if !is_canonical_id(&value.id)
        || !is_canonical_id(&value.provider_id)
        || !is_bounded_text(&value.label)
    {
        return validation("model", "Memory Organizer Model reference is invalid");
    }
    Ok(())
}

fn validate_model_catalog(models: &[MemoryOrganizerModelRefDto]) -> Result<()> {
    if models.len() > 100 {
        return validation(
            "modelCatalog",
            "Memory Organizer Model catalog must be a bounded array",
        );
    }
    let mut ids = HashSet::new();
    for model in models {
        validate_model_ref(model)?;
        if !ids.insert(model.id.as_str()) {
            return validation("modelCatalog", "Memory Organizer Model IDs must be unique");
        }
    }
    Ok(())
}

fn validate_settings_draft(value: &MemoryOrganizerSettingsDraftDto) -> Result<()> {
    if !includes(&FREQUENCIES, &value.frequency) {
        return validation("frequency", "Memory Organizer frequency is invalid");
    }
    if !is_valid_local_time(&value.local_time) {
        return validation("localTime", "Memory Organizer local time is invalid");
    }
    if value.frequency == "weekly" {
        match value.weekday {
            Some(weekday) if (0..=6).contains(&weekday) => {}
            _ => return validation("weekday", "Memory Organizer weekly day is invalid"),
        }
    } else if value.weekday.is_some() {
        return validation(
            "weekday",
            "Memory Organizer weekday is only valid for weekly frequency",
        );
    }
    if !includes(&TARGET_SCOPES, &value.target_scope) {
        return validation("targetScope", "Memory Organizer target scope is invalid");
    }
    if !includes(&MODES, &value.mode) {
        return validation("mode", "Memory Organizer mode is invalid");
    }
    if let Some(model) = &value.model {
        validate_model_ref(model)?;
    }
    Ok(())
}

fn validate_settings(value: &MemoryOrganizerSettingsDto) -> Result<()> {
    validate_settings_draft(&value.draft)?;
    if value.revision < 1 {
        return validation(
            "revision",
            "Memory Organizer settings revision must be positive",
        );
    }
    let scheduled = value.draft.enabled && value.draft.frequency != "none";
    if scheduled {
        match &value.next_run_at {
            Some(timestamp) if is_valid_timestamp(timestamp) => {}
            _ => {
                return validation(
                    "nextRunAt",
                    "Memory Organizer next run timestamp is invalid",
                )
            }
        }
    } else if value.next_run_at.is_some() {
        return validation(
            "nextRunAt",
            "Memory Organizer next run timestamp must be empty",
        );
    }
    Ok(())
}

fn validate_settings_update_input(value: &MemoryOrganizerSettingsUpdateInputDto) -> Result<()> {
    if value.expected_revision < 1 {
        return validation(
            "expectedRevision",
            "Memory Organizer expected settings revision must be positive",
        );
    }
    validate_settings_draft(&value.draft)
}

fn validate_quota_read_input(value: &MemoryQuotaReadInputDto) -> Result<()> {
    match &value.workspace_path {
        None => Ok(()),
        Some(workspace_path) if is_canonical_text(workspace_path) => Ok(()),
        _ => validation("workspacePath", "Memory quota workspace is invalid"),
    }
}

fn validate_quota_scope_key(value: &MemoryQuotaScopeKeyDto) -> Result<()> {
    if value.scope != "global" && value.scope != "project" {
        return validation("scope", "Memory quota scope is invalid");
    }
    if value.scope == "global" && value.workspace_path.is_some() {
        return validation("scope", "Global Memory quota cannot have a workspace");
    }
    if value.scope == "project" {
        match &value.workspace_path {
            Some(workspace_path) if is_canonical_text(workspace_path) => {}
            _ => return validation("workspacePath", "Project Memory quota requires a workspace"),
        }
    }
    Ok(())
}

fn validate_quota_row(value: &MemoryQuotaRowDto) -> Result<()> {
    validate_quota_scope_key(&value.key)?;
    for field in [
        value.used,
        value.limit,
        value.headroom,
        value.unreviewed_count,
        value.archived_count,
    ] {
        if field < 0 {
            return validation("row", "Memory quota row counts are invalid");
        }
    }
    if let Some(age) = value.oldest_unreviewed_age_days {
        if age < 0 {
            return validation(
                "oldestUnreviewedAgeDays",
                "Memory quota oldest unreviewed age is invalid",
            );
        }
    }
    if !includes(&QUOTA_LEVELS, &value.level) {
        return validation("level", "Memory quota row level is invalid");
    }
    if value.limit != SCOPE_LIMIT || value.headroom != value.limit - value.used {
        return validation(
            "headroom",
            "Memory quota row limit or headroom is inconsistent",
        );
    }
    if value.level != quota_level(value.headroom) {
        return validation("level", "Memory quota row level is inconsistent");
    }
    Ok(())
}

fn validate_quota_rows(rows: &[MemoryQuotaRowDto]) -> Result<()> {
    if rows.len() > (SCOPE_LIMIT as usize) + 1 {
        return validation("rows", "Memory quota rows must be a bounded array");
    }
    let mut keys = HashSet::new();
    for row in rows {
        validate_quota_row(row)?;
        if !keys.insert(quota_key(&row.key)) {
            return validation("rows", "Memory quota scopes must be unique");
        }
    }
    Ok(())
}

fn validate_quota_summary(value: &MemoryQuotaSummaryDto) -> Result<()> {
    if value.catalog_revision < 1 {
        return validation(
            "catalogRevision",
            "Memory quota catalog revision must be positive",
        );
    }
    if !is_valid_timestamp(&value.generated_at) {
        return validation("generatedAt", "Memory quota timestamp is invalid");
    }
    validate_quota_rows(&value.rows)?;
    if !includes(&QUOTA_LEVELS, &value.level) {
        return validation("level", "Memory quota level is invalid");
    }
    match &value.tightest_scope {
        None => {
            if !value.rows.is_empty() {
                return validation("tightestScope", "Memory quota tightest scope is required");
            }
        }
        Some(tightest) => {
            validate_quota_scope_key(tightest)?;
            if !value.rows.iter().any(|row| {
                row.key.scope == tightest.scope && row.key.workspace_path == tightest.workspace_path
            }) {
                return validation(
                    "tightestScope",
                    "Memory quota tightest scope must identify a row",
                );
            }
        }
    }
    let expected = aggregate_level(&value.rows);
    if value.level != expected {
        return validation("level", "Memory quota aggregate level is inconsistent");
    }
    Ok(())
}

fn validate_history_input(value: &MemoryOrganizerHistoryInputDto) -> Result<()> {
    if !includes(&HISTORY_FILTERS, &value.status_filter) {
        return validation("statusFilter", "Memory Organizer history filter is invalid");
    }
    Ok(())
}

fn validate_run_read_input(value: &MemoryOrganizerRunReadInputDto) -> Result<()> {
    if !is_canonical_id(&value.run_id) {
        return validation("runId", "Memory Organizer run read input is invalid");
    }
    Ok(())
}

fn is_valid_local_time(value: &str) -> bool {
    let Some((hour, minute)) = value.split_once(':') else {
        return false;
    };
    hour.len() == 2
        && minute.len() == 2
        && hour.chars().all(|c| c.is_ascii_digit())
        && minute.chars().all(|c| c.is_ascii_digit())
        && hour.parse::<u32>().is_ok_and(|h| h <= 23)
        && minute.parse::<u32>().is_ok_and(|m| m <= 59)
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use anyhow::{Error, Result};
    use chrono::{DateTime, Datelike, Utc};
    use rusqlite::params;
    use tempfile::TempDir;

    use super::{
        calculate_next_run, quota_level, MemoryOrganizerHistoryInputDto,
        MemoryOrganizerRunReadInputDto, MemoryOrganizerSettingsDraftDto,
        MemoryOrganizerSettingsUpdateInputDto, MemoryOrganizerStore, MemoryQuotaReadInputDto,
        ServiceError,
    };
    use crate::db::AppDatabase;

    struct Fixture {
        _root: TempDir,
        db: AppDatabase,
        store: MemoryOrganizerStore,
    }

    impl Fixture {
        fn new() -> Result<Self> {
            let root = tempfile::tempdir()?;
            let data_dir = root.path().join("data");
            let db = AppDatabase::open_at(data_dir)?;
            Ok(Self {
                _root: root,
                db,
                store: MemoryOrganizerStore::new(),
            })
        }
    }

    fn draft(over: MemoryOrganizerSettingsDraftDto) -> MemoryOrganizerSettingsDraftDto {
        over
    }

    fn default_draft() -> MemoryOrganizerSettingsDraftDto {
        MemoryOrganizerSettingsDraftDto {
            enabled: false,
            model: None,
            frequency: "none".to_owned(),
            local_time: "09:30".to_owned(),
            weekday: None,
            target_scope: "all".to_owned(),
            mode: "standard".to_owned(),
        }
    }

    fn model_ref() -> super::MemoryOrganizerModelRefDto {
        super::MemoryOrganizerModelRefDto {
            id: "claude-sonnet".to_owned(),
            provider_id: "anthropic".to_owned(),
            label: "Claude Sonnet".to_owned(),
        }
    }

    fn assert_validation(error: &Error, expected_field: &str) {
        assert!(
            matches!(
                error.downcast_ref::<ServiceError>(),
                Some(ServiceError::Validation { field, .. }) if *field == expected_field
            ),
            "expected Validation on `{expected_field}`, got {error}"
        );
    }

    fn fixed_now(iso: &str) -> DateTime<Utc> {
        DateTime::parse_from_rfc3339(iso)
            .expect("valid fixed now")
            .with_timezone(&Utc)
    }

    // ---- listModels ----

    #[test]
    fn list_models_projects_enabled_models_with_unique_ids() -> Result<()> {
        let fixture = Fixture::new()?;
        let models = fixture.store.list_models(&fixture.db)?;
        assert!(!models.is_empty());
        assert!(models.len() <= 100);
        let mut ids = std::collections::HashSet::new();
        for model in &models {
            assert!(!model.id.is_empty());
            assert!(!model.provider_id.is_empty());
            assert!(!model.label.is_empty());
            assert!(ids.insert(model.id.as_str()), "duplicate model id");
        }
        assert!(models
            .iter()
            .any(|m| m.id == "claude-sonnet" && m.provider_id == "anthropic"));
        Ok(())
    }

    // ---- readSettings ----

    #[test]
    fn read_settings_returns_opt_in_factory_default_on_first_read() -> Result<()> {
        let fixture = Fixture::new()?;
        let settings = fixture.store.read_settings(&fixture.db)?;
        assert_eq!(settings.revision, 1);
        assert!(!settings.draft.enabled);
        assert!(settings.draft.model.is_none());
        assert_eq!(settings.draft.frequency, "none");
        assert_eq!(settings.draft.local_time, "09:30");
        assert!(settings.draft.weekday.is_none());
        assert_eq!(settings.draft.target_scope, "all");
        assert_eq!(settings.draft.mode, "standard");
        assert!(settings.next_run_at.is_none());
        Ok(())
    }

    // ---- updateSettings ----

    #[test]
    fn update_settings_bumps_revision_and_schedules_daily_run() -> Result<()> {
        let fixture = Fixture::new()?;
        let current = fixture.store.read_settings(&fixture.db)?;
        let updated = fixture.store.update_settings(
            &fixture.db,
            MemoryOrganizerSettingsUpdateInputDto {
                expected_revision: current.revision,
                draft: draft(default_draft_with_model_enabled_daily()),
            },
        )?;
        assert_eq!(updated.revision, current.revision + 1);
        assert!(updated.draft.enabled);
        assert!(updated.next_run_at.is_some());
        // persisted
        let reread = fixture.store.read_settings(&fixture.db)?;
        assert_eq!(reread.revision, 2);
        assert!(reread.draft.enabled);
        assert!(reread.next_run_at.is_some());
        Ok(())
    }

    fn default_draft_with_model_enabled_daily() -> MemoryOrganizerSettingsDraftDto {
        MemoryOrganizerSettingsDraftDto {
            enabled: true,
            model: Some(model_ref()),
            frequency: "daily".to_owned(),
            local_time: "09:30".to_owned(),
            weekday: None,
            target_scope: "all".to_owned(),
            mode: "standard".to_owned(),
        }
    }

    #[test]
    fn update_settings_accepts_null_model_even_when_enabled() -> Result<()> {
        // Domain + Mock decouple model-nullability from enabled; the model-required
        // gate belongs to runNow (Task 3.2.2).
        let fixture = Fixture::new()?;
        let current = fixture.store.read_settings(&fixture.db)?;
        let updated = fixture.store.update_settings(
            &fixture.db,
            MemoryOrganizerSettingsUpdateInputDto {
                expected_revision: current.revision,
                draft: draft(MemoryOrganizerSettingsDraftDto {
                    enabled: true,
                    model: None,
                    frequency: "daily".to_owned(),
                    local_time: "09:30".to_owned(),
                    weekday: None,
                    target_scope: "all".to_owned(),
                    mode: "standard".to_owned(),
                }),
            },
        )?;
        assert_eq!(updated.revision, 2);
        assert!(updated.draft.enabled);
        assert!(updated.draft.model.is_none());
        assert!(updated.next_run_at.is_some());
        Ok(())
    }

    #[test]
    fn update_settings_rejects_stale_revision() -> Result<()> {
        let fixture = Fixture::new()?;
        let error = fixture
            .store
            .update_settings(
                &fixture.db,
                MemoryOrganizerSettingsUpdateInputDto {
                    expected_revision: 999,
                    draft: draft(default_draft()),
                },
            )
            .unwrap_err();
        assert_validation(&error, "expectedRevision");
        // unchanged
        assert_eq!(fixture.store.read_settings(&fixture.db)?.revision, 1);
        Ok(())
    }

    #[test]
    fn update_settings_rejects_unavailable_model() -> Result<()> {
        let fixture = Fixture::new()?;
        let current = fixture.store.read_settings(&fixture.db)?;
        let error = fixture
            .store
            .update_settings(
                &fixture.db,
                MemoryOrganizerSettingsUpdateInputDto {
                    expected_revision: current.revision,
                    draft: draft(MemoryOrganizerSettingsDraftDto {
                        enabled: true,
                        model: Some(super::MemoryOrganizerModelRefDto {
                            id: "no-such-model".to_owned(),
                            provider_id: "no-such-provider".to_owned(),
                            label: "Ghost".to_owned(),
                        }),
                        frequency: "daily".to_owned(),
                        local_time: "09:30".to_owned(),
                        weekday: None,
                        target_scope: "all".to_owned(),
                        mode: "standard".to_owned(),
                    }),
                },
            )
            .unwrap_err();
        assert_validation(&error, "model");
        Ok(())
    }

    #[test]
    fn update_settings_rejects_invalid_draft() -> Result<()> {
        let fixture = Fixture::new()?;
        let current = fixture.store.read_settings(&fixture.db)?;
        let error = fixture
            .store
            .update_settings(
                &fixture.db,
                MemoryOrganizerSettingsUpdateInputDto {
                    expected_revision: current.revision,
                    draft: draft(MemoryOrganizerSettingsDraftDto {
                        enabled: true,
                        model: None,
                        frequency: "bogus".to_owned(),
                        local_time: "09:30".to_owned(),
                        weekday: None,
                        target_scope: "all".to_owned(),
                        mode: "standard".to_owned(),
                    }),
                },
            )
            .unwrap_err();
        assert_validation(&error, "frequency");
        Ok(())
    }

    // ---- readQuota ----

    fn insert_memory(
        db: &AppDatabase,
        slug: &str,
        type_: &str,
        scope: &str,
        workspace_path: Option<&str>,
        review_status: &str,
        updated_at: &str,
    ) -> Result<()> {
        db.with_memory_index_mut(|conn| {
            Ok(conn.execute(
                "INSERT INTO memory_meta (
                    slug, type, scope, description, confidence, body_path,
                    source_quote, reasoning, supersedes, conflicts_with, aliases,
                    created_at, updated_at, id, revision, workspace_path,
                    review_status, confidence_auto_downgraded
                 ) VALUES (?1, ?2, ?3, NULL, 'high', ?4, NULL, NULL, NULL, NULL, NULL,
                           ?5, ?6, ?1, 1, ?7, ?8, 0)",
                params![
                    slug,
                    type_,
                    scope,
                    format!("{slug}.md"),
                    updated_at,
                    updated_at,
                    workspace_path,
                    review_status
                ],
            )?)
        })?;
        Ok(())
    }

    #[test]
    fn read_quota_aggregates_per_scope_excludes_daily_and_reports_requested_empty_workspace(
    ) -> Result<()> {
        let fixture = Fixture::new()?;
        let past = "2026-01-01T00:00:00.000Z";
        // 2 global ordinary (1 unreviewed), 1 daily global (excluded), 2 project /proj-a (1 unreviewed)
        insert_memory(
            &fixture.db,
            "g1",
            "ordinary",
            "global",
            None,
            "reviewed",
            past,
        )?;
        insert_memory(
            &fixture.db,
            "g2",
            "ordinary",
            "global",
            None,
            "unreviewed",
            past,
        )?;
        insert_memory(
            &fixture.db,
            "g3",
            "daily",
            "global",
            None,
            "unreviewed",
            past,
        )?;
        insert_memory(
            &fixture.db,
            "p1",
            "ordinary",
            "project",
            Some("/proj-a"),
            "reviewed",
            past,
        )?;
        insert_memory(
            &fixture.db,
            "p2",
            "ordinary",
            "project",
            Some("/proj-a"),
            "unreviewed",
            past,
        )?;

        let quota = fixture.store.read_quota(
            &fixture.db,
            MemoryQuotaReadInputDto {
                workspace_path: Some("/proj-b".to_owned()),
            },
        )?;
        assert_eq!(quota.catalog_revision, 1);
        let global = quota
            .rows
            .iter()
            .find(|r| r.key.scope == "global")
            .expect("global row");
        assert_eq!(global.used, 2);
        assert_eq!(global.unreviewed_count, 1);
        assert_eq!(global.archived_count, 0);
        assert_eq!(global.limit, 500);
        assert_eq!(global.headroom, 498);
        assert_eq!(global.level, "normal");
        let proj_a = quota
            .rows
            .iter()
            .find(|r| {
                r.key.scope == "project" && r.key.workspace_path.as_deref() == Some("/proj-a")
            })
            .expect("proj-a row");
        assert_eq!(proj_a.used, 2);
        assert_eq!(proj_a.unreviewed_count, 1);
        let proj_b = quota
            .rows
            .iter()
            .find(|r| {
                r.key.scope == "project" && r.key.workspace_path.as_deref() == Some("/proj-b")
            })
            .expect("requested empty proj-b row");
        assert_eq!(proj_b.used, 0);
        assert_eq!(proj_b.headroom, 500);
        assert_eq!(proj_b.level, "normal");
        // tightest = proj-a and proj-b both have headroom 498 vs global 498... all 498/500/498.
        // global headroom 498, proj-a 498, proj-b 500. tightest = min headroom = 498, tie global vs proj-a.
        assert_eq!(quota.level, "normal");
        Ok(())
    }

    #[test]
    fn read_quota_empty_catalog_returns_global_row() -> Result<()> {
        let fixture = Fixture::new()?;
        let quota = fixture.store.read_quota(
            &fixture.db,
            MemoryQuotaReadInputDto {
                workspace_path: None,
            },
        )?;
        assert_eq!(quota.rows.len(), 1);
        assert_eq!(quota.rows[0].key.scope, "global");
        assert_eq!(quota.rows[0].used, 0);
        assert_eq!(quota.rows[0].headroom, 500);
        assert!(quota.tightest_scope.is_some());
        Ok(())
    }

    // ---- listHistory / readRun (empty until Task 3.2.2) ----

    #[test]
    fn list_history_returns_empty_snapshot_until_runs_exist() -> Result<()> {
        let fixture = Fixture::new()?;
        let snapshot = fixture.store.list_history(
            &fixture.db,
            MemoryOrganizerHistoryInputDto {
                status_filter: "all".to_owned(),
            },
        )?;
        assert_eq!(snapshot.revision, 1);
        assert_eq!(snapshot.status_filter, "all");
        assert!(snapshot.runs.is_empty());

        let filtered = fixture.store.list_history(
            &fixture.db,
            MemoryOrganizerHistoryInputDto {
                status_filter: "completed".to_owned(),
            },
        )?;
        assert_eq!(filtered.status_filter, "completed");
        assert!(filtered.runs.is_empty());
        Ok(())
    }

    #[test]
    fn read_run_returns_not_found_when_no_run_exists() -> Result<()> {
        let fixture = Fixture::new()?;
        let error = fixture
            .store
            .read_run(
                &fixture.db,
                MemoryOrganizerRunReadInputDto {
                    run_id: "run-1".to_owned(),
                },
            )
            .unwrap_err();
        assert!(matches!(
            error.downcast_ref::<ServiceError>(),
            Some(ServiceError::NotFound { .. })
        ));
        Ok(())
    }

    // ---- nextRunAt parity (Rust port vs TS golden vectors) ----

    #[test]
    fn calculate_next_run_matches_ts_golden_vectors() {
        let daily = |enabled: bool| MemoryOrganizerSettingsDraftDto {
            enabled,
            model: Some(model_ref()),
            frequency: "daily".to_owned(),
            local_time: "09:30".to_owned(),
            weekday: None,
            target_scope: "all".to_owned(),
            mode: "standard".to_owned(),
        };
        let weekly = |weekday: Option<i64>| MemoryOrganizerSettingsDraftDto {
            enabled: true,
            model: Some(model_ref()),
            frequency: "weekly".to_owned(),
            local_time: "09:30".to_owned(),
            weekday,
            target_scope: "all".to_owned(),
            mode: "standard".to_owned(),
        };
        // V1: disabled -> null
        assert_eq!(
            calculate_next_run(&daily(false), fixed_now("2026-07-29T10:00:00.000Z")),
            None
        );
        // V2: enabled + none -> null
        assert_eq!(
            calculate_next_run(
                &MemoryOrganizerSettingsDraftDto {
                    enabled: true,
                    model: Some(model_ref()),
                    frequency: "none".to_owned(),
                    local_time: "09:30".to_owned(),
                    weekday: None,
                    target_scope: "all".to_owned(),
                    mode: "standard".to_owned(),
                },
                fixed_now("2026-07-29T10:00:00.000Z"),
            ),
            None,
        );
        // V3: daily, 09:30, now 10:00 -> next day
        assert_eq!(
            calculate_next_run(&daily(true), fixed_now("2026-07-29T10:00:00.000Z")),
            Some("2026-07-30T09:30:00.000Z".to_owned()),
        );
        // V4: daily, 09:30, now 08:00 -> today
        assert_eq!(
            calculate_next_run(&daily(true), fixed_now("2026-07-29T08:00:00.000Z")),
            Some("2026-07-29T09:30:00.000Z".to_owned()),
        );
        // V5: weekly Monday, now Wed 10:00 -> next Monday Aug 3
        assert_eq!(
            calculate_next_run(&weekly(Some(1)), fixed_now("2026-07-29T10:00:00.000Z")),
            Some("2026-08-03T09:30:00.000Z".to_owned()),
        );
        // V6: weekly Monday, now Mon 08:00 -> today (future)
        assert_eq!(
            calculate_next_run(&weekly(Some(1)), fixed_now("2026-07-27T08:00:00.000Z")),
            Some("2026-07-27T09:30:00.000Z".to_owned()),
        );
        // V7: weekly Wednesday, now Wed 10:00 -> next week (candidate 09:30 already past)
        assert_eq!(
            calculate_next_run(&weekly(Some(3)), fixed_now("2026-07-29T10:00:00.000Z")),
            Some("2026-08-05T09:30:00.000Z".to_owned()),
        );
    }

    #[test]
    fn quota_level_matches_ts_thresholds() {
        assert_eq!(quota_level(5), "exhausted");
        assert_eq!(quota_level(6), "critical");
        assert_eq!(quota_level(20), "critical");
        assert_eq!(quota_level(21), "degraded");
        assert_eq!(quota_level(50), "degraded");
        assert_eq!(quota_level(51), "notice");
        assert_eq!(quota_level(100), "notice");
        assert_eq!(quota_level(101), "normal");
    }

    // Silence unused import warnings while keeping chrono available for fixed_now/weekday.
    #[test]
    fn _chrono_datelike_link() {
        let now = Utc::now();
        let _ = now.weekday();
    }

    #[allow(dead_code)]
    fn _type_link(_path: PathBuf) {}
}
