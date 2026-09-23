//! Unit tests for the store in this directory, split out of `store.rs` (#11).
//!
//! Declared from `store.rs` via `#[path]`, so `super` is still the store module and the
//! `use super::*` in here resolves exactly as it did inline.

use chrono::NaiveDateTime;
use tempfile::TempDir;

use super::*;
use crate::db::AppDatabase;

fn fixed_now(iso: &str) -> DateTime<Utc> {
    NaiveDateTime::parse_from_str(iso, "%Y-%m-%dT%H:%M:%S%.fZ")
        .expect("valid fixed now")
        .and_utc()
}

fn fixture() -> (TempDir, AppDatabase, CronTaskStore) {
    let temp_dir = TempDir::new().expect("create temp dir");
    let db = AppDatabase::open_at(temp_dir.path().to_path_buf()).expect("open app database");
    let store = CronTaskStore::with_now(|| fixed_now("2026-07-23T10:00:00.000Z"));
    (temp_dir, db, store)
}

fn bash_draft(name: &str) -> CronTaskDraftDto {
    CronTaskDraftDto {
        name: name.to_owned(),
        description: Some("Capture a deterministic workspace snapshot.".to_owned()),
        cron_expression: "*/15 9-17 * * MON-FRI".to_owned(),
        remaining_runs: Some(4),
        action: CronTaskActionDto::Bash {
            script: "pnpm test --run".to_owned(),
            working_directory: Some("/workspace/demo".to_owned()),
        },
    }
}

fn create_input(draft: CronTaskDraftDto, enabled: bool) -> CronTaskMutationInputDto {
    CronTaskMutationInputDto::Create {
        expected_catalog_revision: 1,
        enabled,
        draft,
    }
}

fn first_task<'a>(snapshot: &'a CronTaskSnapshotDto, id: &str) -> &'a CronTaskDto {
    snapshot
        .tasks
        .iter()
        .find(|task| task.id == id)
        .expect("task exists")
}

#[test]
fn loads_the_seeded_catalog_with_persisted_capabilities() -> Result<()> {
    let (_dir, db, store) = fixture();
    let snapshot = store.load(&db)?;
    assert_eq!(snapshot.catalog_revision, 1);
    assert_eq!(snapshot.capabilities.adapter, "tauri");
    assert_eq!(snapshot.capabilities.persistence, "config");
    assert_eq!(snapshot.tasks.len(), 3);
    let bash = first_task(&snapshot, "cron-workspace-check");
    assert!(bash.enabled);
    assert_eq!(bash.remaining_runs, Some(6));
    assert_eq!(
        bash.next_run_at.as_deref(),
        Some("2026-07-18T00:30:00.000Z")
    );
    let http = first_task(&snapshot, "cron-http-summary");
    assert_eq!(
        http.action,
        CronTaskActionDto::Http {
            method: "POST".to_owned(),
            url: "https://fixtures.invalid/api/summary".to_owned(),
            headers: vec![
                CronHttpHeaderDto {
                    name: "Content-Type".to_owned(),
                    value: "application/json".to_owned(),
                },
                CronHttpHeaderDto {
                    name: "X-Fixture-Token".to_owned(),
                    value: "fixture-private-value".to_owned(),
                },
            ],
            body: Some("{\"scope\":\"workspace\"}".to_owned()),
        }
    );
    assert!(!http.enabled);
    assert!(http.next_run_at.is_none());
    let prompt = first_task(&snapshot, "cron-prompt-review");
    assert_eq!(prompt.remaining_runs, Some(0));
    assert!(!prompt.enabled);
    Ok(())
}

