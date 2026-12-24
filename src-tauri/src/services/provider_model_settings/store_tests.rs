//! Unit tests for `store.rs`, split out of that file (#11). //! //! Declared from the production file via `#[path]`, so `super` is still the same module //! and the `use super::*` in here resolves exactly as it did inline. //! //! The body is intentionally left at its original indentation: re-indenting a module body //! also re-indents the contents of any raw string literal in it, which silently changes //! fixture data (one transcript fixture lost its 12-space JSON indent that way).

    use anyhow::Result;
    use serde_json::json;
    use tempfile::TempDir;

    use super::{
        discovery_endpoint, load_stored_discovery_credential, parse_discovery_response,
        seed_provider_fixture, ApplyProviderModelImportInput, ModelDraft, ModelRoles,
        ProviderDraft, ProviderModelImportInput, ProviderModelMutationInput,
        ProviderModelSettingsStore,
    };
    use crate::model_protocol_catalog::{ModelProtocol, ModelProtocolSuggestionSource};
    use crate::{
        db::AppDatabase,
        services::{error::ServiceError, keystore::Keystore},
    };

    #[test]
    fn base_urls_must_be_api_roots_not_full_endpoints() -> Result<()> {
        let fixture = Fixture::new()?;
        for endpoint in [
            "https://gateway.example.com/v1/chat/completions",
            "https://gateway.example.com/v1/responses",
            "https://api.anthropic.com/v1/messages",
        ] {
            let error = fixture
                .store
                .mutate_settings(
                    &fixture.db,
                    ProviderModelMutationInput::UpdateProvider {
                        expected_revision: 1,
                        provider_id: "anthropic".to_owned(),
                        display_name: "Anthropic".to_owned(),
                        base_url: endpoint.to_owned(),
                    },
                )
                .expect_err("full inference endpoints must be rejected as base URLs");
            assert!(
                matches!(
                    error.downcast_ref::<ServiceError>(),
                    Some(ServiceError::Validation { field, .. }) if *field == "baseUrl"
                ),
                "expected baseUrl validation failure for {endpoint}"
            );
        }
        Ok(())
    }

    #[test]
    fn model_protocols_round_trip_through_persistence() -> Result<()> {
        let fixture = Fixture::new()?;
        let snapshot = fixture.store.load_settings(&fixture.db)?;
        // The seeded fixture carries one protocol per model, including two
        // different protocols under the same shared-address provider pair.
        let sonnet = snapshot
            .providers
            .iter()
            .find(|provider| provider.id == "anthropic")
            .and_then(|provider| {
                provider
                    .models
                    .iter()
                    .find(|model| model.id == "claude-sonnet")
            })
            .expect("sonnet");
        assert_eq!(sonnet.protocol, ModelProtocol::AnthropicMessages);
        let reloaded = fixture.store.load_settings(&fixture.db)?;
        assert_eq!(reloaded, snapshot);

        // Editing a model protocol persists and survives another reload.
        let updated = fixture.store.mutate_settings(
            &fixture.db,
            ProviderModelMutationInput::UpsertModel {
                expected_revision: snapshot.revision,
                provider_id: "openai".to_owned(),
                model: ModelDraft {
                    id: "gpt-5-codex".to_owned(),
                    label: "GPT-5 Codex".to_owned(),
                    description: "Code-focused agent work".to_owned(),
                    context_window: Some(400_000),
                    max_tokens: Some(128_000),
                    temperature: None,
                    top_p: None,
                    enabled: true,
                    protocol: ModelProtocol::OpenAiCompletions,
                },
            },
        )?;
        let codex = updated
            .providers
            .iter()
            .find(|provider| provider.id == "openai")
            .and_then(|provider| {
                provider
                    .models
                    .iter()
                    .find(|model| model.id == "gpt-5-codex")
            })
            .expect("codex");
        assert_eq!(codex.protocol, ModelProtocol::OpenAiCompletions);
        assert_eq!(fixture.store.load_settings(&fixture.db)?, updated);
        Ok(())
    }

    #[test]
    fn model_roles_round_trip_and_enforce_atomic_revision_semantics() -> Result<()> {
        let fixture = Fixture::new()?;
        let initial = fixture.store.load_settings(&fixture.db)?;
        assert_eq!(initial.model_roles, ModelRoles::default());

        let roles = ModelRoles {
            judge: Some("claude-sonnet".to_owned()),
            direct: None,
            plan: Some("claude-sonnet".to_owned()),
            execute: Some("claude-sonnet".to_owned()),
            review: Some("claude-sonnet".to_owned()),
            search: None,
        };
        let bound = fixture.store.mutate_settings(
            &fixture.db,
            ProviderModelMutationInput::SetModelRoles {
                expected_revision: initial.revision,
                roles: roles.clone(),
            },
        )?;
        assert_eq!(bound.revision, 2);
        assert_eq!(bound.model_roles, roles);
        assert_eq!(fixture.store.load_settings(&fixture.db)?, bound);

        let no_op = fixture.store.mutate_settings(
            &fixture.db,
            ProviderModelMutationInput::SetModelRoles {
                expected_revision: bound.revision,
                roles: roles.clone(),
            },
        )?;
        assert_eq!(no_op.revision, bound.revision);

        fixture
            .store
            .mutate_settings(
                &fixture.db,
                ProviderModelMutationInput::SetModelRoles {
                    expected_revision: 1,
                    roles: ModelRoles::default(),
                },
            )
            .expect_err("stale role mutation must fail");
        let invalid = fixture
            .store
            .mutate_settings(
                &fixture.db,
                ProviderModelMutationInput::SetModelRoles {
                    expected_revision: bound.revision,
                    roles: ModelRoles {
                        review: Some("claude-opus".to_owned()),
                        ..ModelRoles::default()
                    },
                },
            )
            .expect_err("disabled role target must fail");
        assert!(matches!(
            invalid.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "roles"
        ));
        assert_eq!(fixture.store.load_settings(&fixture.db)?, bound);

        let unready = fixture
            .store
            .mutate_settings(
                &fixture.db,
                ProviderModelMutationInput::SetModelRoles {
                    expected_revision: bound.revision,
                    roles: ModelRoles {
                        execute: Some("gpt-5-codex".to_owned()),
                        ..roles.clone()
                    },
                },
            )
            .expect_err("a new role target without configured credentials must fail");
        assert!(matches!(
            unready.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "roles"
        ));
        Ok(())
    }

    #[test]
    fn import_model_roles_round_trip_and_report_cleared_bindings() -> Result<()> {
        let fixture = Fixture::new()?;
        let configured = fixture.store.mutate_settings(
            &fixture.db,
            ProviderModelMutationInput::SetCredential {
                expected_revision: 1,
                provider_id: "openai".to_owned(),
                secret: "configured-secret".to_owned(),
            },
        )?;
        let bound = fixture.store.mutate_settings(
            &fixture.db,
            ProviderModelMutationInput::SetModelRoles {
                expected_revision: configured.revision,
                roles: ModelRoles {
                    judge: Some("claude-sonnet".to_owned()),
                    direct: None,
                    plan: None,
                    execute: None,
                    review: Some("gpt-5-codex".to_owned()),
                    search: None,
                },
            },
        )?;
        let preview = fixture.store.preview_import(
            &fixture.db,
            ProviderModelImportInput {
                source_text: json!({
                    "version": 1,
                    "providers": [{
                        "id": "openai",
                        "kind": "built-in",
                        "displayName": "OpenAI",
                        "baseUrl": "https://api.openai.com/v1",
                        "models": [{
                            "id": "gpt-5-codex",
                            "label": "GPT-5 Codex",
                            "description": "Code-focused agent work",
                            "contextWindow": 400000,
                            "maxTokens": 128000,
                            "enabled": false,
                            "protocol": "openai-responses"
                        }]
                    }]
                })
                .to_string(),
            },
        )?;
        assert_eq!(preview.cleared_roles, ["review"]);
        let applied = fixture.store.apply_import(
            &fixture.db,
            ApplyProviderModelImportInput {
                preview_id: preview.id,
                expected_revision: bound.revision,
            },
        )?;
        assert_eq!(applied.cleared_roles, ["review"]);
        assert_eq!(applied.snapshot.model_roles.review, None);
        assert_eq!(
            applied.snapshot.model_roles.judge.as_deref(),
            Some("claude-sonnet")
        );

        let explicit = fixture.store.preview_import(
            &fixture.db,
            ProviderModelImportInput {
                source_text: json!({
                    "version": 1,
                    "providers": [],
                    "modelRoles": {
                        "judge": "gpt-5-codex",
                        "direct": null,
                        "plan": null,
                        "execute": "gpt-5-codex",
                        "review": null,
                        "search": null
                    }
                })
                .to_string(),
            },
        );
        assert!(explicit.is_err(), "disabled explicit role target must fail");

        let clear_explicit = fixture.store.preview_import(
            &fixture.db,
            ProviderModelImportInput {
                source_text: json!({
                    "version": 1,
                    "providers": [],
                    "modelRoles": {
                        "judge": null,
                        "direct": null,
                        "plan": null,
                        "execute": null,
                        "review": null,
                        "search": null
                    }
                })
                .to_string(),
            },
        )?;
        assert_eq!(clear_explicit.cleared_roles, ["judge"]);
        Ok(())
    }

    #[test]
    fn disabling_or_removing_models_clears_only_affected_roles() -> Result<()> {
        let fixture = Fixture::new()?;
        let configured = fixture.store.mutate_settings(
            &fixture.db,
            ProviderModelMutationInput::SetCredential {
                expected_revision: 1,
                provider_id: "openai".to_owned(),
                secret: "configured-secret".to_owned(),
            },
        )?;
        let bound = fixture.store.mutate_settings(
            &fixture.db,
            ProviderModelMutationInput::SetModelRoles {
                expected_revision: configured.revision,
                roles: ModelRoles {
                    judge: Some("claude-sonnet".to_owned()),
                    direct: Some("gpt-5-codex".to_owned()),
                    plan: None,
                    execute: Some("gpt-5-codex".to_owned()),
                    review: Some("claude-sonnet".to_owned()),
                    search: None,
                },
            },
        )?;
        let disabled = fixture.store.mutate_settings(
            &fixture.db,
            ProviderModelMutationInput::UpsertModel {
                expected_revision: bound.revision,
                provider_id: "openai".to_owned(),
                model: ModelDraft {
                    id: "gpt-5-codex".to_owned(),
                    label: "GPT-5 Codex".to_owned(),
                    description: "Code-focused agent work".to_owned(),
                    context_window: Some(400_000),
                    max_tokens: Some(128_000),
                    temperature: None,
                    top_p: None,
                    enabled: false,
                    protocol: ModelProtocol::OpenAiResponses,
                },
            },
        )?;
        assert_eq!(disabled.model_roles.direct, None);
        assert_eq!(disabled.model_roles.execute, None);
        assert_eq!(disabled.model_roles.judge.as_deref(), Some("claude-sonnet"));
        assert_eq!(
            disabled.model_roles.review.as_deref(),
            Some("claude-sonnet")
        );

        let removed = fixture.store.mutate_settings(
            &fixture.db,
            ProviderModelMutationInput::RemoveModel {
                expected_revision: disabled.revision,
                provider_id: "anthropic".to_owned(),
                model_id: "claude-sonnet".to_owned(),
            },
        )?;
        assert_eq!(removed.model_roles, ModelRoles::default());
        assert_eq!(fixture.store.load_settings(&fixture.db)?, removed);
        Ok(())
    }

    #[test]
    fn upserting_a_model_without_a_valid_protocol_fails_deserialization() -> Result<()> {
        // Deserialization fails before any store interaction, so no fixture
        // database is needed.
        let raw = json!({
            "action": "upsert-model",
            "expectedRevision": 1,
            "providerId": "openai",
            "model": {
                "id": "protocol-less-model",
                "label": "Protocol Less",
                "description": "",
                "enabled": true
            }
        });
        let parsed: Result<ProviderModelMutationInput, serde_json::Error> =
            serde_json::from_value(raw);
        assert!(
            parsed.is_err(),
            "a model without protocol must not deserialize"
        );
        let invalid = json!({
            "action": "upsert-model",
            "expectedRevision": 1,
            "providerId": "openai",
            "model": {
                "id": "invalid-protocol-model",
                "label": "Invalid",
                "description": "",
                "enabled": true,
                "protocol": "azure-openai-responses"
            }
        });
        let invalid_parsed: Result<ProviderModelMutationInput, serde_json::Error> =
            serde_json::from_value(invalid);
        assert!(
            invalid_parsed.is_err(),
            "unknown protocols must fail closed"
        );
        Ok(())
    }

    #[test]
    fn catalog_suggestions_surface_provider_and_model_context() -> Result<()> {
        let store = ProviderModelSettingsStore::new();
        // Exact catalog hit for a known provider + model.
        let exact = store
            .suggest_model_protocol_for("anthropic", "claude-sonnet-4-5")?
            .expect("exact catalog hit");
        assert_eq!(exact.protocol, ModelProtocol::AnthropicMessages);
        assert_eq!(
            exact.source,
            ModelProtocolSuggestionSource::ProviderModelExact
        );
        // Unknown model under a single-API catalog provider.
        let uniform = store
            .suggest_model_protocol_for("deepseek", "deepseek-chat-v4")?
            .expect("uniform provider catalog");
        assert_eq!(
            uniform.source,
            ModelProtocolSuggestionSource::ProviderCatalogUniform
        );
        // Custom provider + globally unique model id.
        let consensus = store
            .suggest_model_protocol_for("my-relay", "claude-sonnet-4-5")?
            .expect("global consensus");
        assert_eq!(
            consensus.source,
            ModelProtocolSuggestionSource::GlobalModelConsensus
        );
        // Mixed catalog provider + unknown model: no suggestion.
        assert!(store
            .suggest_model_protocol_for("xai", "grok-future")?
            .is_none());
        // Unresolvable anywhere: no suggestion.
        assert!(store
            .suggest_model_protocol_for("my-relay", "mystery-model")?
            .is_none());
        Ok(())
    }

    #[test]
    fn import_rejects_provider_protocol_and_materializes_model_protocols() -> Result<()> {
        let fixture = Fixture::new()?;

        // A Provider-level protocol field is a removed concept: rejected.
        let legacy = fixture
            .store
            .preview_import(
                &fixture.db,
                ProviderModelImportInput {
                    source_text: json!({
                        "version": 1,
                        "providers": [{
                            "id": "legacy-provider",
                            "kind": "custom",
                            "displayName": "Legacy",
                            "baseUrl": "https://legacy.example.test/v1",
                            "protocol": "openai-completions",
                            "models": []
                        }]
                    })
                    .to_string(),
                },
            )
            .expect_err("provider protocol must be rejected");
        assert!(legacy
            .to_string()
            .contains("provider protocol has been removed"));

        // A known model without a protocol is materialized from the catalog
        // (global consensus for a custom provider).
        let materialized = fixture.store.preview_import(
            &fixture.db,
            ProviderModelImportInput {
                source_text: json!({
                    "version": 1,
                    "providers": [{
                        "id": "relay-provider",
                        "kind": "custom",
                        "displayName": "Relay",
                        "baseUrl": "https://relay.example.test/v1",
                        "models": [
                            {"id": "claude-sonnet-4-5", "label": "Sonnet", "description": "", "enabled": true}
                        ]
                    }]
                })
                .to_string(),
            },
        )?;
        assert!(materialized.can_apply);
        let applied = fixture.store.apply_import(
            &fixture.db,
            ApplyProviderModelImportInput {
                preview_id: materialized.id,
                expected_revision: 1,
            },
        )?;
        let sonnet = applied
            .providers
            .iter()
            .find(|provider| provider.id == "relay-provider")
            .and_then(|provider| {
                provider
                    .models
                    .iter()
                    .find(|model| model.id == "claude-sonnet-4-5")
            })
            .expect("materialized model");
        assert_eq!(sonnet.protocol, ModelProtocol::AnthropicMessages);

        // An unknown model without a protocol cannot be resolved: the import
        // is rejected with provider + model context.
        let unresolved = fixture.store.preview_import(
            &fixture.db,
            ProviderModelImportInput {
                source_text: json!({
                    "version": 1,
                    "providers": [{
                        "id": "relay-provider",
                        "kind": "custom",
                        "displayName": "Relay",
                        "baseUrl": "https://relay.example.test/v1",
                        "models": [
                            {"id": "mystery-model", "label": "Mystery", "description": "", "enabled": true}
                        ]
                    }]
                })
                .to_string(),
            },
        )?;
        assert!(!unresolved.can_apply);
        assert_eq!(unresolved.conflicts.len(), 1);
        assert_eq!(unresolved.conflicts[0].code, "model-protocol-unresolved");
        assert_eq!(
            unresolved.conflicts[0].provider_id.as_deref(),
            Some("relay-provider")
        );
        assert_eq!(
            unresolved.conflicts[0].model_id.as_deref(),
            Some("mystery-model")
        );

        // An invalid model protocol value rejects the document outright.
        let invalid = fixture
            .store
            .preview_import(
                &fixture.db,
                ProviderModelImportInput {
                    source_text: json!({
                        "version": 1,
                        "providers": [{
                            "id": "relay-provider",
                            "kind": "custom",
                            "displayName": "Relay",
                            "baseUrl": "https://relay.example.test/v1",
                            "models": [
                                {"id": "bad-protocol-model", "label": "Bad", "description": "",
                                 "enabled": true, "protocol": "azure-openai-responses"}
                            ]
                        }]
                    })
                    .to_string(),
                },
            )
            .expect_err("invalid model protocol must be rejected");
        assert!(invalid.to_string().contains("model protocol is invalid"));
        Ok(())
    }

    #[test]
    fn parses_openai_and_provider_discovery_shapes_with_capacity_metadata() -> Result<()> {
        let result = parse_discovery_response(json!({
            "data": [
                {"id": "vendor/model", "owned_by": "vendor", "contextWindow": 256000, "maxTokens": 32000},
                {"id": "vendor/model", "label": "duplicate"},
                {"name": "gemini-pro", "displayName": "Gemini Pro", "context_window": 1000000, "outputTokenLimit": 64000},
                {"id": "ignored", "contextWindow": -1, "maxTokens": 999_999_999_999_i64}
            ]
        }))?;
        assert_eq!(result.models.len(), 3);
        assert_eq!(result.models[0].id, "vendor/model");
        assert_eq!(result.models[0].label, None);
        assert_eq!(result.models[0].context_window, Some(256_000));
        assert_eq!(result.models[0].max_tokens, Some(32_000));
        assert_eq!(result.models[1].id, "gemini-pro");
        assert_eq!(result.models[1].label.as_deref(), Some("Gemini Pro"));
        assert_eq!(result.models[1].context_window, Some(1_000_000));
        assert_eq!(result.models[1].max_tokens, Some(64_000));
        assert_eq!(result.models[2].context_window, None);
        assert_eq!(result.models[2].max_tokens, None);

        let models_key = parse_discovery_response(json!({
            "models": [{"name": "model-a", "label": "Model A"}]
        }))?;
        assert_eq!(models_key.models[0].id, "model-a");
        Ok(())
    }

    #[test]
    fn parses_gateway_capacity_aliases_and_string_values() -> Result<()> {
        let result = parse_discovery_response(json!({
            "data": [
                // OpenRouter-style `context_length`.
                {"id": "a", "context_length": 200000, "max_completion_tokens": 8192},
                // String-serialized capacities seen on some gateways.
                {"id": "b", "context_window": "131072", "max_output_tokens": "4096"},
                // vLLM-style `max_model_len`.
                {"id": "c", "max_model_len": 32768}
            ]
        }))?;
        assert_eq!(result.models[0].context_window, Some(200_000));
        assert_eq!(result.models[0].max_tokens, Some(8_192));
        assert_eq!(result.models[1].context_window, Some(131_072));
        assert_eq!(result.models[1].max_tokens, Some(4_096));
        assert_eq!(result.models[2].context_window, Some(32_768));
        Ok(())
    }

    #[test]
    fn rejects_discovery_payloads_without_a_model_array() {
        let error = parse_discovery_response(json!({"object": "list"}))
            .expect_err("missing data/models array must fail");
        assert!(error.to_string().contains("has no models"));
    }

    #[test]
    fn builds_the_fixed_openai_compatible_discovery_endpoint() -> Result<()> {
        // Discovery is protocol-agnostic and never special-cases a provider
        // id: the listing is always `{root}/models` with bearer auth.
        assert_eq!(
            discovery_endpoint("https://api.anthropic.com")?.as_str(),
            "https://api.anthropic.com/models"
        );
        assert_eq!(
            discovery_endpoint("https://proxy.example.test/v1/")?.as_str(),
            "https://proxy.example.test/v1/models"
        );
        assert_eq!(
            discovery_endpoint("https://api.openai.com/v1")?.as_str(),
            "https://api.openai.com/v1/models"
        );
        Ok(())
    }

    #[test]
    fn only_reuses_stored_credentials_for_the_persisted_base_url() -> Result<()> {
        let fixture = Fixture::new()?;
        let secret = "stored-discovery-secret";
        Keystore::store_credential(&fixture.db, "anthropic", secret)?;
        assert_eq!(
            load_stored_discovery_credential(
                &fixture.db,
                "anthropic",
                "https://api.anthropic.com",
            )?
            .as_deref(),
            Some(secret)
        );
        assert_eq!(
            load_stored_discovery_credential(
                &fixture.db,
                "anthropic",
                "https://untrusted.example.test",
            )?,
            None
        );
        Ok(())
    }

    #[test]
    fn preserves_credentials_within_an_origin_and_clears_them_when_the_origin_changes() -> Result<()>
    {
        let fixture = Fixture::new()?;
        let secret = "origin-bound-provider-secret";
        let configured = fixture.store.mutate_settings(
            &fixture.db,
            ProviderModelMutationInput::SetCredential {
                expected_revision: 1,
                provider_id: "anthropic".to_owned(),
                secret: secret.to_owned(),
            },
        )?;

        let same_origin = fixture.store.mutate_settings(
            &fixture.db,
            ProviderModelMutationInput::UpdateProvider {
                expected_revision: configured.revision,
                provider_id: "anthropic".to_owned(),
                display_name: "Anthropic Proxy Path".to_owned(),
                base_url: "https://api.anthropic.com/compatible/v1".to_owned(),
            },
        )?;
        assert_eq!(
            Keystore::load_credential(&fixture.db, "anthropic")?.as_deref(),
            Some(secret)
        );
        assert_eq!(same_origin.providers[0].credential.status, "configured");

        let changed_origin = fixture.store.mutate_settings(
            &fixture.db,
            ProviderModelMutationInput::UpdateProvider {
                expected_revision: same_origin.revision,
                provider_id: "anthropic".to_owned(),
                display_name: "Untrusted Anthropic Proxy".to_owned(),
                base_url: "https://untrusted.example.test/v1".to_owned(),
            },
        )?;
        let provider = changed_origin
            .providers
            .iter()
            .find(|provider| provider.id == "anthropic")
            .expect("updated provider");
        assert_eq!(provider.credential, super::missing_credential());
        assert!(Keystore::load_credential(&fixture.db, "anthropic")?.is_none());
        assert_eq!(
            fixture
                .store
                .load_settings(&fixture.db)?
                .providers
                .iter()
                .find(|provider| provider.id == "anthropic")
                .expect("persisted provider")
                .credential,
            super::missing_credential()
        );
        Ok(())
    }

    #[test]
    fn import_origin_change_clears_an_existing_keystore_credential() -> Result<()> {
        let fixture = Fixture::new()?;
        let secret = "import-origin-bound-secret";
        let configured = fixture.store.mutate_settings(
            &fixture.db,
            ProviderModelMutationInput::SetCredential {
                expected_revision: 1,
                provider_id: "anthropic".to_owned(),
                secret: secret.to_owned(),
            },
        )?;
        let preview = fixture.store.preview_import(
            &fixture.db,
            ProviderModelImportInput {
                source_text: json!({
                    "version": 1,
                    "providers": [{
                        "id": "anthropic",
                        "kind": "built-in",
                        "displayName": "Anthropic via new host",
                        "baseUrl": "https://proxy.example.test/v1",
                        "enabled": true,
                        "models": []
                    }]
                })
                .to_string(),
            },
        )?;
        assert!(preview.has_changes);

        let applied = fixture.store.apply_import(
            &fixture.db,
            ApplyProviderModelImportInput {
                preview_id: preview.id,
                expected_revision: configured.revision,
            },
        )?;
        let provider = applied
            .providers
            .iter()
            .find(|provider| provider.id == "anthropic")
            .expect("imported provider");
        assert_eq!(provider.credential, super::missing_credential());
        assert!(Keystore::load_credential(&fixture.db, "anthropic")?.is_none());
        Ok(())
    }

    #[test]
    fn loads_seeded_snapshot_and_persists_all_mutations_without_secret_text() -> Result<()> {
        let fixture = Fixture::new()?;
        let initial = fixture.store.load_settings(&fixture.db)?;
        assert_eq!(initial.revision, 1);
        assert_eq!(initial.default_model_id, "claude-sonnet");
        assert_eq!(initial.providers.len(), 4);

        let created = fixture.store.mutate_settings(
            &fixture.db,
            ProviderModelMutationInput::CreateProvider {
                expected_revision: 1,
                provider: ProviderDraft {
                    id: "test-provider".to_owned(),
                    display_name: "Test Provider".to_owned(),
                    base_url: "https://example.invalid/v1".to_owned(),
                },
            },
        )?;
        let updated = fixture.store.mutate_settings(
            &fixture.db,
            ProviderModelMutationInput::UpdateProvider {
                expected_revision: created.revision,
                provider_id: "test-provider".to_owned(),
                display_name: "Updated Provider".to_owned(),
                base_url: "https://example.invalid/v2".to_owned(),
            },
        )?;
        let with_model = fixture.store.mutate_settings(
            &fixture.db,
            ProviderModelMutationInput::UpsertModel {
                expected_revision: updated.revision,
                provider_id: "test-provider".to_owned(),
                model: ModelDraft {
                    id: "test-model".to_owned(),
                    label: "Test Model".to_owned(),
                    description: "Test description".to_owned(),
                    context_window: Some(128_000),
                    max_tokens: Some(16_000),
                    temperature: None,
                    top_p: None,
                    enabled: true,
                    protocol: ModelProtocol::OpenAiCompletions,
                },
            },
        )?;
        let selected = fixture.store.mutate_settings(
            &fixture.db,
            ProviderModelMutationInput::SetDefaultModel {
                expected_revision: with_model.revision,
                model_id: "test-model".to_owned(),
            },
        )?;
        let secret = "credential-secret-never-persisted";
        let configured = fixture.store.mutate_settings(
            &fixture.db,
            ProviderModelMutationInput::SetCredential {
                expected_revision: selected.revision,
                provider_id: "test-provider".to_owned(),
                secret: secret.to_owned(),
            },
        )?;
        let provider = configured
            .providers
            .iter()
            .find(|item| item.id == "test-provider")
            .expect("configured provider");
        assert_eq!(provider.credential.status, "configured");
        assert!(!serde_json::to_string(&configured)?.contains(secret));
        assert!(!fixture.persisted_text()?.contains(secret));
        assert_eq!(
            Keystore::load_credential(&fixture.db, "test-provider")?.as_deref(),
            Some(secret)
        );

        let preserved = fixture.store.mutate_settings(
            &fixture.db,
            ProviderModelMutationInput::UpdateProvider {
                expected_revision: configured.revision,
                provider_id: "test-provider".to_owned(),
                display_name: "Credential Preserved".to_owned(),
                base_url: "https://example.invalid/v2".to_owned(),
            },
        )?;
        assert_eq!(
            Keystore::load_credential(&fixture.db, "test-provider")?.as_deref(),
            Some(secret)
        );

        let cleared = fixture.store.mutate_settings(
            &fixture.db,
            ProviderModelMutationInput::ClearCredential {
                expected_revision: preserved.revision,
                provider_id: "test-provider".to_owned(),
            },
        )?;
        assert!(Keystore::load_credential(&fixture.db, "test-provider")?.is_none());
        let removed_model = fixture.store.mutate_settings(
            &fixture.db,
            ProviderModelMutationInput::RemoveModel {
                expected_revision: cleared.revision,
                provider_id: "test-provider".to_owned(),
                model_id: "test-model".to_owned(),
            },
        )?;
        assert_eq!(removed_model.default_model_id, "claude-sonnet");
        let removed_provider = fixture.store.mutate_settings(
            &fixture.db,
            ProviderModelMutationInput::RemoveProvider {
                expected_revision: removed_model.revision,
                provider_id: "test-provider".to_owned(),
            },
        )?;
        assert!(!removed_provider
            .providers
            .iter()
            .any(|item| item.id == "test-provider"));
        assert_eq!(removed_provider.revision, 10);
        Ok(())
    }

    #[test]
    fn rejects_stale_and_invalid_mutations_atomically_and_allows_clearing_the_default() -> Result<()>
    {
        let fixture = Fixture::new()?;
        let no_op = fixture.store.mutate_settings(
            &fixture.db,
            ProviderModelMutationInput::UpdateProvider {
                expected_revision: 1,
                provider_id: "anthropic".to_owned(),
                display_name: "Anthropic".to_owned(),
                base_url: "https://api.anthropic.com".to_owned(),
            },
        )?;
        assert_eq!(no_op.revision, 1);

        let stale = fixture
            .store
            .mutate_settings(
                &fixture.db,
                ProviderModelMutationInput::RemoveProvider {
                    expected_revision: 99,
                    provider_id: "local-gateway".to_owned(),
                },
            )
            .expect_err("stale mutation must fail");
        assert!(matches!(
            stale.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "expectedRevision"
        ));

        let built_in = fixture
            .store
            .mutate_settings(
                &fixture.db,
                ProviderModelMutationInput::RemoveProvider {
                    expected_revision: 1,
                    provider_id: "anthropic".to_owned(),
                },
            )
            .expect_err("built-in provider removal must fail");
        assert!(matches!(
            built_in.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "providerId"
        ));

        let duplicate = fixture
            .store
            .mutate_settings(
                &fixture.db,
                ProviderModelMutationInput::CreateProvider {
                    expected_revision: 1,
                    provider: ProviderDraft {
                        id: "anthropic".to_owned(),
                        display_name: "Duplicate".to_owned(),
                        base_url: "https://duplicate.example.test".to_owned(),
                    },
                },
            )
            .expect_err("duplicate provider must conflict");
        assert!(matches!(
            duplicate.downcast_ref::<ServiceError>(),
            Some(ServiceError::Conflict { resource, .. }) if *resource == "provider"
        ));

        let missing_model = fixture
            .store
            .mutate_settings(
                &fixture.db,
                ProviderModelMutationInput::RemoveModel {
                    expected_revision: 1,
                    provider_id: "anthropic".to_owned(),
                    model_id: "missing-model".to_owned(),
                },
            )
            .expect_err("missing model must be classified");
        assert!(matches!(
            missing_model.downcast_ref::<ServiceError>(),
            Some(ServiceError::NotFound { resource, .. }) if *resource == "model"
        ));

        let cross_provider_model = fixture
            .store
            .mutate_settings(
                &fixture.db,
                ProviderModelMutationInput::UpsertModel {
                    expected_revision: 1,
                    provider_id: "openai".to_owned(),
                    model: ModelDraft {
                        id: "claude-sonnet".to_owned(),
                        label: "Wrong Owner".to_owned(),
                        description: String::new(),
                        context_window: None,
                        max_tokens: None,
                        temperature: None,
                        top_p: None,
                        enabled: true,
                        protocol: ModelProtocol::AnthropicMessages,
                    },
                },
            )
            .expect_err("global model IDs cannot move between providers");
        assert!(matches!(
            cross_provider_model.downcast_ref::<ServiceError>(),
            Some(ServiceError::Conflict { resource, .. }) if *resource == "model"
        ));
        assert_eq!(fixture.store.load_settings(&fixture.db)?.revision, 1);

        // Providers no longer carry an enabled/disabled toggle, so the catalog
        // drains to empty by disabling every Model directly instead of
        // disabling their owning Providers.
        let mut revision = 1;
        for (provider_id, model_id) in [
            ("anthropic", "claude-sonnet"),
            ("openai", "gpt-5-codex"),
            ("local-gateway", "local-code"),
        ] {
            let current = fixture.store.load_settings(&fixture.db)?;
            let model = current
                .providers
                .iter()
                .find(|item| item.id == provider_id)
                .and_then(|provider| provider.models.iter().find(|item| item.id == model_id))
                .expect("model");
            revision = fixture
                .store
                .mutate_settings(
                    &fixture.db,
                    ProviderModelMutationInput::UpsertModel {
                        expected_revision: revision,
                        provider_id: provider_id.to_owned(),
                        model: ModelDraft {
                            id: model.id.clone(),
                            label: model.label.clone(),
                            description: model.description.clone(),
                            context_window: model.context_window,
                            max_tokens: model.max_tokens,
                            temperature: model.temperature,
                            top_p: model.top_p,
                            enabled: false,
                            protocol: model.protocol,
                        },
                    },
                )?
                .revision;
        }
        // Disabling the last enabled Model is allowed: "no Model configured"
        // is a legal state, so the default simply clears.
        let without_models = fixture.store.mutate_settings(
            &fixture.db,
            ProviderModelMutationInput::UpsertModel {
                expected_revision: revision,
                provider_id: "google".to_owned(),
                model: ModelDraft {
                    id: "gemini-pro".to_owned(),
                    label: "Gemini Pro".to_owned(),
                    description: "Long-context analysis".to_owned(),
                    context_window: Some(1_000_000),
                    max_tokens: Some(64_000),
                    temperature: None,
                    top_p: None,
                    enabled: false,
                    protocol: ModelProtocol::OpenAiCompletions,
                },
            },
        )?;
        assert_eq!(without_models.default_model_id, "");
        assert_eq!(fixture.store.load_settings(&fixture.db)?, without_models);
        // Explicitly selecting a default is still strict: the Model must
        // belong to an enabled provider.
        let disabled_default = fixture
            .store
            .mutate_settings(
                &fixture.db,
                ProviderModelMutationInput::SetDefaultModel {
                    expected_revision: without_models.revision,
                    model_id: "gemini-pro".to_owned(),
                },
            )
            .expect_err("a disabled provider's model cannot become the default");
        assert!(matches!(
            disabled_default.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "modelId"
        ));
        assert_eq!(fixture.store.load_settings(&fixture.db)?, without_models);
        Ok(())
    }

    #[test]
    fn persists_settings_after_database_reopen() -> Result<()> {
        let root = tempfile::tempdir()?;
        let data_dir = root.path().join("data");
        {
            let db = AppDatabase::open_at(data_dir.clone())?;
            seed_provider_fixture(&db)?;
            let store = ProviderModelSettingsStore::new();
            let updated = store.mutate_settings(
                &db,
                ProviderModelMutationInput::UpdateProvider {
                    expected_revision: 1,
                    provider_id: "anthropic".to_owned(),
                    display_name: "Anthropic Persisted".to_owned(),
                    base_url: "https://api.anthropic.com".to_owned(),
                },
            )?;
            assert_eq!(updated.revision, 2);
        }

        let reopened = AppDatabase::open_at(data_dir)?;
        let loaded = ProviderModelSettingsStore::new().load_settings(&reopened)?;
        assert_eq!(loaded.revision, 2);
        assert_eq!(
            loaded
                .providers
                .iter()
                .find(|provider| provider.id == "anthropic")
                .map(|provider| provider.display_name.as_str()),
            Some("Anthropic Persisted")
        );
        Ok(())
    }

    #[test]
    fn matches_typescript_url_and_utf16_length_validation() -> Result<()> {
        let fixture = Fixture::new()?;
        let invalid_url = fixture
            .store
            .mutate_settings(
                &fixture.db,
                ProviderModelMutationInput::UpdateProvider {
                    expected_revision: 1,
                    provider_id: "anthropic".to_owned(),
                    display_name: "Anthropic".to_owned(),
                    base_url: "https://".to_owned(),
                },
            )
            .expect_err("syntactically invalid URL must be rejected");
        assert!(matches!(
            invalid_url.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "baseUrl"
        ));

        let oversized_utf16_name = fixture
            .store
            .mutate_settings(
                &fixture.db,
                ProviderModelMutationInput::UpdateProvider {
                    expected_revision: 1,
                    provider_id: "anthropic".to_owned(),
                    display_name: "😀".repeat(41),
                    base_url: "https://api.anthropic.com".to_owned(),
                },
            )
            .expect_err("UTF-16 length limit must match TypeScript");
        assert!(matches!(
            oversized_utf16_name.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "displayName"
        ));

        let configured = fixture.store.mutate_settings(
            &fixture.db,
            ProviderModelMutationInput::SetCredential {
                expected_revision: 1,
                provider_id: "anthropic".to_owned(),
                secret: "😀😀😀😀".to_owned(),
            },
        )?;
        assert_eq!(configured.revision, 2);
        Ok(())
    }

    #[test]
    fn import_preview_is_ephemeral_and_apply_is_atomic_and_redacted() -> Result<()> {
        let fixture = Fixture::new()?;
        let secret = "import-secret-never-persisted";
        let source_text = json!({
            "version": 1,
            "providers": [{
                "id": "imported-provider",
                "kind": "custom",
                "displayName": "Imported Provider",
                "baseUrl": "https://example.invalid/import",
                "enabled": true,
                "credential": secret,
                "models": [{
                    "id": "imported-model",
                    "label": "Imported Model",
                    "description": "Imported description",
                    "enabled": true,
                    "protocol": "openai-completions"
                }]
            }],
            "defaultModelId": "imported-model"
        })
        .to_string();
        let preview = fixture.store.preview_import(
            &fixture.db,
            ProviderModelImportInput {
                source_text: source_text.clone(),
            },
        )?;
        assert!(preview.can_apply);
        assert!(preview.has_changes);
        assert_eq!(fixture.store.load_settings(&fixture.db)?.revision, 1);
        assert!(!serde_json::to_string(&preview)?.contains(secret));
        assert!(!fixture.persisted_text()?.contains(secret));

        let restarted_store = ProviderModelSettingsStore::new();
        restarted_store
            .apply_import(
                &fixture.db,
                ApplyProviderModelImportInput {
                    preview_id: preview.id.clone(),
                    expected_revision: 1,
                },
            )
            .expect_err("process-local preview must not survive store recreation");

        let applied = fixture.store.apply_import(
            &fixture.db,
            ApplyProviderModelImportInput {
                preview_id: preview.id,
                expected_revision: 1,
            },
        )?;
        assert_eq!(applied.revision, 2);
        assert_eq!(applied.default_model_id, "imported-model");
        assert!(applied.providers.iter().any(|item| item.id == "anthropic"));
        assert!(!serde_json::to_string(&applied)?.contains(secret));
        assert!(!fixture.persisted_text()?.contains(secret));

        let no_op_source = json!({
            "version": 1,
            "providers": [],
            "defaultModelId": "imported-model"
        })
        .to_string();
        let no_op_preview = fixture.store.preview_import(
            &fixture.db,
            ProviderModelImportInput {
                source_text: no_op_source,
            },
        )?;
        assert!(!no_op_preview.has_changes);
        let no_op = fixture.store.apply_import(
            &fixture.db,
            ApplyProviderModelImportInput {
                preview_id: no_op_preview.id,
                expected_revision: 2,
            },
        )?;
        assert_eq!(no_op.revision, 2);
        Ok(())
    }

    #[test]
    fn semantic_no_op_mutation_retains_applicable_preview() -> Result<()> {
        let fixture = Fixture::new()?;
        let preview = fixture.store.preview_import(
            &fixture.db,
            ProviderModelImportInput {
                source_text: json!({
                    "version": 1,
                    "providers": [{
                        "id": "retained-provider",
                        "kind": "custom",
                        "displayName": "Retained Provider",
                        "baseUrl": "https://retained.example.test/v1",
                        "enabled": true,
                        "models": [{
                            "id": "retained-model",
                            "label": "Retained Model",
                            "description": "Retained preview model",
                            "enabled": true,
                            "protocol": "openai-completions"
                        }]
                    }]
                })
                .to_string(),
            },
        )?;
        assert!(preview.can_apply);
        assert!(preview.has_changes);

        let no_op = fixture.store.mutate_settings(
            &fixture.db,
            ProviderModelMutationInput::UpdateProvider {
                expected_revision: 1,
                provider_id: "anthropic".to_owned(),
                display_name: "Anthropic".to_owned(),
                base_url: "https://api.anthropic.com".to_owned(),
            },
        )?;
        assert_eq!(no_op.revision, 1);

        let applied = fixture.store.apply_import(
            &fixture.db,
            ApplyProviderModelImportInput {
                preview_id: preview.id,
                expected_revision: 1,
            },
        )?;
        assert_eq!(applied.revision, 2);
        assert!(applied
            .providers
            .iter()
            .any(|provider| provider.id == "retained-provider"));
        Ok(())
    }

    #[test]
    fn mutation_invalidates_previews_and_conflicting_preview_cannot_apply() -> Result<()> {
        let fixture = Fixture::new()?;
        let preview = fixture.store.preview_import(
            &fixture.db,
            ProviderModelImportInput {
                source_text: json!({ "version": 1, "providers": [] }).to_string(),
            },
        )?;
        fixture.store.mutate_settings(
            &fixture.db,
            ProviderModelMutationInput::UpdateProvider {
                expected_revision: 1,
                provider_id: "anthropic".to_owned(),
                display_name: "Anthropic Updated".to_owned(),
                base_url: "https://api.anthropic.com".to_owned(),
            },
        )?;
        fixture
            .store
            .apply_import(
                &fixture.db,
                ApplyProviderModelImportInput {
                    preview_id: preview.id,
                    expected_revision: 2,
                },
            )
            .expect_err("mutation must invalidate outstanding previews");

        let conflict = fixture.store.preview_import(
            &fixture.db,
            ProviderModelImportInput {
                source_text: json!({
                    "version": 1,
                    "providers": [{
                        "id": "anthropic",
                        "kind": "custom",
                        "displayName": "Anthropic",
                        "baseUrl": "https://api.anthropic.com",
                        "enabled": true,
                        "models": []
                    }]
                })
                .to_string(),
            },
        )?;
        assert!(!conflict.can_apply);
        fixture
            .store
            .apply_import(
                &fixture.db,
                ApplyProviderModelImportInput {
                    preview_id: conflict.id,
                    expected_revision: 2,
                },
            )
            .expect_err("conflicting preview must not apply");
        assert_eq!(fixture.store.load_settings(&fixture.db)?.revision, 2);
        Ok(())
    }

    #[test]
    fn loads_an_empty_snapshot_when_no_provider_is_configured() -> Result<()> {
        let root = tempfile::tempdir()?;
        let db = AppDatabase::open_at(root.path().join("data"))?;
        let store = ProviderModelSettingsStore::new();

        // A fresh database carries no Provider fixture at all.
        let empty = store.load_settings(&db)?;
        assert_eq!(empty.revision, 1);
        assert!(empty.providers.is_empty());
        assert_eq!(empty.default_model_id, "");
        super::validate_snapshot(&empty)?;

        // The first Provider can be created from that empty state, and the
        // first enabled Model is adopted as the default.
        let created = store.mutate_settings(
            &db,
            ProviderModelMutationInput::CreateProvider {
                expected_revision: empty.revision,
                provider: ProviderDraft {
                    id: "first-provider".to_owned(),
                    display_name: "First Provider".to_owned(),
                    base_url: "https://example.invalid/v1".to_owned(),
                },
            },
        )?;
        assert_eq!(created.default_model_id, "");
        let with_model = store.mutate_settings(
            &db,
            ProviderModelMutationInput::UpsertModel {
                expected_revision: created.revision,
                provider_id: "first-provider".to_owned(),
                model: ModelDraft {
                    id: "first-model".to_owned(),
                    label: "First Model".to_owned(),
                    description: "First description".to_owned(),
                    context_window: None,
                    max_tokens: None,
                    temperature: None,
                    top_p: None,
                    enabled: true,
                    protocol: ModelProtocol::OpenAiCompletions,
                },
            },
        )?;
        assert_eq!(with_model.default_model_id, "first-model");

        // Removing it again returns to the legal empty state, and the empty
        // default round-trips through the database as NULL.
        let removed = store.mutate_settings(
            &db,
            ProviderModelMutationInput::RemoveProvider {
                expected_revision: with_model.revision,
                provider_id: "first-provider".to_owned(),
            },
        )?;
        assert!(removed.providers.is_empty());
        assert_eq!(removed.default_model_id, "");
        assert_eq!(store.load_settings(&db)?, removed);
        let persisted_default: Option<String> = db.with_config(|connection| {
            Ok(connection.query_row(
                "SELECT default_model_id FROM provider_model_settings_state WHERE singleton_id = 1",
                [],
                |row| row.get(0),
            )?)
        })?;
        assert_eq!(persisted_default, None);
        Ok(())
    }

    struct Fixture {
        _root: TempDir,
        db: AppDatabase,
        store: ProviderModelSettingsStore,
    }

    impl Fixture {
        fn new() -> Result<Self> {
            let root = tempfile::tempdir()?;
            let db = AppDatabase::open_at(root.path().join("data"))?;
            seed_provider_fixture(&db)?;
            Ok(Self {
                _root: root,
                db,
                store: ProviderModelSettingsStore::new(),
            })
        }

        fn persisted_text(&self) -> Result<String> {
            self.db.with_config(|connection| {
                let providers: String = connection.query_row(
                    "SELECT COALESCE(group_concat(
                        id || kind || display_name || base_url || credential_status
                        || COALESCE(credential_source, '') || COALESCE(credential_updated_at, '')
                    ), '') FROM provider_model_provider",
                    [],
                    |row| row.get(0),
                )?;
                let models: String = connection.query_row(
                    "SELECT COALESCE(group_concat(id || provider_id || label || description), '')
                     FROM provider_model_model",
                    [],
                    |row| row.get(0),
                )?;
                Ok(format!("{providers}{models}"))
            })
        }
    }
