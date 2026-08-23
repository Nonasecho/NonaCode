//! Memory integration gate (Task 3.3.1).
//!
//! Verifies the three real memory stores — `MemoryStore` (browser/mutation) and
//! `MemoryOrganizerStore` (settings/run/apply/clear) — share one coherent data
//! set across the full lifecycle: create → organize → apply → search → clear.
//! Mirrors `chat_history_integration_tests.rs`. No production code is changed
//! by this module; it is a verification gate only.

use anyhow::Result;
use tempfile::TempDir;

use super::{
    memory::store::{
        MemoryBrowseInputDto, MemoryCreateDraftDto, MemoryCreateInputDto, MemoryStore,
    },
    memory_organizer::store::{
        MemoryOrganizerApplyInputDto, MemoryOrganizerClearMemoryInputDto,
        MemoryOrganizerHistoryInputDto, MemoryOrganizerRunInputDto,
        MemoryOrganizerSettingsUpdateInputDto, MemoryOrganizerStore, MemoryQuotaReadInputDto,
    },
};
use crate::db::AppDatabase;

#[test]
fn create_organize_apply_search_clear_shares_one_migrated_database() -> Result<()> {
    let root = TempDir::new()?;
    let data_dir = root.path().join("data");
    let db = AppDatabase::open_at(data_dir)?;
    crate::services::provider_model_settings::store::seed_provider_fixture(&db)?;
    let memory_store = MemoryStore::new(db.data_dir());
    memory_store.initialize(&db)?;
    let organizer_store = MemoryOrganizerStore::new();

    // ---- 1. create: enable organizer settings + create 3 global ordinary memories ----
    let settings = organizer_store.read_settings(&db)?;
    let enabled = organizer_store.update_settings(
        &db,
        MemoryOrganizerSettingsUpdateInputDto {
            expected_revision: settings.revision,
            draft: super::memory_organizer::store::MemoryOrganizerSettingsDraftDto {
                enabled: true,
                model: Some(super::memory_organizer::store::MemoryOrganizerModelRefDto {
                    id: "claude-sonnet".to_owned(),
                    provider_id: "anthropic".to_owned(),
                    label: "Claude Sonnet".to_owned(),
                }),
                frequency: "daily".to_owned(),
                local_time: "09:30".to_owned(),
                weekday: None,
                target_scope: "all".to_owned(),
                mode: "standard".to_owned(),
            },
        },
    )?;
    assert_eq!(enabled.revision, 2);

    let mut catalog_revision: i64 = 1;
    let mut created_ids: Vec<String> = Vec::new();
    for index in 0..3 {
        let result = memory_store.create(
            &db,
            &MemoryCreateInputDto {
                action: "create".to_owned(),
                workspace_path: "/integration-workspace".to_owned(),
                expected_catalog_revision: catalog_revision,
                draft: MemoryCreateDraftDto {
                    slug: format!("gate-mem-{index}"),
                    scope: "global".to_owned(),
                    r#type: "user".to_owned(),
                    editable: super::memory::store::MemoryEditableDraftDto {
                        description: format!("Integration gate memory {index}"),
                        body: format!("Body content for gate memory {index}."),
                        confidence: "high".to_owned(),
                        source_quote: None,
                        reasoning: None,
                        aliases: Vec::new(),
                        relations: Vec::new(),
                    },
                },
            },
        )?;
        catalog_revision = result.catalog_revision;
        created_ids.push(result.memory.summary.id.clone());
    }
    assert_eq!(catalog_revision, 4); // 1 (seed) + 3 creates

    let after_create = memory_store.browse(
        &db,
        &MemoryBrowseInputDto {
            workspace_path: "/integration-workspace".to_owned(),
            query: String::new(),
            scope_filter: "all".to_owned(),
            type_filter: "all".to_owned(),
            cursor: None,
            limit: 50,
        },
    )?;
    assert_eq!(after_create.total, 3);
    assert_eq!(after_create.catalog_revision, catalog_revision);

    // ---- 2. organize: runNow creates a completed run with fixture decisions ----
    let run = organizer_store.run_now(
        &db,
        MemoryOrganizerRunInputDto {
            expected_settings_revision: enabled.revision,
            workspace_path: None,
        },
    )?;
    assert_eq!(run.summary.status, "completed");
    assert_eq!(run.summary.phase, "gate");
    assert_eq!(run.summary.catalog_revision, catalog_revision);
    assert_eq!(run.summary.input_count, 3);
    let decision_ids: Vec<String> = run
        .decisions
        .as_array()
        .expect("decisions array")
        .iter()
        .map(|d| d["id"].as_str().expect("decision id").to_owned())
        .collect();
    assert_eq!(decision_ids.len(), 3);

    // ---- 3. apply: keep decisions are no-ops; phase gate → apply ----
    let applied = organizer_store.apply(
        &db,
        MemoryOrganizerApplyInputDto {
            run_id: run.summary.id.clone(),
            expected_run_revision: 1,
            expected_catalog_revision: catalog_revision,
            decision_ids: decision_ids.clone(),
            acknowledged_decision_ids: Vec::new(),
        },
    )?;
    assert_eq!(applied.applied_decision_ids.len(), 3);
    assert_eq!(applied.run.summary.phase, "apply");
    // keep is a no-op: catalog revision unchanged, no memory deleted.
    assert_eq!(applied.catalog_revision, catalog_revision);
    assert!(applied.deleted_memory_ids.is_empty());

    // ---- 4. search: browse + read confirm all 3 memories still present ----
    let after_apply = memory_store.browse(
        &db,
        &MemoryBrowseInputDto {
            workspace_path: "/integration-workspace".to_owned(),
            query: String::new(),
            scope_filter: "all".to_owned(),
            type_filter: "all".to_owned(),
            cursor: None,
            limit: 50,
        },
    )?;
    assert_eq!(after_apply.total, 3);
    assert!(created_ids
        .iter()
        .all(|id| after_apply.items.iter().any(|item| item.memory.id == *id)));

    // ---- 5. clear: clearMemory deletes non-daily + invalidates pending decisions ----
    let cleared = organizer_store.clear_memory(
        &db,
        MemoryOrganizerClearMemoryInputDto {
            expected_catalog_revision: catalog_revision,
        },
    )?;
    assert_eq!(cleared.deleted_count, 3);
    // All decisions were applied in step 3, so none are pending to invalidate.
    // (The pending→invalidated path is covered by the Task 3.2.2 clear_memory unit test.)
    assert_eq!(cleared.invalidated_decision_count, 0);
    assert!(cleared.catalog_revision > catalog_revision);

    // ---- 6. post-clear: catalog is empty ----
    let after_clear = memory_store.browse(
        &db,
        &MemoryBrowseInputDto {
            workspace_path: "/integration-workspace".to_owned(),
            query: String::new(),
            scope_filter: "all".to_owned(),
            type_filter: "all".to_owned(),
            cursor: None,
            limit: 50,
        },
    )?;
    assert_eq!(after_clear.total, 0);

    // Cross-store coherence: history still lists the (now-invalidated) run.
    let history = organizer_store.list_history(
        &db,
        MemoryOrganizerHistoryInputDto {
            status_filter: "all".to_owned(),
        },
    )?;
    assert_eq!(history.runs.len(), 1);
    assert_eq!(history.runs[0].id, run.summary.id);
    Ok(())
}