#[test]
fn creates_updates_and_deletes_tasks_with_double_optimistic_locking() -> Result<()> {
    let (_dir, db, store) = fixture();

    let created = store.create(&db, create_input(bash_draft("Backup snapshot"), true))?;
    assert_eq!(created.action, "create");
    assert_eq!(created.snapshot.catalog_revision, 2);
    let task = first_task(&created.snapshot, &created.task_id);
    assert_eq!(task.revision, 1);
    assert!(task.enabled);
    assert_eq!(task.name, "Backup snapshot");
    assert_eq!(
        task.next_run_at.as_deref(),
        Some("2026-07-23T10:15:00.000Z")
    );
    let task_id = created.task_id.clone();

    let updated = store.update(
        &db,
        CronTaskMutationInputDto::Update {
            task_id: task_id.clone(),
            expected_catalog_revision: 2,
            expected_task_revision: 1,
            draft: CronTaskDraftDto {
                name: "Backup snapshot updated".to_owned(),
                description: None,
                cron_expression: "30 9 * * *".to_owned(),
                remaining_runs: None,
                action: CronTaskActionDto::Prompt {
                    prompt: "Summarize the workspace.".to_owned(),
                    working_directory: None,
                },
            },
        },
    )?;
    assert_eq!(updated.snapshot.catalog_revision, 2);
    let task = first_task(&updated.snapshot, &task_id);
    assert_eq!(task.revision, 2);
    assert_eq!(task.name, "Backup snapshot updated");
    assert_eq!(task.cron_expression, "30 9 * * *");
    assert_eq!(
        task.next_run_at.as_deref(),
        Some("2026-07-24T09:30:00.000Z")
    );
    assert!(task.enabled);

    let deleted = store.delete(
        &db,
        CronTaskMutationInputDto::Delete {
            task_id: task_id.clone(),
            expected_catalog_revision: 2,
            expected_task_revision: 2,
        },
    )?;
    assert_eq!(deleted.snapshot.catalog_revision, 3);
    assert!(!deleted.snapshot.tasks.iter().any(|task| task.id == task_id));
    assert_eq!(store.load(&db)?.catalog_revision, 3);
    Ok(())
}

#[test]
fn enable_disable_flip_state_and_recompute_next_run_in_utc() -> Result<()> {
    let (_dir, db, store) = fixture();
    let snapshot = store.load(&db)?;
    let http = first_task(&snapshot, "cron-http-summary");
    assert!(!http.enabled);

    let enabled = store.enable(
        &db,
        CronTaskMutationInputDto::Enable {
            task_id: http.id.clone(),
            expected_catalog_revision: 1,
            expected_task_revision: 1,
        },
    )?;
    let task = first_task(&enabled.snapshot, &http.id);
    assert!(task.enabled);
    assert_eq!(task.revision, 2);
    assert_eq!(
        task.next_run_at.as_deref(),
        Some("2026-07-24T09:15:00.000Z")
    );

    let disabled = store.disable(
        &db,
        CronTaskMutationInputDto::Disable {
            task_id: http.id.clone(),
            expected_catalog_revision: 1,
            expected_task_revision: 2,
        },
    )?;
    let task = first_task(&disabled.snapshot, &http.id);
    assert!(!task.enabled);
    assert_eq!(task.revision, 3);
    assert!(task.next_run_at.is_none());
    Ok(())
}

