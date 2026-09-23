//! Unit tests for `model_protocol_catalog.rs`, split out of that file (#11). //! //! Declared from the production file via `#[path]`, so `super` is still the same module. //! The body is copied verbatim: re-indenting a module body also re-indents raw string //! literal contents and silently changes fixture data.

    use super::*;

    fn mini_catalog() -> ModelProtocolCatalog {
        ModelProtocolCatalog::from_json(
            r#"{
                "schemaVersion": 1,
                "catalogVersion": "test",
                "providers": [
                    {
                        "id": "anthropic",
                        "models": [
                            { "id": "claude-sonnet-4-5", "api": "anthropic-messages" }
                        ]
                    },
                    {
                        "id": "deepseek",
                        "models": [
                            { "id": "deepseek-chat", "api": "openai-completions" },
                            { "id": "deepseek-reasoner", "api": "openai-completions" }
                        ]
                    },
                    {
                        "id": "openai",
                        "models": [
                            { "id": "gpt-4", "api": "openai-responses" },
                            { "id": "gpt-4o", "api": "openai-completions" }
                        ]
                    },
                    {
                        "id": "google",
                        "models": [
                            { "id": "gemini-2.5-pro", "api": "google-generative-ai" }
                        ]
                    }
                ]
            }"#,
        )
        .expect("mini catalog parses")
    }

    #[test]
    fn protocol_round_trips_through_stable_strings() {
        for protocol in ModelProtocol::ALL {
            assert_eq!(ModelProtocol::parse(protocol.as_str()), Some(protocol));
        }
        assert_eq!(ModelProtocol::parse("OpenAI-Completions"), None);
        assert_eq!(ModelProtocol::parse(""), None);
        assert_eq!(ModelProtocol::parse("azure-openai-responses"), None);
    }

    #[test]
    fn exact_provider_model_hit_wins() {
        let catalog = mini_catalog();
        let suggestion =
            suggest_model_protocol(&catalog, "anthropic", "claude-sonnet-4-5").expect("exact hit");
        assert_eq!(suggestion.protocol, ModelProtocol::AnthropicMessages);
        assert_eq!(
            suggestion.source,
            ModelProtocolSuggestionSource::ProviderModelExact
        );
        assert_eq!(suggestion.catalog_version, "test");
    }

    #[test]
    fn provider_catalog_uniformity_covers_unknown_models() {
        let catalog = mini_catalog();
        // 'deepseek' catalog uses a single supported API everywhere.
        let suggestion =
            suggest_model_protocol(&catalog, "deepseek", "deepseek-v4-new").expect("uniform");
        assert_eq!(suggestion.protocol, ModelProtocol::OpenAiCompletions);
        assert_eq!(
            suggestion.source,
            ModelProtocolSuggestionSource::ProviderCatalogUniform
        );
    }

    #[test]
    fn mixed_provider_catalog_gives_no_suggestion_for_unknown_models() {
        let catalog = mini_catalog();
        // 'openai' mixes responses + completions.
        assert!(suggest_model_protocol(&catalog, "openai", "gpt-6").is_none());
    }

    #[test]
    fn unsupported_single_api_is_never_mapped_to_a_suggestion() {
        let catalog = mini_catalog();
        // Exact hit but google-generative-ai is unsupported.
        assert!(suggest_model_protocol(&catalog, "google", "gemini-2.5-pro").is_none());
        // Uniform-but-unsupported provider catalog.
        assert!(suggest_model_protocol(&catalog, "google", "gemini-3.0").is_none());
    }

    #[test]
    fn unknown_provider_uses_global_model_consensus() {
        let catalog = mini_catalog();
        let suggestion = suggest_model_protocol(&catalog, "my-relay", "claude-sonnet-4-5")
            .expect("global consensus");
        assert_eq!(suggestion.protocol, ModelProtocol::AnthropicMessages);
        assert_eq!(
            suggestion.source,
            ModelProtocolSuggestionSource::GlobalModelConsensus
        );
    }

    #[test]
    fn conflicting_global_model_ids_give_no_suggestion() {
        // 'gpt-4' resolves to responses via the openai catalog only; give the
        // mini catalog a second, conflicting entry.
        let catalog = ModelProtocolCatalog::from_json(
            r#"{
                "schemaVersion": 1,
                "catalogVersion": "test",
                "providers": [
                    { "id": "relay-a", "models": [ { "id": "shared-model", "api": "openai-completions" } ] },
                    { "id": "relay-b", "models": [ { "id": "shared-model", "api": "openai-responses" } ] }
                ]
            }"#,
        )
        .expect("conflict catalog parses");
        assert!(suggest_model_protocol(&catalog, "custom-relay", "shared-model").is_none());
        // An exact provider hit is unaffected by the global conflict.
        let suggestion =
            suggest_model_protocol(&catalog, "relay-a", "shared-model").expect("exact");
        assert_eq!(suggestion.protocol, ModelProtocol::OpenAiCompletions);
    }

    #[test]
    fn matching_is_case_sensitive_and_exact() {
        let catalog = mini_catalog();
        // Provider-id casing is significant: 'Anthropic' is simply an unknown
        // (custom) provider, so only the global model consensus may answer.
        let suggestion = suggest_model_protocol(&catalog, "Anthropic", "claude-sonnet-4-5")
            .expect("global consensus for unknown provider");
        assert_eq!(
            suggestion.source,
            ModelProtocolSuggestionSource::GlobalModelConsensus
        );
        // Model-id casing is significant: 'Claude-Sonnet-4-5' does not exactly
        // hit the anthropic catalog. The provider catalog is single-API, so
        // the uniform suggestion answers instead of the exact one.
        let suggestion =
            suggest_model_protocol(&catalog, "anthropic", "Claude-Sonnet-4-5").expect("uniform");
        assert_eq!(
            suggestion.source,
            ModelProtocolSuggestionSource::ProviderCatalogUniform
        );
        // Whitespace is never trimmed or normalized.
        assert!(suggest_model_protocol(&catalog, "openai", "gpt-4 ").is_none());
        assert!(suggest_model_protocol(&catalog, "my-relay", "claude-sonnet-4-5 ").is_none());
    }

    #[test]
    fn embedded_catalog_parses_and_resolves_known_models() {
        let catalog = current_catalog();
        assert!(catalog.catalog_version().starts_with("v1-"));
        let suggestion =
            suggest_model_protocol(catalog, "anthropic", "claude-sonnet-4-5").expect("known model");
        assert_eq!(suggestion.protocol, ModelProtocol::AnthropicMessages);
        assert_eq!(
            suggestion.source,
            ModelProtocolSuggestionSource::ProviderModelExact
        );
        // Migration 028 keeps its own locked snapshot of the same version.
        assert_eq!(
            migration_028_catalog().catalog_version(),
            catalog.catalog_version()
        );
    }

    #[test]
    fn catalog_rejects_duplicate_rows_and_bad_schema_versions() {
        assert!(ModelProtocolCatalog::from_json("{ not json").is_err());
        assert!(ModelProtocolCatalog::from_json(
            r#"{ "schemaVersion": 2, "catalogVersion": "x", "providers": [] }"#
        )
        .is_err());
        assert!(ModelProtocolCatalog::from_json(
            r#"{ "schemaVersion": 1, "catalogVersion": "x", "providers": [
                { "id": "p", "models": [ { "id": "m", "api": "openai-completions" }, { "id": "m", "api": "openai-responses" } ] }
            ] }"#
        )
        .is_err());
    }

    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct ConformanceCase {
        provider_id: String,
        model_id: String,
        expected_protocol: Option<String>,
        expected_source: Option<String>,
    }

    #[derive(serde::Deserialize)]
    struct ConformanceFile {
        cases: Vec<ConformanceCase>,
    }

    /// Executes the SAME conformance case table the TypeScript resolver test
    /// runs (`resources/model-protocol-catalog/conformance-cases.json`), so
    /// the Rust and TS resolvers cannot drift apart.
    #[test]
    fn shared_conformance_cases_match_the_typescript_resolver() {
        let file: ConformanceFile = serde_json::from_str(include_str!(
            "../../resources/model-protocol-catalog/conformance-cases.json"
        ))
        .expect("conformance cases parse");
        let cases = file.cases;
        assert!(
            cases.len() >= 8,
            "conformance case table is unexpectedly small"
        );
        let catalog = current_catalog();
        for case in &cases {
            let suggestion = suggest_model_protocol(catalog, &case.provider_id, &case.model_id);
            match (&case.expected_protocol, &case.expected_source, &suggestion) {
                (Some(protocol), Some(source), Some(suggestion)) => {
                    assert_eq!(
                        suggestion.protocol.as_str(),
                        protocol.as_str(),
                        "protocol mismatch for {} + {}",
                        case.provider_id,
                        case.model_id
                    );
                    assert_eq!(
                        suggestion.source.as_str(),
                        source.as_str(),
                        "source mismatch for {} + {}",
                        case.provider_id,
                        case.model_id
                    );
                }
                (None, None, None) => {}
                _ => panic!(
                    "conformance mismatch for {} + {}: expected {:?}/{:?}, got {suggestion:?}",
                    case.provider_id, case.model_id, case.expected_protocol, case.expected_source
                ),
            }
        }
    }