#[test]
fn read_quota_reports_the_shared_catalog_revision() -> Result<()> {
    let root = TempDir::new()?;
    let db = AppDatabase::open_at(root.path().join("data"))?;
    crate::services::provider_model_settings::store::seed_provider_fixture(&db)?;
    let memory_store = MemoryStore::new(db.data_dir());
    memory_store.initialize(&db)?;
    let organizer_store = MemoryOrganizerStore::new();

    let quota = organizer_store.read_quota(
        &db,
        MemoryQuotaReadInputDto {
            workspace_path: None,
        },
    )?;
    assert_eq!(quota.catalog_revision, 1);
    assert_eq!(quota.rows.len(), 1);
    assert_eq!(quota.rows[0].key.scope, "global");
    assert_eq!(quota.rows[0].used, 0);

    // Create one memory and confirm the quota + catalog revision stay coherent.
    memory_store.create(
        &db,
        &MemoryCreateInputDto {
            action: "create".to_owned(),
            workspace_path: "/integration-workspace".to_owned(),
            expected_catalog_revision: 1,
            draft: MemoryCreateDraftDto {
                slug: "quota-mem".to_owned(),
                scope: "global".to_owned(),
                r#type: "user".to_owned(),
                editable: super::memory::store::MemoryEditableDraftDto {
                    description: "Quota coherence memory".to_owned(),
                    body: "body".to_owned(),
                    confidence: "medium".to_owned(),
                    source_quote: None,
                    reasoning: None,
                    aliases: Vec::new(),
                    relations: Vec::new(),
                },
            },
        },
    )?;
    let quota_after = organizer_store.read_quota(
        &db,
        MemoryQuotaReadInputDto {
            workspace_path: None,
        },
    )?;
    assert_eq!(quota_after.catalog_revision, 2);
    assert_eq!(quota_after.rows[0].used, 1);
    Ok(())
}