#[test]
fn rejects_stale_revisions_not_found_and_invalid_drafts() -> Result<()> {
    let (_dir, db, store) = fixture();

    let stale = store
        .create(
            &db,
            CronTaskMutationInputDto::Create {
                expected_catalog_revision: 99,
                enabled: true,
                draft: bash_draft("Stale create"),
            },
        )
        .expect_err("stale catalog revision must fail");
    assert!(matches!(
        stale.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "expectedCatalogRevision"
    ));

    let missing = store
        .disable(
            &db,
            CronTaskMutationInputDto::Disable {
                task_id: "cron-missing".to_owned(),
                expected_catalog_revision: 1,
                expected_task_revision: 1,
            },
        )
        .expect_err("missing task must be classified");
    assert!(matches!(
        missing.downcast_ref::<ServiceError>(),
        Some(ServiceError::NotFound { resource, .. }) if *resource == "task"
    ));

    let duplicate = store
        .create(
            &db,
            create_input(bash_draft("Workspace health check"), false),
        )
        .expect_err("duplicate name must be rejected");
    assert!(matches!(
        duplicate.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "name"
    ));

    let invalid_cron = store
        .create(
            &db,
            create_input(
                CronTaskDraftDto {
                    name: "Broken schedule".to_owned(),
                    description: None,
                    cron_expression: "61 * * * *".to_owned(),
                    remaining_runs: None,
                    action: CronTaskActionDto::Bash {
                        script: "echo hi".to_owned(),
                        working_directory: None,
                    },
                },
                false,
            ),
        )
        .expect_err("invalid cron expression must be rejected");
    assert!(matches!(
        invalid_cron.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "cronExpression"
    ));

    let exhausted = store
        .enable(
            &db,
            CronTaskMutationInputDto::Enable {
                task_id: "cron-prompt-review".to_owned(),
                expected_catalog_revision: 1,
                expected_task_revision: 1,
            },
        )
        .expect_err("exhausted task cannot be enabled");
    assert!(matches!(
        exhausted.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "enabled"
    ));

    let already_enabled = store
        .enable(
            &db,
            CronTaskMutationInputDto::Enable {
                task_id: "cron-workspace-check".to_owned(),
                expected_catalog_revision: 1,
                expected_task_revision: 1,
            },
        )
        .expect_err("already-enabled task must be rejected");
    assert!(matches!(
        already_enabled.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "enabled"
    ));
    Ok(())
}

#[test]
fn reset_is_idempotent_and_restores_the_seed() -> Result<()> {
    let (_dir, db, store) = fixture();
    let initial = store.load(&db)?;
    let created = store.create(&db, create_input(bash_draft("Transient task"), false))?;
    assert_eq!(created.snapshot.catalog_revision, 2);
    assert_eq!(created.snapshot.tasks.len(), 4);

    store.reset(&db)?;
    let after_first = store.load(&db)?;
    assert_eq!(after_first.catalog_revision, 1);
    assert_eq!(after_first.tasks.len(), 3);
    // The migration seed and the store reset seed must agree on every
    // task-shaped field. The multi-line authored script is compared by
    // normalized content so a CRLF checkout of the SQL file does not turn
    // a byte-identical seed into a spurious difference.
    for task in &after_first.tasks {
        let seeded = initial
            .tasks
            .iter()
            .find(|candidate| candidate.id == task.id)
            .expect("seed task exists");
        assert_eq!(task.id, seeded.id);
        assert_eq!(task.revision, seeded.revision);
        assert_eq!(task.enabled, seeded.enabled);
        assert_eq!(task.name, seeded.name);
        assert_eq!(task.description, seeded.description);
        assert_eq!(task.cron_expression, seeded.cron_expression);
        assert_eq!(task.remaining_runs, seeded.remaining_runs);
        assert_eq!(task.next_run_at, seeded.next_run_at);
        assert_eq!(task.created_at, seeded.created_at);
        assert_eq!(task.updated_at, seeded.updated_at);
        assert_eq!(
            normalize_action_line_endings(&task.action),
            normalize_action_line_endings(&seeded.action),
        );
    }

    // Idempotent: a second reset produces the same catalog.
    store.reset(&db)?;
    assert_eq!(store.load(&db)?, after_first);
    Ok(())
}

/// Normalizes multi-line authored content so a CRLF checkout of the SQL
/// seed file compares equal to the LF store constants.
fn normalize_action_line_endings(action: &CronTaskActionDto) -> CronTaskActionDto {
    match action {
        CronTaskActionDto::Bash {
            script,
            working_directory,
        } => CronTaskActionDto::Bash {
            script: script.replace("\r\n", "\n"),
            working_directory: working_directory.clone(),
        },
        CronTaskActionDto::Http {
            method,
            url,
            headers,
            body,
        } => CronTaskActionDto::Http {
            method: method.clone(),
            url: url.clone(),
            headers: headers.clone(),
            body: body.clone(),
        },
        CronTaskActionDto::Prompt {
            prompt,
            working_directory,
        } => CronTaskActionDto::Prompt {
            prompt: prompt.replace("\r\n", "\n"),
            working_directory: working_directory.clone(),
        },
    }
}

