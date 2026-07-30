use std::collections::HashSet;

use anyhow::{Context, Result};
use chrono::{DateTime, Datelike, Duration, SecondsFormat, Utc};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::{
    db::AppDatabase,
    services::{
        error::ServiceError,
        memory::store::{
            MemoryDeleteInputDto, MemoryEditableDraftDto, MemoryStore, MemoryUpdateInputDto,
        },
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

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryOrganizerRunInputDto {
    pub expected_settings_revision: i64,
    pub workspace_path: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryOrganizerApplyInputDto {
    pub run_id: String,
    pub expected_run_revision: i64,
    pub expected_catalog_revision: i64,
    pub decision_ids: Vec<String>,
    pub acknowledged_decision_ids: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryOrganizerHistoryClearInputDto {
    pub expected_history_revision: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryOrganizerClearMemoryInputDto {
    pub expected_catalog_revision: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryOrganizerApplyResultDto {
    pub run: MemoryOrganizerRunDetailDto,
    pub catalog_revision: i64,
    pub applied_decision_ids: Vec<String>,
    pub updated_memory_ids: Vec<String>,
    pub deleted_memory_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryOrganizerHistoryClearResultDto {
    pub history_revision: i64,
    pub removed_run_ids: Vec<String>,
    pub retained_active_count: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryOrganizerClearMemoryResultDto {
    pub catalog_revision: i64,
    pub deleted_count: i64,
    pub invalidated_decision_count: i64,
}

// Typed nested run-detail structs used to build/parse document_json in 3.2.2.
// On the wire these are the `decisions`/`rejectionBuckets` arrays; the 3.2.1
// RunDetailDto carries them as serde_json::Value, so 3.2.2 serializes these
// typed structs to/from that Value.

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MemoryOrganizerEntryRefDto {
    pub id: String,
    pub slug: String,
    pub expected_revision: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryOrganizerDecisionDto {
    pub id: String,
    pub action: String,
    pub risk: String,
    pub reason: String,
    pub affected_slugs: Vec<String>,
    pub sources: Vec<MemoryOrganizerEntryRefDto>,
    pub target: Option<MemoryOrganizerEntryRefDto>,
    pub target_draft: Option<MemoryEditableDraftDto>,
    pub eligible: bool,
    pub default_selected: bool,
    pub requires_acknowledgement: bool,
    pub acknowledgement_text: Option<String>,
    pub apply_state: String,
}

#[allow(dead_code)] // Forward-compat: produced by Phase 5 AI rejection classification.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MemoryOrganizerRejectionBucketDto {
    pub code: String,
    pub label: String,
    pub count: i64,
    pub details: Vec<String>,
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

    pub fn run_now(
        &self,
        db: &AppDatabase,
        input: MemoryOrganizerRunInputDto,
    ) -> Result<MemoryOrganizerRunDetailDto> {
        validate_run_input(&input)?;
        // Read current settings + provider snapshot to validate model availability.
        let settings = db.with_config(|conn| {
            let row = load_settings_row(conn)?;
            Ok::<_, anyhow::Error>(row_to_settings(&row))
        })?;
        validate_settings(&settings)?;
        if input.expected_settings_revision != settings.revision {
            return Err(ServiceError::validation(
                "expectedSettingsRevision",
                "Memory Organizer settings revision is stale",
            )
            .into());
        }
        let model = settings.draft.model.as_ref().ok_or_else(|| {
            ServiceError::validation("model", "Memory Organizer requires an available Model")
        })?;
        let provider_snapshot = db.with_config(load_snapshot)?;
        let available = provider_snapshot.providers.iter().any(|p| {
            p.enabled
                && p.models.iter().any(|m| {
                    m.enabled
                        && m.id == model.id
                        && p.id == model.provider_id
                        && m.label == model.label
                })
        });
        if !available {
            return Err(
                ServiceError::validation("model", "Memory Organizer Model is unavailable").into(),
            );
        }

        // Concurrency: only one running run at a time.
        let running: i64 = db.with_config(|conn| {
            conn.query_row(
                "SELECT COUNT(*) FROM memory_organizer_run WHERE status = 'running'",
                [],
                |row| row.get(0),
            )
            .context("count running organizer runs")
        })?;
        if running > 0 {
            return Err(ServiceError::validation(
                "run",
                "Memory Organizer run already in progress",
            )
            .into());
        }

        // Read memory catalog for fixture decisions + quota headroom.
        let workspace = input
            .workspace_path
            .as_deref()
            .map(canonical_workspace)
            .unwrap_or_default();
        let catalog_revision = db.with_memory_index(read_catalog_revision)?;
        let quota = self.read_quota(
            db,
            MemoryQuotaReadInputDto {
                workspace_path: input.workspace_path.clone(),
            },
        )?;
        let quota_headroom_at_start = quota
            .rows
            .iter()
            .map(|r| r.headroom)
            .min()
            .unwrap_or(SCOPE_LIMIT);
        let memories = read_scope_memories(db, &workspace)?;
        let started_at = now_iso();

        // Generate fixture decisions (Phase 5 will wire real AI clustering).
        let decisions = generate_fixture_decisions(&memories);
        let total = decisions.len() as i64;
        let mut action_counts = empty_action_counts();
        for d in &decisions {
            *action_counts.entry(d.action.clone()).or_insert(0) += 1;
        }
        let delete_count = action_counts.get("delete").copied().unwrap_or(0);
        let merge_sources: i64 = decisions
            .iter()
            .filter(|d| d.action == "merge-into")
            .map(|d| d.sources.len() as i64)
            .sum();
        let final_count = memories.len() as i64 - delete_count - merge_sources;
        let compression_ratio = if memories.is_empty() {
            1.0
        } else {
            (final_count as f64) / (memories.len() as f64).max(1.0)
        };

        let run_id = generate_run_id();
        let summary = MemoryOrganizerRunSummaryDto {
            id: run_id.clone(),
            revision: 1,
            trigger: "manual".to_owned(),
            status: "completed".to_owned(),
            phase: "gate".to_owned(),
            target_scope: settings.draft.target_scope.clone(),
            workspace_path: input.workspace_path.clone(),
            mode: settings.draft.mode.clone(),
            model: model.clone(),
            started_at: started_at.clone(),
            completed_at: Some(started_at.clone()),
            catalog_revision,
            input_count: memories.len() as i64,
            final_count,
            cluster_count: merge_sources.max(0),
            compression_ratio,
            token_usage: MemoryOrganizerTokenUsageDto {
                input: 0,
                output: 0,
                total: 0,
            },
            quota_headroom_at_start,
            action_counts: counts_to_dto(&action_counts),
            review_note_count: 1,
            rejection_count: 0,
            applied_decision_count: 0,
            total_decision_count: total,
            failure_message: None,
        };
        let settings_value = serde_json::to_value(&settings)
            .context("serialize organizer settings for run document")?;
        let decisions_value = serde_json::to_value(&decisions)
            .context("serialize organizer decisions for run document")?;
        let review_notes = serde_json::to_value(vec![
            "Fixture run: no LLM invocation in Task 3.2.2; real clustering deferred to Phase 5."
                .to_owned(),
        ])
        .context("serialize organizer review notes")?;
        let detail = MemoryOrganizerRunDetailDto {
            summary,
            settings: settings_value,
            review_notes,
            rejection_buckets: serde_json::Value::Array(Vec::new()),
            decisions: decisions_value,
        };
        let document =
            serde_json::to_string(&detail).context("serialize organizer run document")?;
        db.with_config_mut(|conn| {
            let tx = conn
                .transaction()
                .context("start organizer run insert transaction")?;
            tx.execute(
                "INSERT INTO memory_organizer_run (id, status, started_at, document_json)
                 VALUES (?1, ?2, ?3, ?4)",
                params![&run_id, "completed", &started_at, &document],
            )
            .context("insert organizer run row")?;
            bump_history_revision(&tx)?;
            tx.commit().context("commit organizer run insert")?;
            Ok::<_, anyhow::Error>(())
        })?;
        Ok(detail)
    }

    pub fn apply(
        &self,
        db: &AppDatabase,
        input: MemoryOrganizerApplyInputDto,
    ) -> Result<MemoryOrganizerApplyResultDto> {
        validate_apply_input(&input)?;
        // Load run + validate state. The run revision lives inside document_json
        // (the table has no separate revision column in the 3.2.1 schema).
        let (run_id, document): (String, String) = db.with_config(|conn| {
            let row = conn
                .query_row(
                    "SELECT id, document_json FROM memory_organizer_run WHERE id = ?1",
                    params![&input.run_id],
                    |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
                )
                .optional()
                .context("query organizer run for apply")?
                .ok_or_else(|| {
                    ServiceError::not_found(
                        "memory_organizer_run",
                        "Memory Organizer run was not found",
                    )
                })?;
            Ok::<_, anyhow::Error>(row)
        })?;
        let mut detail = serde_json::from_str::<MemoryOrganizerRunDetailDto>(&document)
            .context("decode organizer run document for apply")?;
        let run_revision = detail.summary.revision;
        if detail.summary.status != "completed" || detail.summary.phase != "gate" {
            return Err(ServiceError::validation(
                "run",
                "Memory Organizer run is not in the gate phase",
            )
            .into());
        }
        if input.expected_run_revision != run_revision {
            return Err(ServiceError::validation(
                "expectedRunRevision",
                "Memory Organizer run revision is stale",
            )
            .into());
        }
        let mut decisions =
            serde_json::from_value::<Vec<MemoryOrganizerDecisionDto>>(detail.decisions.clone())
                .context("decode organizer decisions for apply")?;

        // Filter selected + acknowledged decisions.
        let selected: HashSet<&str> = input.decision_ids.iter().map(|s| s.as_str()).collect();
        let acked: HashSet<&str> = input
            .acknowledged_decision_ids
            .iter()
            .map(|s| s.as_str())
            .collect();
        for decision in &decisions {
            if !decision.eligible && selected.contains(decision.id.as_str()) {
                return Err(ServiceError::validation(
                    "decisionIds",
                    "Memory Organizer selected decision is not eligible",
                )
                .into());
            }
            if decision.requires_acknowledgement
                && selected.contains(decision.id.as_str())
                && !acked.contains(decision.id.as_str())
            {
                return Err(ServiceError::validation(
                    "acknowledgedDecisionIds",
                    "Memory Organizer acknowledgement is required for selected decision",
                )
                .into());
            }
        }

        let mut current_catalog = db.with_memory_index(read_catalog_revision)?;
        if input.expected_catalog_revision != current_catalog {
            return Err(ServiceError::validation(
                "expectedCatalogRevision",
                "Memory catalog revision is stale",
            )
            .into());
        }

        let workspace = detail
            .summary
            .workspace_path
            .as_deref()
            .map(canonical_workspace)
            .unwrap_or_default();
        let memory_store = MemoryStore::new(db.data_dir());
        let mut updated_memory_ids: Vec<String> = Vec::new();
        let mut deleted_memory_ids: Vec<String> = Vec::new();
        let mut applied_decision_ids: Vec<String> = Vec::new();

        for decision in &mut decisions {
            // Idempotent: skip already-applied.
            if decision.apply_state == "applied" {
                applied_decision_ids.push(decision.id.clone());
                continue;
            }
            if decision.apply_state == "invalidated" {
                continue;
            }
            let selected_decision = selected.contains(decision.id.as_str());
            if !selected_decision {
                continue;
            }
            let applied = match decision.action.as_str() {
                "keep" | "rewrite-hint" => true,
                "mark-review" => apply_mark_review(db, &decision.sources, &mut updated_memory_ids),
                "delete" => apply_delete(
                    &memory_store,
                    db,
                    &decision.sources,
                    &workspace,
                    &mut current_catalog,
                    &mut deleted_memory_ids,
                ),
                "merge-into" => apply_merge_into(
                    &memory_store,
                    db,
                    decision,
                    &workspace,
                    &mut current_catalog,
                    &mut updated_memory_ids,
                    &mut deleted_memory_ids,
                ),
                _ => false,
            };
            decision.apply_state = if applied {
                applied_decision_ids.push(decision.id.clone());
                "applied".to_owned()
            } else {
                "invalidated".to_owned()
            };
        }

        detail.summary.applied_decision_count = applied_decision_ids.len() as i64;
        detail.summary.revision = run_revision + 1;
        let all_terminal = decisions.iter().all(|d| {
            d.apply_state == "applied"
                || d.apply_state == "invalidated"
                || d.apply_state == "not-applicable"
        });
        if all_terminal {
            detail.summary.phase = "apply".to_owned();
        }
        detail.decisions =
            serde_json::to_value(&decisions).context("serialize updated organizer decisions")?;
        let new_document =
            serde_json::to_string(&detail).context("serialize updated organizer run document")?;

        db.with_config_mut(|conn| {
            let tx = conn
                .transaction()
                .context("start organizer apply update transaction")?;
            tx.execute(
                "UPDATE memory_organizer_run SET document_json = ?1 WHERE id = ?2",
                params![&new_document, &run_id],
            )
            .context("update organizer run after apply")?;
            bump_history_revision(&tx)?;
            tx.commit().context("commit organizer apply update")?;
            Ok::<_, anyhow::Error>(())
        })?;

        Ok(MemoryOrganizerApplyResultDto {
            run: detail,
            catalog_revision: current_catalog,
            applied_decision_ids,
            updated_memory_ids,
            deleted_memory_ids,
        })
    }

    pub fn clear_history(
        &self,
        db: &AppDatabase,
        input: MemoryOrganizerHistoryClearInputDto,
    ) -> Result<MemoryOrganizerHistoryClearResultDto> {
        validate_history_clear_input(&input)?;
        db.with_config_mut(|conn| {
            let tx = conn
                .transaction()
                .context("start organizer history clear transaction")?;
            let history_revision = read_history_revision(&tx)?;
            if input.expected_history_revision != history_revision {
                return Err(ServiceError::validation(
                    "expectedHistoryRevision",
                    "Memory Organizer history revision is stale",
                )
                .into());
            }
            let removed_run_ids: Vec<String> = {
                let mut stmt = tx
                    .prepare(
                        "SELECT id FROM memory_organizer_run
                         WHERE status IN ('completed', 'failed') ORDER BY started_at DESC",
                    )
                    .context("prepare history clear query")?;
                let ids = stmt
                    .query_map([], |row| row.get::<_, String>(0))
                    .context("query removable runs")?
                    .collect::<rusqlite::Result<Vec<_>>>()
                    .context("collect removable runs")?;
                ids
            };
            let retained_active_count: i64 = tx
                .query_row(
                    "SELECT COUNT(*) FROM memory_organizer_run WHERE status = 'running'",
                    [],
                    |row| row.get(0),
                )
                .context("count retained active runs")?;
            tx.execute(
                "DELETE FROM memory_organizer_run WHERE status IN ('completed', 'failed')",
                [],
            )
            .context("delete completed/failed organizer runs")?;
            bump_history_revision(&tx)?;
            tx.commit().context("commit organizer history clear")?;
            Ok(MemoryOrganizerHistoryClearResultDto {
                history_revision: history_revision + 1,
                removed_run_ids,
                retained_active_count,
            })
        })
    }

    pub fn clear_memory(
        &self,
        db: &AppDatabase,
        input: MemoryOrganizerClearMemoryInputDto,
    ) -> Result<MemoryOrganizerClearMemoryResultDto> {
        validate_clear_memory_input(&input)?;
        // Phase 1: memory-index — delete non-daily memories + bump catalog revision.
        let deleted_count = db.with_memory_index_mut(|conn| {
            let current_catalog = read_catalog_revision(conn)?;
            if input.expected_catalog_revision != current_catalog {
                return Err(ServiceError::validation(
                    "expectedCatalogRevision",
                    "Memory catalog revision is stale",
                )
                .into());
            }
            let deleted = conn
                .execute("DELETE FROM memory_meta WHERE type <> 'daily'", [])
                .context("delete non-daily memories during clear")?;
            bump_catalog_revision(conn)?;
            Ok::<_, anyhow::Error>(deleted as i64)
        })?;

        // Phase 2: config — invalidate pending decisions in completed/gate runs.
        let invalidated_decision_count = db.with_config_mut(|conn| {
            let tx = conn
                .transaction()
                .context("start organizer clear-memory config transaction")?;
            let rows: Vec<(String, String)> = {
                let mut stmt = tx
                    .prepare(
                        "SELECT id, document_json FROM memory_organizer_run
                         WHERE status = 'completed'",
                    )
                    .context("prepare clear-memory run query")?;
                let collected = stmt
                    .query_map([], |row| {
                        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
                    })
                    .context("query completed runs for invalidation")?
                    .collect::<rusqlite::Result<Vec<_>>>()
                    .context("collect completed runs for invalidation")?;
                collected
            };
            let mut total_invalidated: i64 = 0;
            for (run_id, document) in rows {
                let Ok(mut detail) = serde_json::from_str::<MemoryOrganizerRunDetailDto>(&document)
                else {
                    continue;
                };
                let Ok(mut decisions) = serde_json::from_value::<Vec<MemoryOrganizerDecisionDto>>(
                    detail.decisions.clone(),
                ) else {
                    continue;
                };
                let mut invalidated = 0;
                for decision in &mut decisions {
                    if decision.apply_state == "pending" {
                        decision.apply_state = "invalidated".to_owned();
                        invalidated += 1;
                    }
                }
                if invalidated == 0 {
                    continue;
                }
                total_invalidated += invalidated;
                detail.decisions =
                    serde_json::to_value(&decisions).context("serialize invalidated decisions")?;
                let new_document =
                    serde_json::to_string(&detail).context("serialize invalidated run document")?;
                tx.execute(
                    "UPDATE memory_organizer_run SET document_json = ?1 WHERE id = ?2",
                    params![&new_document, &run_id],
                )
                .context("update run with invalidated decisions")?;
            }
            bump_history_revision(&tx)?;
            tx.commit()
                .context("commit organizer clear-memory config")?;
            Ok::<_, anyhow::Error>(total_invalidated)
        })?;

        let new_catalog = db.with_memory_index(read_catalog_revision)?;
        Ok(MemoryOrganizerClearMemoryResultDto {
            catalog_revision: new_catalog,
            deleted_count,
            invalidated_decision_count,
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

// ===========================================================================
// Task 3.2.2: execution helpers (runNow / apply / clear)
// ===========================================================================

fn canonical_workspace(path: &str) -> String {
    path.trim().replace('\\', "/")
}

fn bump_history_revision(conn: &rusqlite::Connection) -> Result<()> {
    conn.execute(
        "UPDATE memory_organizer_history_state
         SET history_revision = history_revision + 1 WHERE key = 'singleton'",
        [],
    )
    .context("bump organizer history revision")?;
    Ok(())
}

fn bump_catalog_revision(conn: &rusqlite::Connection) -> Result<()> {
    conn.execute(
        "UPDATE memory_catalog_state
         SET catalog_revision = catalog_revision + 1 WHERE key = 'singleton'",
        [],
    )
    .context("bump memory catalog revision")?;
    Ok(())
}

fn validate_run_input(value: &MemoryOrganizerRunInputDto) -> Result<()> {
    if value.expected_settings_revision < 1 {
        return validation(
            "expectedSettingsRevision",
            "Memory Organizer run expected settings revision is invalid",
        );
    }
    match &value.workspace_path {
        None => Ok(()),
        Some(workspace_path) if is_canonical_text(workspace_path) => Ok(()),
        _ => validation("workspacePath", "Memory Organizer run workspace is invalid"),
    }
}

fn validate_apply_input(value: &MemoryOrganizerApplyInputDto) -> Result<()> {
    if !is_canonical_id(&value.run_id)
        || value.expected_run_revision < 1
        || value.expected_catalog_revision < 1
    {
        return validation(
            "applyInput",
            "Memory Organizer apply revision metadata is invalid",
        );
    }
    if value.decision_ids.len() > MAX_HISTORY
        || value.acknowledged_decision_ids.len() > MAX_HISTORY
        || value.decision_ids.is_empty()
    {
        return validation(
            "decisionIds",
            "Memory Organizer selected decisions are invalid",
        );
    }
    let mut seen = HashSet::new();
    for id in &value.decision_ids {
        if !is_canonical_id(id) || !seen.insert(id.as_str()) {
            return validation(
                "decisionIds",
                "Memory Organizer selected decisions are invalid",
            );
        }
    }
    let selected: HashSet<&str> = value.decision_ids.iter().map(|s| s.as_str()).collect();
    for id in &value.acknowledged_decision_ids {
        if !selected.contains(id.as_str()) {
            return validation(
                "acknowledgedDecisionIds",
                "Memory Organizer acknowledgement must identify a selected decision",
            );
        }
    }
    Ok(())
}

fn validate_history_clear_input(value: &MemoryOrganizerHistoryClearInputDto) -> Result<()> {
    if value.expected_history_revision < 1 {
        return validation(
            "expectedHistoryRevision",
            "Memory Organizer history expected revision is invalid",
        );
    }
    Ok(())
}

fn validate_clear_memory_input(value: &MemoryOrganizerClearMemoryInputDto) -> Result<()> {
    if value.expected_catalog_revision < 1 {
        return validation(
            "expectedCatalogRevision",
            "Memory clear expected catalog revision is invalid",
        );
    }
    Ok(())
}

#[derive(Debug, Clone)]
struct ScopeMemory {
    id: String,
    slug: String,
    revision: i64,
}

fn read_scope_memories(db: &AppDatabase, workspace: &str) -> Result<Vec<ScopeMemory>> {
    db.with_memory_index(|conn| {
        let mut stmt = conn
            .prepare(
                "SELECT id, slug, revision
                 FROM memory_meta
                 WHERE type <> 'daily'
                   AND (scope = 'global' OR (scope = 'project' AND workspace_path = ?1))
                 ORDER BY updated_at ASC",
            )
            .context("prepare scope memory query")?;
        let memories = stmt
            .query_map(params![workspace], |row| {
                Ok(ScopeMemory {
                    id: row.get(0)?,
                    slug: row.get(1)?,
                    revision: row.get(2)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()
            .context("query scope memories")?;
        Ok(memories)
    })
}

fn empty_action_counts() -> std::collections::HashMap<String, i64> {
    let mut counts = std::collections::HashMap::new();
    for action in MEMORY_ORGANIZER_ACTIONS {
        counts.insert(action.to_owned(), 0);
    }
    counts
}

const MEMORY_ORGANIZER_ACTIONS: [&str; 5] = [
    "keep",
    "merge-into",
    "delete",
    "mark-review",
    "rewrite-hint",
];

fn counts_to_dto(
    counts: &std::collections::HashMap<String, i64>,
) -> MemoryOrganizerActionCountsDto {
    MemoryOrganizerActionCountsDto {
        keep: counts.get("keep").copied().unwrap_or(0),
        merge_into: counts.get("merge-into").copied().unwrap_or(0),
        delete: counts.get("delete").copied().unwrap_or(0),
        mark_review: counts.get("mark-review").copied().unwrap_or(0),
        rewrite_hint: counts.get("rewrite-hint").copied().unwrap_or(0),
    }
}

fn generate_run_id() -> String {
    let now = Utc::now();
    let stamp = now.format("%y%m%d%H%M%S%3f").to_string();
    let discriminant: u64 = (now.timestamp_nanos_opt().unwrap_or(0) as u64) % 0xFFFFFF;
    format!("organizer-run-{stamp}-{discriminant:03x}")
}

fn generate_fixture_decisions(memories: &[ScopeMemory]) -> Vec<MemoryOrganizerDecisionDto> {
    let mut decisions = Vec::new();
    let mut index = 0usize;
    let total = memories.len();
    for memory in memories {
        let sources = vec![MemoryOrganizerEntryRefDto {
            id: memory.id.clone(),
            slug: memory.slug.clone(),
            expected_revision: memory.revision,
        }];
        decisions.push(MemoryOrganizerDecisionDto {
            id: format!("decision-{index}"),
            action: "keep".to_owned(),
            risk: "low".to_owned(),
            reason: format!("Keep memory '{}' (fixture decision).", memory.slug),
            affected_slugs: vec![memory.slug.clone()],
            sources,
            target: None,
            target_draft: None,
            eligible: true,
            default_selected: true,
            requires_acknowledgement: false,
            acknowledgement_text: None,
            apply_state: "pending".to_owned(),
        });
        index += 1;
    }
    // If >5 memories, add a delete decision for the oldest.
    if total > 5 {
        let oldest = &memories[0];
        let sources = vec![MemoryOrganizerEntryRefDto {
            id: oldest.id.clone(),
            slug: oldest.slug.clone(),
            expected_revision: oldest.revision,
        }];
        decisions.push(MemoryOrganizerDecisionDto {
            id: format!("decision-{index}"),
            action: "delete".to_owned(),
            risk: "medium".to_owned(),
            reason: format!("Delete oldest memory '{}' (fixture decision).", oldest.slug),
            affected_slugs: vec![oldest.slug.clone()],
            sources,
            target: None,
            target_draft: None,
            eligible: true,
            default_selected: false,
            requires_acknowledgement: true,
            acknowledgement_text: Some(
                "Deleting this memory is irreversible; confirm to apply.".to_owned(),
            ),
            apply_state: "pending".to_owned(),
        });
    }
    decisions
}

fn apply_mark_review(
    db: &AppDatabase,
    sources: &[MemoryOrganizerEntryRefDto],
    updated: &mut Vec<String>,
) -> bool {
    let result = db.with_memory_index_mut(|conn| {
        for source in sources {
            conn.execute(
                "UPDATE memory_meta SET review_status = 'unreviewed' WHERE id = ?1",
                params![&source.id],
            )
            .context("mark memory unreviewed")?;
            updated.push(source.id.clone());
        }
        Ok::<_, anyhow::Error>(())
    });
    result.is_ok()
}

fn apply_delete(
    memory_store: &MemoryStore,
    db: &AppDatabase,
    sources: &[MemoryOrganizerEntryRefDto],
    workspace: &str,
    current_catalog: &mut i64,
    deleted: &mut Vec<String>,
) -> bool {
    let mut all_ok = true;
    for source in sources {
        let input = MemoryDeleteInputDto {
            action: "delete".to_owned(),
            workspace_path: workspace.to_owned(),
            memory_id: source.id.clone(),
            expected_catalog_revision: *current_catalog,
            expected_memory_revision: source.expected_revision,
        };
        match memory_store.delete(db, &input) {
            Ok(result) => {
                *current_catalog = result.catalog_revision;
                deleted.push(source.id.clone());
            }
            Err(_) => {
                all_ok = false;
            }
        }
    }
    all_ok
}

fn apply_merge_into(
    memory_store: &MemoryStore,
    db: &AppDatabase,
    decision: &MemoryOrganizerDecisionDto,
    workspace: &str,
    current_catalog: &mut i64,
    updated: &mut Vec<String>,
    deleted: &mut Vec<String>,
) -> bool {
    let Some(target) = &decision.target else {
        return false;
    };
    let Some(target_draft) = &decision.target_draft else {
        return false;
    };
    let update_input = MemoryUpdateInputDto {
        action: "update".to_owned(),
        workspace_path: workspace.to_owned(),
        memory_id: target.id.clone(),
        expected_memory_revision: target.expected_revision,
        draft: target_draft.clone(),
    };
    if memory_store.update(db, &update_input).is_err() {
        return false;
    }
    updated.push(target.id.clone());
    // Delete source memories except the target.
    let sources: Vec<MemoryOrganizerEntryRefDto> = decision
        .sources
        .iter()
        .filter(|s| s.id != target.id)
        .cloned()
        .collect();
    apply_delete(
        memory_store,
        db,
        &sources,
        workspace,
        current_catalog,
        deleted,
    )
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use anyhow::{Context, Error, Result};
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

    #[test]
    fn serde_round_trip_run_detail_preserves_status() {
        let summary = super::MemoryOrganizerRunSummaryDto {
            id: "r1".to_owned(),
            revision: 1,
            trigger: "manual".to_owned(),
            status: "completed".to_owned(),
            phase: "gate".to_owned(),
            target_scope: "all".to_owned(),
            workspace_path: None,
            mode: "standard".to_owned(),
            model: super::MemoryOrganizerModelRefDto {
                id: "m".to_owned(),
                provider_id: "p".to_owned(),
                label: "L".to_owned(),
            },
            started_at: "2026-07-30T00:00:00.000Z".to_owned(),
            completed_at: Some("2026-07-30T00:00:00.000Z".to_owned()),
            catalog_revision: 1,
            input_count: 0,
            final_count: 0,
            cluster_count: 0,
            compression_ratio: 1.0,
            token_usage: super::MemoryOrganizerTokenUsageDto {
                input: 0,
                output: 0,
                total: 0,
            },
            quota_headroom_at_start: 500,
            action_counts: super::MemoryOrganizerActionCountsDto {
                keep: 0,
                merge_into: 0,
                delete: 0,
                mark_review: 0,
                rewrite_hint: 0,
            },
            review_note_count: 0,
            rejection_count: 0,
            applied_decision_count: 0,
            total_decision_count: 0,
            failure_message: None,
        };
        let detail = super::MemoryOrganizerRunDetailDto {
            summary,
            settings: serde_json::Value::Null,
            review_notes: serde_json::Value::Array(Vec::new()),
            rejection_buckets: serde_json::Value::Array(Vec::new()),
            decisions: serde_json::Value::Array(Vec::new()),
        };
        let json = serde_json::to_string(&detail).unwrap();
        let decoded: super::MemoryOrganizerRunDetailDto = serde_json::from_str(&json).unwrap();
        assert_eq!(decoded.summary.status, "completed");
        assert_eq!(decoded.summary.phase, "gate");
    }

    // ---- Task 3.2.2: runNow / apply / clearHistory / clearMemory ----

    fn enable_settings(fixture: &Fixture) -> super::MemoryOrganizerSettingsDto {
        let current = fixture
            .store
            .read_settings(&fixture.db)
            .expect("read settings");
        fixture
            .store
            .update_settings(
                &fixture.db,
                MemoryOrganizerSettingsUpdateInputDto {
                    expected_revision: current.revision,
                    draft: default_draft_with_model_enabled_daily(),
                },
            )
            .expect("enable settings")
    }

    #[test]
    fn run_now_rejects_when_model_is_missing() -> Result<()> {
        let fixture = Fixture::new()?;
        // Default settings: enabled=false, model=null → runNow must reject (model required).
        let settings = fixture.store.read_settings(&fixture.db)?;
        let error = fixture
            .store
            .run_now(
                &fixture.db,
                super::MemoryOrganizerRunInputDto {
                    expected_settings_revision: settings.revision,
                    workspace_path: None,
                },
            )
            .unwrap_err();
        assert_validation(&error, "model");
        Ok(())
    }

    #[test]
    fn run_now_creates_completed_run_with_fixture_decisions() -> Result<()> {
        let fixture = Fixture::new()?;
        enable_settings(&fixture);
        // Seed memories so the fixture generator has input to scan.
        for i in 0..3 {
            insert_memory(
                &fixture.db,
                &format!("mem-{i}"),
                "ordinary",
                "global",
                None,
                "reviewed",
                "2026-01-01T00:00:00.000Z",
            )?;
        }
        let settings = fixture.store.read_settings(&fixture.db)?;
        let detail = fixture.store.run_now(
            &fixture.db,
            super::MemoryOrganizerRunInputDto {
                expected_settings_revision: settings.revision,
                workspace_path: None,
            },
        )?;
        assert_eq!(detail.summary.status, "completed");
        assert_eq!(detail.summary.phase, "gate");
        assert_eq!(detail.summary.trigger, "manual");
        assert_eq!(detail.summary.input_count, 3);
        assert_eq!(detail.summary.total_decision_count, 3);
        assert_eq!(detail.summary.applied_decision_count, 0);
        assert!(detail.summary.failure_message.is_none());
        // persisted in history
        let history = fixture.store.list_history(
            &fixture.db,
            super::MemoryOrganizerHistoryInputDto {
                status_filter: "all".to_owned(),
            },
        )?;
        assert_eq!(history.runs.len(), 1);
        assert_eq!(history.runs[0].id, detail.summary.id);
        Ok(())
    }

    #[test]
    fn run_now_rejects_stale_settings_revision() -> Result<()> {
        let fixture = Fixture::new()?;
        enable_settings(&fixture);
        let error = fixture
            .store
            .run_now(
                &fixture.db,
                super::MemoryOrganizerRunInputDto {
                    expected_settings_revision: 999,
                    workspace_path: None,
                },
            )
            .unwrap_err();
        assert_validation(&error, "expectedSettingsRevision");
        Ok(())
    }

    #[test]
    fn run_now_rejects_when_a_run_is_already_in_progress() -> Result<()> {
        let fixture = Fixture::new()?;
        enable_settings(&fixture);
        // Insert a stuck running run directly.
        fixture.db.with_config_mut(|conn| {
            conn.execute(
                "INSERT INTO memory_organizer_run (id, status, started_at, document_json)
                 VALUES ('stuck', 'running', '2026-07-30T00:00:00.000Z', '{}')",
                [],
            )
            .context("insert stuck run")?;
            Ok::<_, anyhow::Error>(())
        })?;
        let settings = fixture.store.read_settings(&fixture.db)?;
        let error = fixture
            .store
            .run_now(
                &fixture.db,
                super::MemoryOrganizerRunInputDto {
                    expected_settings_revision: settings.revision,
                    workspace_path: None,
                },
            )
            .unwrap_err();
        assert_validation(&error, "run");
        Ok(())
    }

    #[test]
    fn apply_executes_keep_decisions_idempotently_within_gate_phase() -> Result<()> {
        let fixture = Fixture::new()?;
        enable_settings(&fixture);
        for i in 0..3 {
            insert_memory(
                &fixture.db,
                &format!("apply-mem-{i}"),
                "ordinary",
                "global",
                None,
                "reviewed",
                "2026-01-01T00:00:00.000Z",
            )?;
        }
        let settings = fixture.store.read_settings(&fixture.db)?;
        let run = fixture.store.run_now(
            &fixture.db,
            super::MemoryOrganizerRunInputDto {
                expected_settings_revision: settings.revision,
                workspace_path: None,
            },
        )?;
        let decision_ids: Vec<String> = run
            .decisions
            .as_array()
            .expect("decisions array")
            .iter()
            .map(|d| d["id"].as_str().expect("id").to_owned())
            .collect();
        let catalog_revision = fixture
            .store
            .read_quota(
                &fixture.db,
                super::MemoryQuotaReadInputDto {
                    workspace_path: None,
                },
            )?
            .catalog_revision;
        // Apply a subset (one decision) so the run stays in the gate phase.
        let subset = vec![decision_ids[0].clone()];
        let first = fixture.store.apply(
            &fixture.db,
            super::MemoryOrganizerApplyInputDto {
                run_id: run.summary.id.clone(),
                expected_run_revision: 1,
                expected_catalog_revision: catalog_revision,
                decision_ids: subset.clone(),
                acknowledged_decision_ids: Vec::new(),
            },
        )?;
        assert_eq!(first.applied_decision_ids, subset);
        assert_eq!(first.run.summary.phase, "gate"); // not all terminal yet
                                                     // Idempotent re-apply of the same subset: already-applied decision is skipped.
        let reread = fixture.store.read_run(
            &fixture.db,
            super::MemoryOrganizerRunReadInputDto {
                run_id: run.summary.id.clone(),
            },
        )?;
        let reread_catalog = fixture
            .store
            .read_quota(
                &fixture.db,
                super::MemoryQuotaReadInputDto {
                    workspace_path: None,
                },
            )?
            .catalog_revision;
        let second = fixture.store.apply(
            &fixture.db,
            super::MemoryOrganizerApplyInputDto {
                run_id: run.summary.id.clone(),
                expected_run_revision: reread.summary.revision,
                expected_catalog_revision: reread_catalog,
                decision_ids: subset,
                acknowledged_decision_ids: Vec::new(),
            },
        )?;
        // Idempotent: the already-applied decision is reported again but NOT re-executed.
        assert_eq!(second.applied_decision_ids.len(), 1);
        assert!(second.deleted_memory_ids.is_empty());
        // Applying the remaining decisions transitions the run to the apply phase.
        let rest: Vec<String> = decision_ids.iter().skip(1).cloned().collect();
        let rest_revision = fixture
            .store
            .read_run(
                &fixture.db,
                super::MemoryOrganizerRunReadInputDto {
                    run_id: run.summary.id.clone(),
                },
            )?
            .summary
            .revision;
        let rest_catalog = fixture
            .store
            .read_quota(
                &fixture.db,
                super::MemoryQuotaReadInputDto {
                    workspace_path: None,
                },
            )?
            .catalog_revision;
        let third = fixture.store.apply(
            &fixture.db,
            super::MemoryOrganizerApplyInputDto {
                run_id: run.summary.id.clone(),
                expected_run_revision: rest_revision,
                expected_catalog_revision: rest_catalog,
                decision_ids: rest,
                acknowledged_decision_ids: Vec::new(),
            },
        )?;
        assert_eq!(third.run.summary.phase, "apply");
        Ok(())
    }

    #[test]
    fn apply_rejects_stale_run_revision() -> Result<()> {
        let fixture = Fixture::new()?;
        enable_settings(&fixture);
        insert_memory(
            &fixture.db,
            "solo",
            "ordinary",
            "global",
            None,
            "reviewed",
            "2026-01-01T00:00:00.000Z",
        )?;
        let settings = fixture.store.read_settings(&fixture.db)?;
        let run = fixture.store.run_now(
            &fixture.db,
            super::MemoryOrganizerRunInputDto {
                expected_settings_revision: settings.revision,
                workspace_path: None,
            },
        )?;
        let decision_id = run.decisions.as_array().expect("decisions")[0]["id"]
            .as_str()
            .expect("id")
            .to_owned();
        let catalog_revision = fixture
            .store
            .read_quota(
                &fixture.db,
                super::MemoryQuotaReadInputDto {
                    workspace_path: None,
                },
            )?
            .catalog_revision;
        let error = fixture
            .store
            .apply(
                &fixture.db,
                super::MemoryOrganizerApplyInputDto {
                    run_id: run.summary.id.clone(),
                    expected_run_revision: 999,
                    expected_catalog_revision: catalog_revision,
                    decision_ids: vec![decision_id],
                    acknowledged_decision_ids: Vec::new(),
                },
            )
            .unwrap_err();
        assert_validation(&error, "expectedRunRevision");
        Ok(())
    }

    #[test]
    fn clear_history_removes_completed_runs_and_retains_running() -> Result<()> {
        let fixture = Fixture::new()?;
        enable_settings(&fixture);
        insert_memory(
            &fixture.db,
            "ch-mem",
            "ordinary",
            "global",
            None,
            "reviewed",
            "2026-01-01T00:00:00.000Z",
        )?;
        let settings = fixture.store.read_settings(&fixture.db)?;
        let run = fixture.store.run_now(
            &fixture.db,
            super::MemoryOrganizerRunInputDto {
                expected_settings_revision: settings.revision,
                workspace_path: None,
            },
        )?;
        // Insert a running run with a valid document (cloned from the completed run,
        // id reset) so listHistory can decode it. The status column is 'running'.
        let mut active_detail = run.clone();
        active_detail.summary.id = "active".to_owned();
        let active_document =
            serde_json::to_string(&active_detail).context("clone run document")?;
        fixture.db.with_config_mut(|conn| {
            conn.execute(
                "INSERT INTO memory_organizer_run (id, status, started_at, document_json)
                 VALUES ('active', 'running', '2026-07-30T01:00:00.000Z', ?1)",
                params![&active_document],
            )
            .context("insert active run")?;
            Ok::<_, anyhow::Error>(())
        })?;
        let history_revision = fixture
            .store
            .list_history(
                &fixture.db,
                super::MemoryOrganizerHistoryInputDto {
                    status_filter: "all".to_owned(),
                },
            )?
            .revision;
        let result = fixture.store.clear_history(
            &fixture.db,
            super::MemoryOrganizerHistoryClearInputDto {
                expected_history_revision: history_revision,
            },
        )?;
        assert!(result.removed_run_ids.contains(&run.summary.id));
        assert_eq!(result.retained_active_count, 1);
        assert_eq!(result.history_revision, history_revision + 1);
        let after = fixture.store.list_history(
            &fixture.db,
            super::MemoryOrganizerHistoryInputDto {
                status_filter: "all".to_owned(),
            },
        )?;
        assert_eq!(after.runs.len(), 1);
        assert_eq!(after.runs[0].id, "active");
        Ok(())
    }

    #[test]
    fn clear_memory_deletes_non_daily_and_invalidates_pending_decisions() -> Result<()> {
        let fixture = Fixture::new()?;
        enable_settings(&fixture);
        insert_memory(
            &fixture.db,
            "cm-mem-1",
            "ordinary",
            "global",
            None,
            "reviewed",
            "2026-01-01T00:00:00.000Z",
        )?;
        insert_memory(
            &fixture.db,
            "cm-daily",
            "daily",
            "global",
            None,
            "reviewed",
            "2026-01-01T00:00:00.000Z",
        )?;
        let settings = fixture.store.read_settings(&fixture.db)?;
        let run = fixture.store.run_now(
            &fixture.db,
            super::MemoryOrganizerRunInputDto {
                expected_settings_revision: settings.revision,
                workspace_path: None,
            },
        )?;
        let catalog_revision = fixture
            .store
            .read_quota(
                &fixture.db,
                super::MemoryQuotaReadInputDto {
                    workspace_path: None,
                },
            )?
            .catalog_revision;
        let result = fixture.store.clear_memory(
            &fixture.db,
            super::MemoryOrganizerClearMemoryInputDto {
                expected_catalog_revision: catalog_revision,
            },
        )?;
        assert!(result.deleted_count >= 1);
        assert!(result.invalidated_decision_count >= 1);
        // Pending decisions in the run are now invalidated.
        let reread = fixture.store.read_run(
            &fixture.db,
            super::MemoryOrganizerRunReadInputDto {
                run_id: run.summary.id.clone(),
            },
        )?;
        let decisions = reread.decisions.as_array().expect("decisions");
        assert!(decisions.iter().all(|d| d["applyState"] == "invalidated"));
        Ok(())
    }

    #[allow(dead_code)]
    fn _type_link(_path: PathBuf) {}
}
