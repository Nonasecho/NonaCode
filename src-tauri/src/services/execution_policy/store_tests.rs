//! Unit tests for `store.rs`, split out of that file (#11). //! //! Declared from the production file via `#[path]`, so `super` is still the same module //! and the `use super::*` in here resolves exactly as it did inline. //! //! The body is intentionally left at its original indentation: re-indenting a module body //! also re-indents the contents of any raw string literal in it, which silently changes //! fixture data (one transcript fixture lost its 12-space JSON indent that way).

    use anyhow::{Error, Result};
    use serde_json::json;
    use tempfile::TempDir;

    use super::{load_policy, restore_policy_defaults, update_stage_policy, ExecutionPolicyStore};
    use crate::{
        db::AppDatabase,
        services::{
            error::ServiceError,
            execution_policy::{
                ExecutionApplyPolicyDto, ExecutionIsolationModeDto, ExecutionPolicySnapshotDto,
                LoadExecutionPolicyRequest, RestorePolicyDefaultsRequest, UpdateStagePolicyRequest,
            },
            skill_library::store::SkillLibraryStore,
        },
    };

    struct Fixture {
        _root: TempDir,
        db: AppDatabase,
        skill_store: SkillLibraryStore,
        _store: ExecutionPolicyStore,
        workspace_path: String,
    }

    impl Fixture {
        fn new() -> Result<Self> {
            let root = tempfile::tempdir()?;
            let db = AppDatabase::open_at(root.path().join("data"))?;
            crate::services::provider_model_settings::store::seed_provider_fixture(&db)?;
            let skill_store = SkillLibraryStore::new(db.data_dir());
            skill_store.initialize()?;
            let workspace_path = root.path().join("workspace");
            std::fs::create_dir_all(&workspace_path)?;
            Ok(Self {
                _root: root,
                db,
                skill_store,
                _store: ExecutionPolicyStore::new(),
                workspace_path: workspace_path.to_string_lossy().to_string(),
            })
        }

        fn load(&self) -> Result<ExecutionPolicySnapshotDto> {
            load_policy(&self.db, &self.skill_store, &self.workspace_path)
        }

        fn update(
            &self,
            revision: i64,
            stage_id: &str,
            mode: ExecutionIsolationModeDto,
            apply_policy: ExecutionApplyPolicyDto,
            allowed_output_paths: Vec<String>,
        ) -> Result<ExecutionPolicySnapshotDto> {
            update_stage_policy(
                &self.db,
                &self.skill_store,
                UpdateStagePolicyRequest {
                    workspace_path: self.workspace_path.clone(),
                    expected_revision: revision,
                    expected_stage_workflow_revision: 1,
                    stage_id: stage_id.to_owned(),
                    mode,
                    apply_policy,
                    allowed_output_paths,
                },
            )
        }

        fn restore(&self, revision: i64) -> Result<ExecutionPolicySnapshotDto> {
            restore_policy_defaults(
                &self.db,
                &self.skill_store,
                RestorePolicyDefaultsRequest {
                    workspace_path: self.workspace_path.clone(),
                    expected_revision: revision,
                    expected_stage_workflow_revision: 1,
                },
            )
        }
    }

    fn paths(values: &[&str]) -> Vec<String> {
        values.iter().map(|value| (*value).to_owned()).collect()
    }

    fn stage_ids(snapshot: &ExecutionPolicySnapshotDto) -> Vec<&str> {
        snapshot
            .stages
            .iter()
            .map(|stage| stage.stage_id.as_str())
            .collect()
    }

    fn assert_validation(error: &Error, expected_field: &str) {
        assert!(
            matches!(
                error.downcast_ref::<ServiceError>(),
                Some(ServiceError::Validation { field, .. }) if *field == expected_field
            ),
            "expected validation error on {expected_field}, got {error:?}"
        );
    }

    fn assert_not_found(error: &Error, expected_resource: &str) {
        assert!(
            matches!(
                error.downcast_ref::<ServiceError>(),
                Some(ServiceError::NotFound { resource, .. }) if *resource == expected_resource
            ),
            "expected not-found on {expected_resource}, got {error:?}"
        );
    }

    #[test]
    fn load_seeds_default_policy_on_first_access() -> Result<()> {
        let fixture = Fixture::new()?;
        let snapshot = fixture.load()?;
        assert_eq!(snapshot.revision, 1);
        assert_eq!(snapshot.stage_workflow_revision, 1);
        assert_eq!(
            stage_ids(&snapshot),
            vec!["design", "research", "coding", "audit"]
        );

        let design = snapshot
            .stages
            .iter()
            .find(|stage| stage.stage_id == "design")
            .expect("design stage");
        assert_eq!(design.mode, ExecutionIsolationModeDto::Readonly);
        assert_eq!(design.apply_policy, ExecutionApplyPolicyDto::None);
        assert!(design.allowed_output_paths.is_empty());
        assert_eq!(design.stage_label, "Design");
        assert!(design.stage_enabled);
        assert!(design.stage_required);

        let coding = snapshot
            .stages
            .iter()
            .find(|stage| stage.stage_id == "coding")
            .expect("coding stage");
        assert_eq!(coding.mode, ExecutionIsolationModeDto::Worktree);
        assert_eq!(coding.apply_policy, ExecutionApplyPolicyDto::Explicit);
        assert_eq!(coding.allowed_output_paths, paths(&["src/**", "tests/**"]));

        let audit = snapshot
            .stages
            .iter()
            .find(|stage| stage.stage_id == "audit")
            .expect("audit stage");
        assert!(!audit.stage_enabled);
        assert!(!audit.stage_required);
        Ok(())
    }

    #[test]
    fn update_stage_policy_changes_fields_and_bumps_revision() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.load()?;
        let updated = fixture.update(
            1,
            "coding",
            ExecutionIsolationModeDto::Worktree,
            ExecutionApplyPolicyDto::Auto,
            paths(&["docs/**"]),
        )?;
        assert_eq!(updated.revision, 2);
        let coding = updated
            .stages
            .iter()
            .find(|stage| stage.stage_id == "coding")
            .expect("coding stage");
        assert_eq!(coding.mode, ExecutionIsolationModeDto::Worktree);
        assert_eq!(coding.apply_policy, ExecutionApplyPolicyDto::Auto);
        assert_eq!(coding.allowed_output_paths, paths(&["docs/**"]));

        let reloaded = fixture.load()?;
        assert_eq!(reloaded.revision, 2);
        let coding = reloaded
            .stages
            .iter()
            .find(|stage| stage.stage_id == "coding")
            .expect("coding stage");
        assert_eq!(coding.apply_policy, ExecutionApplyPolicyDto::Auto);
        assert_eq!(coding.allowed_output_paths, paths(&["docs/**"]));
        Ok(())
    }

    #[test]
    fn readonly_with_paths_rejected() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.load()?;
        let with_paths = fixture
            .update(
                1,
                "design",
                ExecutionIsolationModeDto::Readonly,
                ExecutionApplyPolicyDto::None,
                paths(&["src/**"]),
            )
            .expect_err("readonly with paths must fail");
        assert_validation(&with_paths, "mode");

        let with_apply = fixture
            .update(
                1,
                "design",
                ExecutionIsolationModeDto::Readonly,
                ExecutionApplyPolicyDto::Explicit,
                Vec::new(),
            )
            .expect_err("readonly with explicit apply must fail");
        assert_validation(&with_apply, "mode");

        let after = fixture.load()?;
        assert_eq!(after.revision, 1);
        Ok(())
    }

    #[test]
    fn worktree_without_paths_rejected() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.load()?;
        let explicit_without_paths = fixture
            .update(
                1,
                "coding",
                ExecutionIsolationModeDto::Worktree,
                ExecutionApplyPolicyDto::Explicit,
                Vec::new(),
            )
            .expect_err("worktree with explicit apply and no paths must fail");
        assert_validation(&explicit_without_paths, "allowedOutputPaths");

        let none_with_paths = fixture
            .update(
                1,
                "coding",
                ExecutionIsolationModeDto::Worktree,
                ExecutionApplyPolicyDto::None,
                paths(&["src/**"]),
            )
            .expect_err("worktree with none apply and paths must fail");
        assert_validation(&none_with_paths, "applyPolicy");
        Ok(())
    }

    #[test]
    fn absolute_path_rejected() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.load()?;
        let absolute = fixture
            .update(
                1,
                "coding",
                ExecutionIsolationModeDto::Worktree,
                ExecutionApplyPolicyDto::Auto,
                paths(&["/etc/app.conf"]),
            )
            .expect_err("absolute path must fail");
        assert_validation(&absolute, "allowedOutputPaths");

        let drive = fixture
            .update(
                1,
                "coding",
                ExecutionIsolationModeDto::Worktree,
                ExecutionApplyPolicyDto::Auto,
                paths(&["C:/tmp/out.txt"]),
            )
            .expect_err("drive-prefixed path must fail");
        assert_validation(&drive, "allowedOutputPaths");
        Ok(())
    }

    #[test]
    fn backslash_path_rejected() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.load()?;
        let backslash = fixture
            .update(
                1,
                "coding",
                ExecutionIsolationModeDto::Worktree,
                ExecutionApplyPolicyDto::Auto,
                paths(&["src\\main.rs"]),
            )
            .expect_err("backslash path must fail");
        assert_validation(&backslash, "allowedOutputPaths");
        Ok(())
    }

    #[test]
    fn parent_segment_rejected() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.load()?;
        let parent = fixture
            .update(
                1,
                "coding",
                ExecutionIsolationModeDto::Worktree,
                ExecutionApplyPolicyDto::Auto,
                paths(&["../secrets"]),
            )
            .expect_err("parent traversal segment must fail");
        assert_validation(&parent, "allowedOutputPaths");

        let dot = fixture
            .update(
                1,
                "coding",
                ExecutionIsolationModeDto::Worktree,
                ExecutionApplyPolicyDto::Auto,
                paths(&["src/./main.rs"]),
            )
            .expect_err("dot segment must fail");
        assert_validation(&dot, "allowedOutputPaths");

        let empty_segment = fixture
            .update(
                1,
                "coding",
                ExecutionIsolationModeDto::Worktree,
                ExecutionApplyPolicyDto::Auto,
                paths(&["src//main.rs"]),
            )
            .expect_err("empty segment must fail");
        assert_validation(&empty_segment, "allowedOutputPaths");
        Ok(())
    }

    #[test]
    fn duplicate_and_path_budget_rejected() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.load()?;
        let duplicate = fixture
            .update(
                1,
                "coding",
                ExecutionIsolationModeDto::Worktree,
                ExecutionApplyPolicyDto::Auto,
                paths(&["src/**", "src/**"]),
            )
            .expect_err("duplicate paths must fail");
        assert_validation(&duplicate, "allowedOutputPaths");

        let budget: Vec<String> = (0..25)
            .map(|index| format!("dir{index}/file.txt"))
            .collect();
        let oversized = fixture
            .update(
                1,
                "coding",
                ExecutionIsolationModeDto::Worktree,
                ExecutionApplyPolicyDto::Auto,
                budget,
            )
            .expect_err("more than 24 paths must fail");
        assert_validation(&oversized, "allowedOutputPaths");
        Ok(())
    }

    #[test]
    fn utf16_path_limit_matches_typescript() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.load()?;
        // 300 surrogate pairs are 600 UTF-16 code units, above the 512 bound.
        let oversized = fixture
            .update(
                1,
                "coding",
                ExecutionIsolationModeDto::Worktree,
                ExecutionApplyPolicyDto::Auto,
                vec!["\u{1F600}".repeat(300)],
            )
            .expect_err("UTF-16 path limit must match JavaScript");
        assert_validation(&oversized, "allowedOutputPaths");
        Ok(())
    }

    #[test]
    fn no_op_update_does_not_bump_revision() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.load()?;
        let no_op = fixture.update(
            1,
            "coding",
            ExecutionIsolationModeDto::Worktree,
            ExecutionApplyPolicyDto::Explicit,
            paths(&["src/**", "tests/**"]),
        )?;
        assert_eq!(no_op.revision, 1);

        let still_no_op = fixture.update(
            1,
            "design",
            ExecutionIsolationModeDto::Readonly,
            ExecutionApplyPolicyDto::None,
            Vec::new(),
        )?;
        assert_eq!(still_no_op.revision, 1);
        Ok(())
    }

    #[test]
    fn stale_revision_rejected() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.load()?;
        let stale = fixture
            .update(
                99,
                "coding",
                ExecutionIsolationModeDto::Worktree,
                ExecutionApplyPolicyDto::Auto,
                paths(&["docs/**"]),
            )
            .expect_err("stale policy revision must fail");
        assert_validation(&stale, "expectedRevision");

        let stale_restore = restore_policy_defaults(
            &fixture.db,
            &fixture.skill_store,
            RestorePolicyDefaultsRequest {
                workspace_path: fixture.workspace_path.clone(),
                expected_revision: 99,
                expected_stage_workflow_revision: 1,
            },
        )
        .expect_err("stale policy revision must fail restore");
        assert_validation(&stale_restore, "expectedRevision");

        let after = fixture.load()?;
        assert_eq!(after.revision, 1);
        Ok(())
    }

    #[test]
    fn stale_stage_workflow_revision_rejected() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.load()?;
        let stale = update_stage_policy(
            &fixture.db,
            &fixture.skill_store,
            UpdateStagePolicyRequest {
                workspace_path: fixture.workspace_path.clone(),
                expected_revision: 1,
                expected_stage_workflow_revision: 99,
                stage_id: "coding".to_owned(),
                mode: ExecutionIsolationModeDto::Worktree,
                apply_policy: ExecutionApplyPolicyDto::Auto,
                allowed_output_paths: paths(&["docs/**"]),
            },
        )
        .expect_err("stale stage workflow revision must fail");
        assert_validation(&stale, "expectedStageWorkflowRevision");

        let stale_restore = restore_policy_defaults(
            &fixture.db,
            &fixture.skill_store,
            RestorePolicyDefaultsRequest {
                workspace_path: fixture.workspace_path.clone(),
                expected_revision: 1,
                expected_stage_workflow_revision: 99,
            },
        )
        .expect_err("stale stage workflow revision must fail restore");
        assert_validation(&stale_restore, "expectedStageWorkflowRevision");

        let after = fixture.load()?;
        assert_eq!(after.revision, 1);
        Ok(())
    }

    #[test]
    fn restore_defaults_resets_and_bumps_once() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.load()?;
        let changed = fixture.update(
            1,
            "coding",
            ExecutionIsolationModeDto::Worktree,
            ExecutionApplyPolicyDto::Auto,
            paths(&["docs/**"]),
        )?;
        assert_eq!(changed.revision, 2);

        let restored = fixture.restore(2)?;
        assert_eq!(restored.revision, 3);
        let coding = restored
            .stages
            .iter()
            .find(|stage| stage.stage_id == "coding")
            .expect("coding stage");
        assert_eq!(coding.mode, ExecutionIsolationModeDto::Worktree);
        assert_eq!(coding.apply_policy, ExecutionApplyPolicyDto::Explicit);
        assert_eq!(coding.allowed_output_paths, paths(&["src/**", "tests/**"]));

        let restore_no_op = fixture.restore(3)?;
        assert_eq!(restore_no_op.revision, 3, "identical defaults are a no-op");
        Ok(())
    }

    #[test]
    fn missing_stage_rejected() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.load()?;
        let missing = fixture
            .update(
                1,
                "ghost",
                ExecutionIsolationModeDto::Worktree,
                ExecutionApplyPolicyDto::Auto,
                paths(&["docs/**"]),
            )
            .expect_err("missing stage must fail");
        assert_not_found(&missing, "execution_policy_stage");
        Ok(())
    }

    #[test]
    fn persisted_state_survives_db_reopen() -> Result<()> {
        let root = tempfile::tempdir()?;
        let data_dir = root.path().join("data");
        let workspace_dir = root.path().join("workspace");
        std::fs::create_dir_all(&workspace_dir)?;
        let workspace_path = workspace_dir.to_string_lossy().to_string();
        {
            let db = AppDatabase::open_at(data_dir.clone())?;
            crate::services::provider_model_settings::store::seed_provider_fixture(&db)?;
            let skill_store = SkillLibraryStore::new(db.data_dir());
            skill_store.initialize()?;
            update_stage_policy(
                &db,
                &skill_store,
                UpdateStagePolicyRequest {
                    workspace_path: workspace_path.clone(),
                    expected_revision: 1,
                    expected_stage_workflow_revision: 1,
                    stage_id: "coding".to_owned(),
                    mode: ExecutionIsolationModeDto::Worktree,
                    apply_policy: ExecutionApplyPolicyDto::Auto,
                    allowed_output_paths: paths(&["docs/**"]),
                },
            )?;
        }

        let reopened = AppDatabase::open_at(data_dir)?;
        let skill_store = SkillLibraryStore::new(reopened.data_dir());
        skill_store.initialize()?;
        let snapshot = load_policy(&reopened, &skill_store, &workspace_path)?;
        assert_eq!(snapshot.revision, 2);
        let coding = snapshot
            .stages
            .iter()
            .find(|stage| stage.stage_id == "coding")
            .expect("coding stage");
        assert_eq!(coding.apply_policy, ExecutionApplyPolicyDto::Auto);
        assert_eq!(coding.allowed_output_paths, paths(&["docs/**"]));
        Ok(())
    }

    #[test]
    fn per_workspace_state_is_isolated() -> Result<()> {
        let fixture = Fixture::new()?;
        let first = fixture.load()?;
        assert_eq!(first.revision, 1);

        // A second workspace under the same DB seeds independently.
        let second_dir = fixture._root.path().join("workspace-2");
        std::fs::create_dir_all(&second_dir)?;
        let second_path = second_dir.to_string_lossy().to_string();
        let second = load_policy(&fixture.db, &fixture.skill_store, &second_path)?;
        assert_eq!(second.revision, 1);
        assert_eq!(second.workspace_path, second_path);

        update_stage_policy(
            &fixture.db,
            &fixture.skill_store,
            UpdateStagePolicyRequest {
                workspace_path: second_path.clone(),
                expected_revision: 1,
                expected_stage_workflow_revision: 1,
                stage_id: "coding".to_owned(),
                mode: ExecutionIsolationModeDto::Worktree,
                apply_policy: ExecutionApplyPolicyDto::Auto,
                allowed_output_paths: paths(&["docs/**"]),
            },
        )?;
        let first_after = fixture.load()?;
        assert_eq!(first_after.revision, 1, "other workspace is untouched");
        let coding = first_after
            .stages
            .iter()
            .find(|stage| stage.stage_id == "coding")
            .expect("coding stage");
        assert_eq!(coding.apply_policy, ExecutionApplyPolicyDto::Explicit);
        assert_eq!(coding.allowed_output_paths, paths(&["src/**", "tests/**"]));
        Ok(())
    }

    #[test]
    fn snapshot_uses_camel_case_wire_shape() -> Result<()> {
        let fixture = Fixture::new()?;
        let snapshot = fixture.load()?;
        let wire = serde_json::to_value(&snapshot)?;
        assert_eq!(wire["revision"], 1);
        assert_eq!(wire["stageWorkflowRevision"], 1);
        assert_eq!(wire["capabilities"]["configuration"], "simulated");
        assert_eq!(wire["capabilities"]["execution"], "unavailable");
        assert_eq!(wire["capabilities"]["worktrees"], "unavailable");
        assert_eq!(wire["capabilities"]["apply"], "unavailable");
        assert_eq!(wire["capabilities"]["persistence"], "config");
        assert_eq!(wire["capabilities"]["scope"], "workspace");
        assert_eq!(wire["stages"][2]["stageId"], "coding");
        assert_eq!(wire["stages"][2]["mode"], "worktree");
        assert_eq!(wire["stages"][2]["applyPolicy"], "explicit");
        assert_eq!(
            wire["stages"][2]["allowedOutputPaths"],
            json!(["src/**", "tests/**"])
        );
        assert_eq!(wire["stages"][2]["stageLabel"], "Coding");
        assert_eq!(wire["stages"][2]["stageEnabled"], true);
        assert!(wire.get("stage_workflow_revision").is_none());
        Ok(())
    }

    #[test]
    fn update_request_decodes_camel_case() -> Result<()> {
        let decoded: UpdateStagePolicyRequest = serde_json::from_value(json!({
            "workspacePath": "E:/repo",
            "expectedRevision": 3,
            "expectedStageWorkflowRevision": 2,
            "stageId": "coding",
            "mode": "worktree",
            "applyPolicy": "auto",
            "allowedOutputPaths": ["src/**"]
        }))?;
        assert_eq!(decoded.workspace_path, "E:/repo");
        assert_eq!(decoded.expected_revision, 3);
        assert_eq!(decoded.expected_stage_workflow_revision, 2);
        assert_eq!(decoded.stage_id, "coding");
        assert_eq!(decoded.mode, ExecutionIsolationModeDto::Worktree);
        assert_eq!(decoded.apply_policy, ExecutionApplyPolicyDto::Auto);
        assert_eq!(decoded.allowed_output_paths, paths(&["src/**"]));

        let restore: RestorePolicyDefaultsRequest = serde_json::from_value(json!({
            "workspacePath": "E:/repo",
            "expectedRevision": 3,
            "expectedStageWorkflowRevision": 2
        }))?;
        assert_eq!(restore.expected_revision, 3);

        let load_request = LoadExecutionPolicyRequest {
            workspace_path: "E:/repo".to_owned(),
        };
        assert_eq!(load_request.workspace_path, "E:/repo");
        Ok(())
    }