#[test]
fn rejects_invalid_action_shapes_and_urls() -> Result<()> {
    let (_dir, db, store) = fixture();

    let file_url = store
        .create(
            &db,
            create_input(
                CronTaskDraftDto {
                    name: "Bad url".to_owned(),
                    description: None,
                    cron_expression: "0 0 * * *".to_owned(),
                    remaining_runs: None,
                    action: CronTaskActionDto::Http {
                        method: "GET".to_owned(),
                        url: "file:///workspace/private".to_owned(),
                        headers: Vec::new(),
                        body: None,
                    },
                },
                false,
            ),
        )
        .expect_err("non-http url must be rejected");
    assert!(matches!(
        file_url.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "url"
    ));

    let duplicate_header = store
        .create(
            &db,
            create_input(
                CronTaskDraftDto {
                    name: "Duplicate header".to_owned(),
                    description: None,
                    cron_expression: "0 0 * * *".to_owned(),
                    remaining_runs: None,
                    action: CronTaskActionDto::Http {
                        method: "GET".to_owned(),
                        url: "https://fixtures.invalid".to_owned(),
                        headers: vec![
                            CronHttpHeaderDto {
                                name: "Authorization".to_owned(),
                                value: "first".to_owned(),
                            },
                            CronHttpHeaderDto {
                                name: "authorization".to_owned(),
                                value: "second".to_owned(),
                            },
                        ],
                        body: None,
                    },
                },
                false,
            ),
        )
        .expect_err("duplicate header names must be rejected");
    assert!(matches!(
        duplicate_header.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "headers"
    ));

    let blank_script = store
        .create(
            &db,
            create_input(
                CronTaskDraftDto {
                    name: "Blank script".to_owned(),
                    description: None,
                    cron_expression: "0 0 * * *".to_owned(),
                    remaining_runs: None,
                    action: CronTaskActionDto::Bash {
                        script: "   ".to_owned(),
                        working_directory: None,
                    },
                },
                false,
            ),
        )
        .expect_err("blank script must be rejected");
    assert!(matches!(
        blank_script.downcast_ref::<ServiceError>(),
        Some(ServiceError::Validation { field, .. }) if *field == "script"
    ));
    Ok(())
}

#[test]
fn normalizes_drafts_while_preserving_authored_multiline_content() -> Result<()> {
    let (_dir, db, store) = fixture();
    let created = store.create(
        &db,
        CronTaskMutationInputDto::Create {
            expected_catalog_revision: 1,
            enabled: true,
            draft: CronTaskDraftDto {
                name: "  Workspace snapshot  ".to_owned(),
                description: Some("   ".to_owned()),
                cron_expression: "  */15   9-17 * * MON-FRI ".to_owned(),
                remaining_runs: Some(4),
                action: CronTaskActionDto::Bash {
                    script: "  echo \"keep indentation\"\n  pwd".to_owned(),
                    working_directory: Some("  /workspace/demo  ".to_owned()),
                },
            },
        },
    )?;
    let task = first_task(&created.snapshot, &created.task_id);
    assert_eq!(task.name, "Workspace snapshot");
    assert_eq!(task.description, None);
    assert_eq!(task.cron_expression, "*/15 9-17 * * MON-FRI");
    assert_eq!(
        task.action,
        CronTaskActionDto::Bash {
            script: "  echo \"keep indentation\"\n  pwd".to_owned(),
            working_directory: Some("/workspace/demo".to_owned()),
        }
    );
    Ok(())
}
