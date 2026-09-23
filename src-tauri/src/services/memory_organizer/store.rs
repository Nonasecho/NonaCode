use std::collections::HashSet;

use anyhow::{Context, Result};
use chrono::{DateTime, Datelike, Duration, SecondsFormat, Utc};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::{
    db::AppDatabase,
    services::{
        error::ServiceError,
        memory::{
            catalog,
            store::{
                MemoryDeleteInputDto, MemoryEditableDraftDto, MemoryStore, MemoryUpdateInputDto,
            },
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
        db.with_config_read(|connection| {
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
            let catalog_revision = catalog::read_catalog_revision(connection)?;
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
        db.with_config_read(|connection| {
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
        db.with_config_read(|connection| {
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
        let settings = db.with_config_read(|conn| {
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
            p.models.iter().any(|m| {
                m.enabled && m.id == model.id && p.id == model.provider_id && m.label == model.label
            })
        });
        if !available {
            return Err(
                ServiceError::validation("model", "Memory Organizer Model is unavailable").into(),
            );
        }

        // Concurrency: only one running run at a time.
        let running: i64 = db.with_config_read(|conn| {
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
        let catalog_revision = db.with_memory_index(catalog::read_catalog_revision)?;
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
        let (run_id, document): (String, String) = db.with_config_read(|conn| {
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

        let mut current_catalog = db.with_memory_index(catalog::read_catalog_revision)?;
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
            let current_catalog = catalog::read_catalog_revision(conn)?;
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
            catalog::bump_catalog_revision(conn)?;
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

        let new_catalog = db.with_memory_index(catalog::read_catalog_revision)?;
        Ok(MemoryOrganizerClearMemoryResultDto {
            catalog_revision: new_catalog,
            deleted_count,
            invalidated_decision_count,
        })
    }
}

#[path = "store_tail.rs"]
mod tail;
pub(crate) use self::tail::*;

#[cfg(test)]
#[path = "store_tests.rs"] mod tests; 

