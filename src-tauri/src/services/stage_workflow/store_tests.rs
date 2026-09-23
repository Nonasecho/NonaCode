//! Unit tests for `store.rs`, split out of that file (#11). //! //! Declared from the production file via `#[path]`, so `super` is still the same module //! and the `use super::*` in here resolves exactly as it did inline. //! //! The body is intentionally left at its original indentation: re-indenting a module body //! also re-indents the contents of any raw string literal in it, which silently changes //! fixture data (one transcript fixture lost its 12-space JSON indent that way).

    use anyhow::{Error, Result};
    use serde_json::json;
    use tempfile::TempDir;

    use super::{load_workflow, mutate_workflow, restore_defaults, StageWorkflowStore};
    use crate::{
        db::AppDatabase,
        services::{
            error::ServiceError,
            skill_library::store::SkillLibraryStore,
            stage_workflow::{
                LoadStageWorkflowRequest, RestoreStageWorkflowDefaultsRequest, StageDefinitionDto,
                StageWorkflowMutationDto, StageWorkflowSnapshotDto,
            },
        },
    };

    struct Fixture {
        _root: TempDir,
        db: AppDatabase,
        skill_store: SkillLibraryStore,
        _store: StageWorkflowStore,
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
                _store: StageWorkflowStore::new(),
                workspace_path: workspace_path.to_string_lossy().to_string(),
            })
        }

        fn load(&self) -> Result<StageWorkflowSnapshotDto> {
            load_workflow(&self.db, &self.skill_store, &self.workspace_path)
        }

        fn mutate(&self, mutation: StageWorkflowMutationDto) -> Result<StageWorkflowSnapshotDto> {
            mutate_workflow(&self.db, &self.skill_store, mutation)
        }

        fn restore(&self, revision: i64) -> Result<StageWorkflowSnapshotDto> {
            restore_defaults(
                &self.db,
                &self.skill_store,
                RestoreStageWorkflowDefaultsRequest {
                    workspace_path: self.workspace_path.clone(),
                    expected_revision: revision,
                    expected_model_catalog_revision: 1,
                    expected_skill_catalog_revision: 1,
                },
            )
        }
    }

    fn stage_ids(snapshot: &StageWorkflowSnapshotDto) -> Vec<&str> {
        snapshot
            .stages
            .iter()
            .map(|stage| stage.id.as_str())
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
    fn load_seeds_default_workflow_on_first_access() -> Result<()> {
        let fixture = Fixture::new()?;
        let snapshot = fixture.load()?;
        assert_eq!(snapshot.revision, 1);
        assert_eq!(
            stage_ids(&snapshot),
            vec!["design", "research", "coding", "audit"]
        );
        let design = snapshot
            .stages
            .iter()
            .find(|stage| stage.id == "design")
            .expect("design stage");
        assert!(design.enabled);
        assert!(design.required);
        assert_eq!(design.effective_model_id, snapshot.default_model_id);
        assert_eq!(design.model_binding_status, "available");
        assert!(!snapshot.available_models.is_empty());

        let audit = snapshot
            .stages
            .iter()
            .find(|stage| stage.id == "audit")
            .expect("audit stage");
        assert!(!audit.enabled);
        assert!(!audit.required);
        Ok(())
    }

    #[test]
    fn create_stage_appends_and_bumps_revision() -> Result<()> {
        let fixture = Fixture::new()?;
        let created = fixture.mutate(StageWorkflowMutationDto::CreateStage {
            workspace_path: fixture.workspace_path.clone(),
            expected_revision: 1,
            expected_model_catalog_revision: 1,
            expected_skill_catalog_revision: 1,
            stage: StageDefinitionDto {
                id: "review".to_owned(),
                enabled: true,
                required: false,
                label: "Review".to_owned(),
                description: "Final review.".to_owned(),
                preferred_model_id: "claude-sonnet".to_owned(),
                skill_ids: Vec::new(),
            },
        })?;
        assert_eq!(created.revision, 2);
        assert_eq!(
            stage_ids(&created),
            vec!["design", "research", "coding", "audit", "review"]
        );
        Ok(())
    }

    #[test]
    fn update_stage_changes_fields() -> Result<()> {
        let fixture = Fixture::new()?;
        let updated = fixture.mutate(StageWorkflowMutationDto::UpdateStage {
            workspace_path: fixture.workspace_path.clone(),
            expected_revision: 1,
            expected_model_catalog_revision: 1,
            expected_skill_catalog_revision: 1,
            stage_id: "design".to_owned(),
            label: "Plan".to_owned(),
            description: "Updated plan.".to_owned(),
            preferred_model_id: "gemini-pro".to_owned(),
            skill_ids: Vec::new(),
        })?;
        assert_eq!(updated.revision, 2);
        let design = updated
            .stages
            .iter()
            .find(|stage| stage.id == "design")
            .expect("design stage");
        assert_eq!(design.label, "Plan");
        assert_eq!(design.description, "Updated plan.");
        assert_eq!(design.preferred_model_id, "gemini-pro");
        Ok(())
    }

    #[test]
    fn remove_stage_deletes() -> Result<()> {
        let fixture = Fixture::new()?;
        let removed = fixture.mutate(StageWorkflowMutationDto::RemoveStage {
            workspace_path: fixture.workspace_path.clone(),
            expected_revision: 1,
            expected_model_catalog_revision: 1,
            expected_skill_catalog_revision: 1,
            stage_id: "research".to_owned(),
        })?;
        assert_eq!(removed.revision, 2);
        assert!(!stage_ids(&removed).contains(&"research"));
        Ok(())
    }

    #[test]
    fn toggle_and_set_required() -> Result<()> {
        let fixture = Fixture::new()?;
        let toggled = fixture.mutate(StageWorkflowMutationDto::ToggleStage {
            workspace_path: fixture.workspace_path.clone(),
            expected_revision: 1,
            expected_model_catalog_revision: 1,
            expected_skill_catalog_revision: 1,
            stage_id: "audit".to_owned(),
            enabled: true,
        })?;
        assert_eq!(toggled.revision, 2);
        let audit = toggled
            .stages
            .iter()
            .find(|stage| stage.id == "audit")
            .expect("audit stage");
        assert!(audit.enabled);

        let required = fixture.mutate(StageWorkflowMutationDto::SetStageRequired {
            workspace_path: fixture.workspace_path.clone(),
            expected_revision: 2,
            expected_model_catalog_revision: 1,
            expected_skill_catalog_revision: 1,
            stage_id: "research".to_owned(),
            required: true,
        })?;
        assert_eq!(required.revision, 3);
        let research = required
            .stages
            .iter()
            .find(|stage| stage.id == "research")
            .expect("research stage");
        assert!(research.required);
        Ok(())
    }

    #[test]
    fn reorder_stage_moves_position() -> Result<()> {
        let fixture = Fixture::new()?;
        let reordered = fixture.mutate(StageWorkflowMutationDto::ReorderStage {
            workspace_path: fixture.workspace_path.clone(),
            expected_revision: 1,
            expected_model_catalog_revision: 1,
            expected_skill_catalog_revision: 1,
            stage_id: "coding".to_owned(),
            target_index: 0,
        })?;
        assert_eq!(reordered.revision, 2);
        assert_eq!(
            stage_ids(&reordered),
            vec!["coding", "design", "research", "audit"]
        );

        let clamped = fixture.mutate(StageWorkflowMutationDto::ReorderStage {
            workspace_path: fixture.workspace_path.clone(),
            expected_revision: 2,
            expected_model_catalog_revision: 1,
            expected_skill_catalog_revision: 1,
            stage_id: "coding".to_owned(),
            target_index: 31,
        })?;
        assert_eq!(clamped.revision, 3);
        assert_eq!(
            clamped.stages.last().map(|stage| stage.id.as_str()),
            Some("coding")
        );
        Ok(())
    }

    #[test]
    fn no_op_mutation_does_not_bump_revision() -> Result<()> {
        let fixture = Fixture::new()?;
        let initial = fixture.load()?;
        let no_op = fixture.mutate(StageWorkflowMutationDto::ToggleStage {
            workspace_path: fixture.workspace_path.clone(),
            expected_revision: 1,
            expected_model_catalog_revision: 1,
            expected_skill_catalog_revision: 1,
            stage_id: "design".to_owned(),
            enabled: true,
        })?;
        assert_eq!(no_op.revision, 1);
        assert_eq!(no_op.stages.len(), initial.stages.len());

        let still_no_op = fixture
            .mutate(StageWorkflowMutationDto::UpdateStage {
                workspace_path: fixture.workspace_path.clone(),
                expected_revision: 1,
                expected_model_catalog_revision: 1,
                expected_skill_catalog_revision: 1,
                stage_id: "design".to_owned(),
                label: "Design".to_owned(),
                description: "Shape the implementation boundary before code changes begin."
                    .to_owned(),
                preferred_model_id: initial.default_model_id.clone(),
                skill_ids: Vec::new(),
            })
            .expect("identical update is a semantic no-op");
        assert_eq!(still_no_op.revision, 1);
        Ok(())
    }

    #[test]
    fn stale_revision_rejected() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.load()?;
        let stale = fixture
            .mutate(StageWorkflowMutationDto::RemoveStage {
                workspace_path: fixture.workspace_path.clone(),
                expected_revision: 99,
                expected_model_catalog_revision: 1,
                expected_skill_catalog_revision: 1,
                stage_id: "research".to_owned(),
            })
            .expect_err("stale workflow revision must fail");
        assert_validation(&stale, "expectedRevision");

        let stale_models = fixture
            .mutate(StageWorkflowMutationDto::RemoveStage {
                workspace_path: fixture.workspace_path.clone(),
                expected_revision: 1,
                expected_model_catalog_revision: 99,
                expected_skill_catalog_revision: 1,
                stage_id: "research".to_owned(),
            })
            .expect_err("stale model catalog revision must fail");
        assert_validation(&stale_models, "expectedModelCatalogRevision");

        let stale_skills = fixture
            .mutate(StageWorkflowMutationDto::RemoveStage {
                workspace_path: fixture.workspace_path.clone(),
                expected_revision: 1,
                expected_model_catalog_revision: 1,
                expected_skill_catalog_revision: 99,
                stage_id: "research".to_owned(),
            })
            .expect_err("stale skill catalog revision must fail");
        assert_validation(&stale_skills, "expectedSkillCatalogRevision");

        let after = fixture.load()?;
        assert_eq!(after.revision, 1);
        assert_eq!(stage_ids(&after).len(), 4);
        Ok(())
    }

    #[test]
    fn restore_defaults_resets_to_four_stages() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.mutate(StageWorkflowMutationDto::CreateStage {
            workspace_path: fixture.workspace_path.clone(),
            expected_revision: 1,
            expected_model_catalog_revision: 1,
            expected_skill_catalog_revision: 1,
            stage: StageDefinitionDto {
                id: "extra".to_owned(),
                enabled: true,
                required: false,
                label: "Extra".to_owned(),
                description: "Extra stage.".to_owned(),
                preferred_model_id: "claude-sonnet".to_owned(),
                skill_ids: Vec::new(),
            },
        })?;
        let restored = fixture.restore(2)?;
        assert_eq!(restored.revision, 3);
        assert_eq!(
            stage_ids(&restored),
            vec!["design", "research", "coding", "audit"]
        );

        let restore_no_op = fixture.restore(3)?;
        assert_eq!(restore_no_op.revision, 3, "identical defaults are a no-op");
        Ok(())
    }

    #[test]
    fn invalid_model_reference_rejected() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.load()?;
        let invalid = fixture
            .mutate(StageWorkflowMutationDto::CreateStage {
                workspace_path: fixture.workspace_path.clone(),
                expected_revision: 1,
                expected_model_catalog_revision: 1,
                expected_skill_catalog_revision: 1,
                stage: StageDefinitionDto {
                    id: "bad-model".to_owned(),
                    enabled: true,
                    required: false,
                    label: "Bad".to_owned(),
                    description: "Bad model.".to_owned(),
                    preferred_model_id: "does-not-exist".to_owned(),
                    skill_ids: Vec::new(),
                },
            })
            .expect_err("missing preferred model must fail reference check");
        assert_validation(&invalid, "preferredModelId");
        Ok(())
    }

    #[test]
    fn invalid_skill_reference_rejected() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.load()?;
        let invalid = fixture
            .mutate(StageWorkflowMutationDto::CreateStage {
                workspace_path: fixture.workspace_path.clone(),
                expected_revision: 1,
                expected_model_catalog_revision: 1,
                expected_skill_catalog_revision: 1,
                stage: StageDefinitionDto {
                    id: "bad-skill".to_owned(),
                    enabled: true,
                    required: false,
                    label: "Bad".to_owned(),
                    description: "Bad skill.".to_owned(),
                    preferred_model_id: "claude-sonnet".to_owned(),
                    skill_ids: vec!["ghost-skill".to_owned()],
                },
            })
            .expect_err("missing skill must fail reference check");
        assert_validation(&invalid, "skillIds");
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
            mutate_workflow(
                &db,
                &skill_store,
                StageWorkflowMutationDto::CreateStage {
                    workspace_path: workspace_path.clone(),
                    expected_revision: 1,
                    expected_model_catalog_revision: 1,
                    expected_skill_catalog_revision: 1,
                    stage: StageDefinitionDto {
                        id: "qa".to_owned(),
                        enabled: true,
                        required: false,
                        label: "QA".to_owned(),
                        description: "QA stage.".to_owned(),
                        preferred_model_id: "claude-sonnet".to_owned(),
                        skill_ids: Vec::new(),
                    },
                },
            )?;
        }

        let reopened = AppDatabase::open_at(data_dir)?;
        let skill_store = SkillLibraryStore::new(reopened.data_dir());
        skill_store.initialize()?;
        let snapshot = load_workflow(&reopened, &skill_store, &workspace_path)?;
        assert_eq!(snapshot.revision, 2);
        assert!(stage_ids(&snapshot).contains(&"qa"));
        Ok(())
    }

    #[test]
    fn missing_stage_target_is_not_found() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.load()?;
        let missing = fixture
            .mutate(StageWorkflowMutationDto::RemoveStage {
                workspace_path: fixture.workspace_path.clone(),
                expected_revision: 1,
                expected_model_catalog_revision: 1,
                expected_skill_catalog_revision: 1,
                stage_id: "ghost".to_owned(),
            })
            .expect_err("missing stage must fail");
        assert_not_found(&missing, "stage_workflow_stage");
        Ok(())
    }

    #[test]
    fn duplicate_stage_id_rejected() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.load()?;
        let duplicate = fixture
            .mutate(StageWorkflowMutationDto::CreateStage {
                workspace_path: fixture.workspace_path.clone(),
                expected_revision: 1,
                expected_model_catalog_revision: 1,
                expected_skill_catalog_revision: 1,
                stage: StageDefinitionDto {
                    id: "design".to_owned(),
                    enabled: true,
                    required: false,
                    label: "Duplicate".to_owned(),
                    description: "Duplicate stage.".to_owned(),
                    preferred_model_id: "claude-sonnet".to_owned(),
                    skill_ids: Vec::new(),
                },
            })
            .expect_err("duplicate stage id must fail");
        assert_validation(&duplicate, "stageId");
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
        let second = load_workflow(&fixture.db, &fixture.skill_store, &second_path)?;
        assert_eq!(second.revision, 1);
        assert_eq!(second.workspace_path, second_path);

        mutate_workflow(
            &fixture.db,
            &fixture.skill_store,
            StageWorkflowMutationDto::RemoveStage {
                workspace_path: second_path.clone(),
                expected_revision: 1,
                expected_model_catalog_revision: 1,
                expected_skill_catalog_revision: 1,
                stage_id: "design".to_owned(),
            },
        )?;
        let first_after = fixture.load()?;
        assert_eq!(first_after.revision, 1, "other workspace is untouched");
        assert_eq!(stage_ids(&first_after).len(), 4);
        Ok(())
    }

    #[test]
    fn mutation_input_decodes_camel_case_and_kebab_actions() -> Result<()> {
        let decoded: StageWorkflowMutationDto = serde_json::from_value(json!({
            "action": "toggle-stage",
            "workspacePath": "E:/repo",
            "expectedRevision": 1,
            "expectedModelCatalogRevision": 1,
            "expectedSkillCatalogRevision": 1,
            "stageId": "design",
            "enabled": false
        }))?;
        match decoded {
            StageWorkflowMutationDto::ToggleStage {
                stage_id, enabled, ..
            } => {
                assert_eq!(stage_id, "design");
                assert!(!enabled);
            }
            other => panic!("expected ToggleStage, got {other:?}"),
        }

        let create: StageWorkflowMutationDto = serde_json::from_value(json!({
            "action": "create-stage",
            "workspacePath": "E:/repo",
            "expectedRevision": 1,
            "expectedModelCatalogRevision": 1,
            "expectedSkillCatalogRevision": 1,
            "stage": {
                "id": "design",
                "enabled": true,
                "required": true,
                "label": "Design",
                "description": "",
                "preferredModelId": "claude-sonnet",
                "skillIds": []
            }
        }))?;
        assert!(matches!(
            create,
            StageWorkflowMutationDto::CreateStage { .. }
        ));
        Ok(())
    }

    #[test]
    fn snapshot_uses_camel_case_wire_shape() -> Result<()> {
        let fixture = Fixture::new()?;
        let snapshot = fixture.load()?;
        let wire = serde_json::to_value(&snapshot)?;
        assert_eq!(wire["modelCatalogRevision"], 1);
        assert_eq!(wire["skillCatalogRevision"], 1);
        assert_eq!(wire["capabilities"]["configuration"], "simulated");
        assert_eq!(wire["capabilities"]["skillBinding"], "simulated");
        assert_eq!(wire["capabilities"]["execution"], "unavailable");
        assert_eq!(wire["capabilities"]["persistence"], "config");
        assert_eq!(wire["capabilities"]["scope"], "workspace");
        assert_eq!(
            wire["stages"][0]["preferredModelId"],
            snapshot.default_model_id
        );
        assert!(wire.get("model_catalog_revision").is_none());
        Ok(())
    }

    #[test]
    fn utf16_label_limit_matches_typescript() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.load()?;
        let oversized = fixture
            .mutate(StageWorkflowMutationDto::CreateStage {
                workspace_path: fixture.workspace_path.clone(),
                expected_revision: 1,
                expected_model_catalog_revision: 1,
                expected_skill_catalog_revision: 1,
                stage: StageDefinitionDto {
                    id: "utf16".to_owned(),
                    enabled: true,
                    required: false,
                    label: "\u{1F600}".repeat(41),
                    description: "UTF-16 bound.".to_owned(),
                    preferred_model_id: "claude-sonnet".to_owned(),
                    skill_ids: Vec::new(),
                },
            })
            .expect_err("UTF-16 label limit must match JavaScript");
        assert_validation(&oversized, "label");
        Ok(())
    }

    #[test]
    fn load_request_carries_workspace_path() -> Result<()> {
        let fixture = Fixture::new()?;
        let request = LoadStageWorkflowRequest {
            workspace_path: fixture.workspace_path.clone(),
        };
        assert_eq!(request.workspace_path, fixture.workspace_path);
        Ok(())
    }
