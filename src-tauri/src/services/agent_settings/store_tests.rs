//! Unit tests for `store.rs`, split out of that file (#11). //! //! Declared from the production file via `#[path]`, so `super` is still the same module //! and the `use super::*` in here resolves exactly as it did inline. //! //! The body is intentionally left at its original indentation: re-indenting a module body //! also re-indents the contents of any raw string literal in it, which silently changes //! fixture data (one transcript fixture lost its 12-space JSON indent that way).

    use std::path::PathBuf;

    use anyhow::{Error, Result};
    use chrono::{DateTime, SecondsFormat};
    use serde_json::json;
    use tempfile::TempDir;

    use super::{
        load_state, resolve_effective_target_model, AgentSettingsMutationInput, AgentSettingsStore,
        CreateAgentTemplateDraft, DelegationRequestInput, DelegationRoute,
    };
    use crate::{
        db::AppDatabase,
        services::{
            error::ServiceError,
            provider_model_settings::store::{
                ModelRoles, ProviderCredentialState, ProviderDefinition, ProviderModelDefinition,
                ProviderModelMutationInput, ProviderModelSettingsCapabilities,
                ProviderModelSettingsSnapshot, ProviderModelSettingsStore,
            },
        },
    };

    #[test]
    fn loads_seeded_catalog_with_config_capability_and_camel_case_wire_shape() -> Result<()> {
        let fixture = Fixture::new()?;
        let snapshot = fixture.store.load_catalog(&fixture.db)?;

        assert_eq!(snapshot.revision, 1);
        assert_eq!(snapshot.model_catalog_revision, 1);
        assert_eq!(snapshot.capabilities.catalog, "simulated");
        assert_eq!(snapshot.capabilities.delegation, "simulated");
        assert_eq!(snapshot.capabilities.execution, "unavailable");
        assert_eq!(snapshot.capabilities.persistence, "config");
        assert_eq!(snapshot.default_orchestrator_id, "orchestrator-main");
        assert_eq!(snapshot.default_model_id, "claude-sonnet");
        assert_eq!(
            template_ids(&snapshot),
            vec![
                "orchestrator-main",
                "research-specialist",
                "implementation-specialist",
                "review-specialist",
                "release-notes-specialist",
            ]
        );
        assert_eq!(
            route_ids(&snapshot),
            vec!["route-research", "route-implementation", "route-review"]
        );
        assert!(snapshot
            .available_models
            .iter()
            .any(|model| model.id == "claude-sonnet" && model.provider_id == "anthropic"));
        assert!(snapshot.templates.iter().all(|template| {
            template.model_binding_status == "available"
                && template.effective_model_id == template.preferred_model_id
        }));

        let wire = serde_json::to_value(&snapshot)?;
        assert_eq!(wire["modelCatalogRevision"], 1);
        assert_eq!(wire["defaultOrchestratorId"], "orchestrator-main");
        assert_eq!(wire["availableModels"][0]["providerId"], "anthropic");
        assert!(wire.get("model_catalog_revision").is_none());
        Ok(())
    }

    #[test]
    fn applies_all_nine_mutation_actions_with_one_revision_per_real_change() -> Result<()> {
        let fixture = Fixture::new()?;
        let created = fixture.store.mutate_catalog(
            &fixture.db,
            AgentSettingsMutationInput::CreateTemplate {
                expected_revision: 1,
                expected_model_catalog_revision: 1,
                template: CreateAgentTemplateDraft {
                    id: "backup-orchestrator".to_owned(),
                    kind: "orchestrator".to_owned(),
                    enabled: true,
                    display_name: "Backup Orchestrator".to_owned(),
                    role: "Coordinates fallback work".to_owned(),
                    description: "Custom coordinator".to_owned(),
                    instructions: "Coordinate only explicitly assigned work.".to_owned(),
                    preferred_model_id: "claude-sonnet".to_owned(),
                },
            },
        )?;
        assert_eq!(created.revision, 2);
        assert_eq!(
            created.templates.last().map(|item| item.origin.as_str()),
            Some("custom")
        );

        let updated = fixture.store.mutate_catalog(
            &fixture.db,
            AgentSettingsMutationInput::UpdateTemplate {
                expected_revision: 2,
                expected_model_catalog_revision: 1,
                template_id: "backup-orchestrator".to_owned(),
                display_name: "Backup Coordinator".to_owned(),
                role: "Coordinates reviewed fallback work".to_owned(),
                description: String::new(),
                instructions: "Coordinate reviewed work only.".to_owned(),
                preferred_model_id: "gpt-5-codex".to_owned(),
            },
        )?;
        assert_eq!(updated.revision, 3);
        let updated_template = updated
            .templates
            .iter()
            .find(|item| item.id == "backup-orchestrator")
            .expect("updated template");
        assert_eq!(updated_template.kind, "orchestrator");
        assert_eq!(updated_template.origin, "custom");
        assert!(updated_template.enabled);

        let disabled = fixture.store.mutate_catalog(
            &fixture.db,
            AgentSettingsMutationInput::SetTemplateEnabled {
                expected_revision: 3,
                expected_model_catalog_revision: 1,
                template_id: "backup-orchestrator".to_owned(),
                enabled: false,
            },
        )?;
        assert_eq!(disabled.revision, 4);
        let enabled = fixture.store.mutate_catalog(
            &fixture.db,
            AgentSettingsMutationInput::SetTemplateEnabled {
                expected_revision: 4,
                expected_model_catalog_revision: 1,
                template_id: "backup-orchestrator".to_owned(),
                enabled: true,
            },
        )?;
        assert_eq!(enabled.revision, 5);

        let selected = fixture.store.mutate_catalog(
            &fixture.db,
            AgentSettingsMutationInput::SetDefaultOrchestrator {
                expected_revision: 5,
                expected_model_catalog_revision: 1,
                template_id: "backup-orchestrator".to_owned(),
            },
        )?;
        assert_eq!(selected.revision, 6);
        assert_eq!(selected.default_orchestrator_id, "backup-orchestrator");

        let with_route = fixture.store.mutate_catalog(
            &fixture.db,
            AgentSettingsMutationInput::CreateRoute {
                expected_revision: 6,
                expected_model_catalog_revision: 1,
                route: DelegationRoute {
                    id: "route-backup-release".to_owned(),
                    label: "Release notes handoff".to_owned(),
                    enabled: true,
                    source_agent_id: "backup-orchestrator".to_owned(),
                    target_agent_id: "release-notes-specialist".to_owned(),
                    trigger_policy: "confirm".to_owned(),
                },
            },
        )?;
        assert_eq!(with_route.revision, 7);

        let updated_route = fixture.store.mutate_catalog(
            &fixture.db,
            AgentSettingsMutationInput::UpdateRoute {
                expected_revision: 7,
                expected_model_catalog_revision: 1,
                route_id: "route-backup-release".to_owned(),
                label: "Review handoff".to_owned(),
                source_agent_id: "backup-orchestrator".to_owned(),
                target_agent_id: "review-specialist".to_owned(),
                trigger_policy: "explicit".to_owned(),
            },
        )?;
        assert_eq!(updated_route.revision, 8);
        let route = updated_route
            .routes
            .iter()
            .find(|item| item.id == "route-backup-release")
            .expect("updated route");
        assert!(route.enabled, "update preserves enabled state");
        assert_eq!(route.target_agent_id, "review-specialist");

        let disabled_route = fixture.store.mutate_catalog(
            &fixture.db,
            AgentSettingsMutationInput::SetRouteEnabled {
                expected_revision: 8,
                expected_model_catalog_revision: 1,
                route_id: "route-backup-release".to_owned(),
                enabled: false,
            },
        )?;
        assert_eq!(disabled_route.revision, 9);
        let without_route = fixture.store.mutate_catalog(
            &fixture.db,
            AgentSettingsMutationInput::RemoveRoute {
                expected_revision: 9,
                expected_model_catalog_revision: 1,
                route_id: "route-backup-release".to_owned(),
            },
        )?;
        assert_eq!(without_route.revision, 10);
        let without_template = fixture.store.mutate_catalog(
            &fixture.db,
            AgentSettingsMutationInput::RemoveTemplate {
                expected_revision: 10,
                expected_model_catalog_revision: 1,
                template_id: "backup-orchestrator".to_owned(),
            },
        )?;
        assert_eq!(without_template.revision, 11);
        assert_eq!(
            without_template.default_orchestrator_id,
            "orchestrator-main"
        );
        assert!(!without_template
            .templates
            .iter()
            .any(|item| item.id == "backup-orchestrator"));
        Ok(())
    }

    #[test]
    fn keeps_semantic_no_op_stable_and_rejects_stale_revisions_without_writes() -> Result<()> {
        let fixture = Fixture::new()?;
        let initial = fixture.store.load_catalog(&fixture.db)?;
        let no_op = fixture.store.mutate_catalog(
            &fixture.db,
            AgentSettingsMutationInput::SetRouteEnabled {
                expected_revision: 1,
                expected_model_catalog_revision: 1,
                route_id: "route-research".to_owned(),
                enabled: true,
            },
        )?;
        assert_eq!(no_op, initial);

        let stale_agent = fixture
            .store
            .mutate_catalog(
                &fixture.db,
                AgentSettingsMutationInput::RemoveRoute {
                    expected_revision: 99,
                    expected_model_catalog_revision: 1,
                    route_id: "route-research".to_owned(),
                },
            )
            .expect_err("stale Agent revision must fail");
        assert_validation(&stale_agent, "expectedRevision");

        let stale_models = fixture
            .store
            .mutate_catalog(
                &fixture.db,
                AgentSettingsMutationInput::RemoveRoute {
                    expected_revision: 1,
                    expected_model_catalog_revision: 99,
                    route_id: "route-research".to_owned(),
                },
            )
            .expect_err("stale Provider revision must fail");
        assert_validation(&stale_models, "expectedModelCatalogRevision");
        assert_eq!(fixture.store.load_catalog(&fixture.db)?, initial);
        Ok(())
    }

    #[test]
    fn rejects_missing_resources_and_invalid_invariants_atomically() -> Result<()> {
        let fixture = Fixture::new()?;
        let initial = fixture.store.load_catalog(&fixture.db)?;

        let missing_template = fixture
            .store
            .mutate_catalog(
                &fixture.db,
                AgentSettingsMutationInput::UpdateTemplate {
                    expected_revision: 1,
                    expected_model_catalog_revision: 1,
                    template_id: "missing-template".to_owned(),
                    display_name: "Missing".to_owned(),
                    role: "Missing role".to_owned(),
                    description: String::new(),
                    instructions: "Missing instructions".to_owned(),
                    preferred_model_id: "claude-sonnet".to_owned(),
                },
            )
            .expect_err("direct missing template must fail");
        assert_not_found(&missing_template, "agent_template");

        let missing_route = fixture
            .store
            .mutate_catalog(
                &fixture.db,
                AgentSettingsMutationInput::RemoveRoute {
                    expected_revision: 1,
                    expected_model_catalog_revision: 1,
                    route_id: "missing-route".to_owned(),
                },
            )
            .expect_err("direct missing route must fail");
        assert_not_found(&missing_route, "delegation_route");

        let built_in = fixture
            .store
            .mutate_catalog(
                &fixture.db,
                AgentSettingsMutationInput::RemoveTemplate {
                    expected_revision: 1,
                    expected_model_catalog_revision: 1,
                    template_id: "research-specialist".to_owned(),
                },
            )
            .expect_err("built-in template removal must fail");
        assert_validation(&built_in, "templateId");

        let last_orchestrator = fixture
            .store
            .mutate_catalog(
                &fixture.db,
                AgentSettingsMutationInput::SetTemplateEnabled {
                    expected_revision: 1,
                    expected_model_catalog_revision: 1,
                    template_id: "orchestrator-main".to_owned(),
                    enabled: false,
                },
            )
            .expect_err("last enabled orchestrator must remain");
        assert_validation(&last_orchestrator, "defaultOrchestratorId");

        let unavailable_model = fixture
            .store
            .mutate_catalog(
                &fixture.db,
                AgentSettingsMutationInput::CreateTemplate {
                    expected_revision: 1,
                    expected_model_catalog_revision: 1,
                    template: CreateAgentTemplateDraft {
                        id: "model-less-specialist".to_owned(),
                        kind: "subagent".to_owned(),
                        enabled: true,
                        display_name: "Model-less Specialist".to_owned(),
                        role: "Tests model validation".to_owned(),
                        description: String::new(),
                        instructions: "Do not run.".to_owned(),
                        preferred_model_id: "missing-model".to_owned(),
                    },
                },
            )
            .expect_err("new preferred model must be available");
        assert_validation(&unavailable_model, "preferredModelId");

        for input in [
            AgentSettingsMutationInput::CreateRoute {
                expected_revision: 1,
                expected_model_catalog_revision: 1,
                route: DelegationRoute {
                    id: "route-missing-endpoint".to_owned(),
                    label: "Missing endpoint".to_owned(),
                    enabled: true,
                    source_agent_id: "orchestrator-main".to_owned(),
                    target_agent_id: "missing-template".to_owned(),
                    trigger_policy: "confirm".to_owned(),
                },
            },
            AgentSettingsMutationInput::CreateRoute {
                expected_revision: 1,
                expected_model_catalog_revision: 1,
                route: DelegationRoute {
                    id: "route-wrong-kind".to_owned(),
                    label: "Wrong kind".to_owned(),
                    enabled: true,
                    source_agent_id: "research-specialist".to_owned(),
                    target_agent_id: "implementation-specialist".to_owned(),
                    trigger_policy: "explicit".to_owned(),
                },
            },
            AgentSettingsMutationInput::CreateRoute {
                expected_revision: 1,
                expected_model_catalog_revision: 1,
                route: DelegationRoute {
                    id: "route-duplicate-pair".to_owned(),
                    label: "Duplicate pair".to_owned(),
                    enabled: true,
                    source_agent_id: "orchestrator-main".to_owned(),
                    target_agent_id: "research-specialist".to_owned(),
                    trigger_policy: "explicit".to_owned(),
                },
            },
            AgentSettingsMutationInput::UpdateRoute {
                expected_revision: 1,
                expected_model_catalog_revision: 1,
                route_id: "route-research".to_owned(),
                label: "Missing endpoint".to_owned(),
                source_agent_id: "orchestrator-main".to_owned(),
                target_agent_id: "missing-template".to_owned(),
                trigger_policy: "confirm".to_owned(),
            },
        ] {
            let error = fixture
                .store
                .mutate_catalog(&fixture.db, input)
                .expect_err("invalid route endpoint/pair must fail");
            assert_validation(&error, "route");
        }

        assert_eq!(fixture.store.load_catalog(&fixture.db)?, initial);
        Ok(())
    }

    #[test]
    fn matches_typescript_utf16_bounds_and_camel_case_mutation_input() -> Result<()> {
        let fixture = Fixture::new()?;
        let oversized_name = fixture
            .store
            .mutate_catalog(
                &fixture.db,
                AgentSettingsMutationInput::CreateTemplate {
                    expected_revision: 1,
                    expected_model_catalog_revision: 1,
                    template: CreateAgentTemplateDraft {
                        id: "utf16-specialist".to_owned(),
                        kind: "subagent".to_owned(),
                        enabled: true,
                        display_name: "😀".repeat(41),
                        role: "Tests UTF-16 bounds".to_owned(),
                        description: String::new(),
                        instructions: "Do not run.".to_owned(),
                        preferred_model_id: "claude-sonnet".to_owned(),
                    },
                },
            )
            .expect_err("UTF-16 code-unit limit must match JavaScript");
        assert_validation(&oversized_name, "displayName");

        let oversized_summary = fixture
            .store
            .test_delegation(
                &fixture.db,
                DelegationRequestInput {
                    expected_revision: 1,
                    expected_model_catalog_revision: 1,
                    route_id: "route-research".to_owned(),
                    task_summary: "😀".repeat(601),
                },
            )
            .expect_err("delegation summary uses UTF-16 bounds");
        assert_validation(&oversized_summary, "taskSummary");

        let decoded: AgentSettingsMutationInput = serde_json::from_value(json!({
            "action": "update-route",
            "expectedRevision": 1,
            "expectedModelCatalogRevision": 1,
            "routeId": "route-research",
            "label": "Research handoff",
            "sourceAgentId": "orchestrator-main",
            "targetAgentId": "research-specialist",
            "triggerPolicy": "confirm"
        }))?;
        assert!(matches!(
            decoded,
            AgentSettingsMutationInput::UpdateRoute {
                expected_revision: 1,
                expected_model_catalog_revision: 1,
                ..
            }
        ));
        Ok(())
    }

    #[test]
    fn persists_values_and_stable_order_after_database_reopen() -> Result<()> {
        let root = tempfile::tempdir()?;
        let data_dir = root.path().join("data");
        {
            let db = AppDatabase::open_at(data_dir.clone())?;
            crate::services::provider_model_settings::store::seed_provider_fixture(&db)?;
            let store = AgentSettingsStore::new();
            store.mutate_catalog(
                &db,
                AgentSettingsMutationInput::CreateTemplate {
                    expected_revision: 1,
                    expected_model_catalog_revision: 1,
                    template: CreateAgentTemplateDraft {
                        id: "qa-specialist".to_owned(),
                        kind: "subagent".to_owned(),
                        enabled: true,
                        display_name: "QA Specialist".to_owned(),
                        role: "Checks persisted behavior".to_owned(),
                        description: "Restart fixture".to_owned(),
                        instructions: "Verify only persisted facts.".to_owned(),
                        preferred_model_id: "claude-sonnet".to_owned(),
                    },
                },
            )?;
            store.mutate_catalog(
                &db,
                AgentSettingsMutationInput::CreateRoute {
                    expected_revision: 2,
                    expected_model_catalog_revision: 1,
                    route: DelegationRoute {
                        id: "route-qa".to_owned(),
                        label: "QA handoff".to_owned(),
                        enabled: true,
                        source_agent_id: "orchestrator-main".to_owned(),
                        target_agent_id: "qa-specialist".to_owned(),
                        trigger_policy: "confirm".to_owned(),
                    },
                },
            )?;
        }

        let reopened = AppDatabase::open_at(data_dir)?;
        let snapshot = AgentSettingsStore::new().load_catalog(&reopened)?;
        assert_eq!(snapshot.revision, 3);
        assert_eq!(
            template_ids(&snapshot),
            vec![
                "orchestrator-main",
                "research-specialist",
                "implementation-specialist",
                "review-specialist",
                "release-notes-specialist",
                "qa-specialist",
            ]
        );
        assert_eq!(
            route_ids(&snapshot),
            vec![
                "route-research",
                "route-implementation",
                "route-review",
                "route-qa",
            ]
        );
        Ok(())
    }

    #[test]
    fn provider_change_projects_fallback_without_agent_revision_and_delegation_is_read_only(
    ) -> Result<()> {
        let fixture = Fixture::new()?;
        let provider_store = ProviderModelSettingsStore::new();
        let provider_snapshot = provider_store.load_settings(&fixture.db)?;
        let gemini = provider_snapshot
            .providers
            .iter()
            .find(|provider| provider.id == "google")
            .and_then(|provider| {
                provider
                    .models
                    .iter()
                    .find(|model| model.id == "gemini-pro")
            })
            .expect("seeded Gemini model");
        // Providers no longer carry an enabled/disabled toggle; disable the
        // preferred Model directly to exercise the same fallback projection.
        provider_store.mutate_settings(
            &fixture.db,
            ProviderModelMutationInput::UpsertModel {
                expected_revision: 1,
                provider_id: "google".to_owned(),
                model: crate::services::provider_model_settings::store::ModelDraft {
                    id: gemini.id.clone(),
                    label: gemini.label.clone(),
                    description: gemini.description.clone(),
                    context_window: gemini.context_window,
                    max_tokens: gemini.max_tokens,
                    temperature: None,
                    top_p: None,
                    enabled: false,
                    protocol: crate::model_protocol_catalog::ModelProtocol::OpenAiCompletions,
                },
            },
        )?;

        let catalog = fixture.store.load_catalog(&fixture.db)?;
        assert_eq!(catalog.revision, 1);
        assert_eq!(catalog.model_catalog_revision, 2);
        let research = catalog
            .templates
            .iter()
            .find(|template| template.id == "research-specialist")
            .expect("research template");
        assert_eq!(research.preferred_model_id, "gemini-pro");
        assert_eq!(research.model_binding_status, "fallback");
        assert_eq!(research.effective_model_id, "claude-sonnet");

        let receipt = fixture.store.test_delegation_with_metadata(
            &fixture.db,
            DelegationRequestInput {
                expected_revision: 1,
                expected_model_catalog_revision: 2,
                route_id: "route-research".to_owned(),
                task_summary: "Collect source-backed evidence".to_owned(),
            },
            "delegation-receipt-00000000-0000-4000-8000-000000000001".to_owned(),
            "2026-07-28T12:34:56.789Z".to_owned(),
        )?;
        assert_eq!(receipt.outcome, "simulated");
        assert!(!receipt.execution_occurred);
        assert_eq!(receipt.agent_revision, 1);
        assert_eq!(receipt.model_catalog_revision, 2);
        assert_eq!(receipt.effective_target_model.id, "claude-sonnet");
        assert_eq!(receipt.task_summary, "Collect source-backed evidence");
        assert_eq!(
            receipt.source.role,
            "Coordinates work and delegates focused tasks"
        );
        assert_eq!(
            receipt.target.role,
            "Collects source-backed technical evidence"
        );

        let after = fixture.store.load_catalog(&fixture.db)?;
        assert_eq!(after, catalog);
        assert_eq!(provider_store.load_settings(&fixture.db)?.revision, 2);
        Ok(())
    }

    #[test]
    fn generated_receipt_metadata_is_canonical_and_delegation_failures_are_classified() -> Result<()>
    {
        let fixture = Fixture::new()?;
        let generated = fixture.store.test_delegation(
            &fixture.db,
            DelegationRequestInput {
                expected_revision: 1,
                expected_model_catalog_revision: 1,
                route_id: "route-research".to_owned(),
                task_summary: "Inspect current behavior".to_owned(),
            },
        )?;
        assert!(generated.id.starts_with("delegation-receipt-"));
        assert_eq!(generated.id.len(), 55);
        let parsed = DateTime::parse_from_rfc3339(&generated.created_at)?;
        assert_eq!(
            parsed.to_utc().to_rfc3339_opts(SecondsFormat::Millis, true),
            generated.created_at
        );

        let missing = fixture
            .store
            .test_delegation(
                &fixture.db,
                DelegationRequestInput {
                    expected_revision: 1,
                    expected_model_catalog_revision: 1,
                    route_id: "missing-route".to_owned(),
                    task_summary: "Inspect current behavior".to_owned(),
                },
            )
            .expect_err("missing requested route must be not found");
        assert_not_found(&missing, "delegation_route");

        let disabled_route = fixture
            .store
            .test_delegation(
                &fixture.db,
                DelegationRequestInput {
                    expected_revision: 1,
                    expected_model_catalog_revision: 1,
                    route_id: "route-review".to_owned(),
                    task_summary: "Inspect current behavior".to_owned(),
                },
            )
            .expect_err("disabled route must fail validation");
        assert_validation(&disabled_route, "routeId");

        fixture.store.mutate_catalog(
            &fixture.db,
            AgentSettingsMutationInput::SetTemplateEnabled {
                expected_revision: 1,
                expected_model_catalog_revision: 1,
                template_id: "research-specialist".to_owned(),
                enabled: false,
            },
        )?;
        let disabled_endpoint = fixture
            .store
            .test_delegation(
                &fixture.db,
                DelegationRequestInput {
                    expected_revision: 2,
                    expected_model_catalog_revision: 1,
                    route_id: "route-research".to_owned(),
                    task_summary: "Inspect current behavior".to_owned(),
                },
            )
            .expect_err("disabled endpoint must fail validation");
        assert_validation(&disabled_endpoint, "routeId");
        Ok(())
    }

    #[test]
    fn delegation_defensively_classifies_corrupt_endpoint_and_unavailable_effective_model(
    ) -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.db.with_config(|connection| {
            connection.execute_batch(
                "PRAGMA foreign_keys = OFF;
                 UPDATE agent_settings_route
                 SET target_agent_id = 'missing-template'
                 WHERE id = 'route-research';
                 PRAGMA foreign_keys = ON;",
            )?;
            Ok(())
        })?;
        let missing_endpoint = fixture
            .store
            .test_delegation(
                &fixture.db,
                DelegationRequestInput {
                    expected_revision: 1,
                    expected_model_catalog_revision: 1,
                    route_id: "route-research".to_owned(),
                    task_summary: "Inspect corrupt state".to_owned(),
                },
            )
            .expect_err("corrupt endpoint must be not found");
        assert_not_found(&missing_endpoint, "agent_template");

        let clean = Fixture::new()?;
        let state = clean.db.with_config(load_state)?;
        let target = state
            .templates
            .iter()
            .find(|template| template.id == "research-specialist")
            .expect("research template");
        let corrupt_provider = ProviderModelSettingsSnapshot {
            revision: 1,
            capabilities: ProviderModelSettingsCapabilities {
                mutations: "simulated",
                credentials: "status-only",
                import: "simulated",
            },
            default_model_id: "missing-default".to_owned(),
            model_roles: ModelRoles::default(),
            providers: vec![ProviderDefinition {
                id: "test-provider".to_owned(),
                kind: "custom".to_owned(),
                display_name: "Test Provider".to_owned(),
                base_url: "https://example.invalid".to_owned(),
                credential: ProviderCredentialState {
                    status: "missing".to_owned(),
                    source: None,
                    updated_at: None,
                },
                models: vec![ProviderModelDefinition {
                    id: "other-model".to_owned(),
                    provider_id: "test-provider".to_owned(),
                    label: "Other Model".to_owned(),
                    description: String::new(),
                    context_window: None,
                    max_tokens: None,
                    temperature: None,
                    top_p: None,
                    enabled: true,
                    protocol: crate::model_protocol_catalog::ModelProtocol::OpenAiCompletions,
                }],
            }],
        };
        let unavailable = resolve_effective_target_model(target, &corrupt_provider)
            .expect_err("missing effective fallback must fail validation");
        assert_validation(&unavailable, "effectiveTargetModel");
        Ok(())
    }

    struct Fixture {
        _root: TempDir,
        _data_dir: PathBuf,
        db: AppDatabase,
        store: AgentSettingsStore,
    }

    impl Fixture {
        fn new() -> Result<Self> {
            let root = tempfile::tempdir()?;
            let data_dir = root.path().join("data");
            let db = AppDatabase::open_at(data_dir.clone())?;
            crate::services::provider_model_settings::store::seed_provider_fixture(&db)?;
            Ok(Self {
                _root: root,
                _data_dir: data_dir,
                db,
                store: AgentSettingsStore::new(),
            })
        }
    }

    fn template_ids(snapshot: &super::AgentSettingsSnapshot) -> Vec<&str> {
        snapshot
            .templates
            .iter()
            .map(|template| template.id.as_str())
            .collect()
    }

    fn route_ids(snapshot: &super::AgentSettingsSnapshot) -> Vec<&str> {
        snapshot
            .routes
            .iter()
            .map(|route| route.id.as_str())
            .collect()
    }

    fn assert_validation(error: &Error, expected_field: &str) {
        assert!(matches!(
            error.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == expected_field
        ));
    }

    fn assert_not_found(error: &Error, expected_resource: &str) {
        assert!(matches!(
            error.downcast_ref::<ServiceError>(),
            Some(ServiceError::NotFound { resource, .. }) if *resource == expected_resource
        ));
    }
