//! Unit tests for `store.rs`, split out of that file (#11). //! //! Declared from the production file via `#[path]`, so `super` is still the same module //! and the `use super::*` in here resolves exactly as it did inline. //! //! The body is intentionally left at its original indentation: re-indenting a module body //! also re-indents the contents of any raw string literal in it, which silently changes //! fixture data (one transcript fixture lost its 12-space JSON indent that way).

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
            crate::services::provider_model_settings::store::seed_provider_fixture(&db)?;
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
