//! Model-level wire protocol ownership + the versioned protocol catalog.
//!
//! Protocol belongs to the Model, not the Provider (§3 of the archived
//! protocol-ownership plan): every saved, callable Model carries an explicit
//! [`ModelProtocol`], and
//! the Provider only shares connection facts (API root address, credential,
//! proxy). This module is the single definition site for the enum — SQLite
//! encoding, serde/Tauri serialization and adapter dispatch all derive from it,
//! so no store or consumer re-implements string matching.
//!
//! The catalog half provides the DSH-style known-model resolution: a generated,
//! append-only snapshot of pi-ai's builtin provider/model table (see
//! `scripts/generate-model-protocol-catalog.mjs` and
//! `resources/model-protocol-catalog/`). It is embedded at compile time and
//! parsed lazily; the app runtime never loads the pi-ai SDK. Catalog hits are
//! *suggestions only* — visible, overridable, and materialized into
//! `model.protocol` at save/import/migration time. The catalog never
//! participates in runtime inheritance.

use std::sync::OnceLock;

use serde::{Deserialize, Serialize};

/// The wire protocols NonaCode can speak. Exhaustive matching over this enum
/// is the project's "API map": there is deliberately no default branch, and an
/// unknown value fails closed everywhere it is parsed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum ModelProtocol {
    OpenAiCompletions,
    OpenAiResponses,
    AnthropicMessages,
}

impl ModelProtocol {
    /// Stable SQLite/wire serialization. These exact strings are also the
    /// CHECK-constraint allow-list in migration 028.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::OpenAiCompletions => "openai-completions",
            Self::OpenAiResponses => "openai-responses",
            Self::AnthropicMessages => "anthropic-messages",
        }
    }

    /// All supported protocols, in stable order.
    pub const ALL: [Self; 3] = [
        Self::OpenAiCompletions,
        Self::OpenAiResponses,
        Self::AnthropicMessages,
    ];

    /// Case-sensitive parse. `None` for anything unknown — callers must fail
    /// closed rather than guess a default.
    pub fn parse(value: &str) -> Option<Self> {
        Self::ALL
            .into_iter()
            .find(|protocol| protocol.as_str() == value)
    }
}

impl std::fmt::Display for ModelProtocol {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(self.as_str())
    }
}

impl Serialize for ModelProtocol {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(self.as_str())
    }
}

impl<'de> Deserialize<'de> for ModelProtocol {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = String::deserialize(deserializer)?;
        Self::parse(&value)
            .ok_or_else(|| serde::de::Error::custom(format!("unknown model protocol: {value}")))
    }
}

/// Where a catalog suggestion came from. The ordering matters: exact provider
/// hits beat provider-wide uniformity, which (for providers absent from the
/// catalog) beats the global model consensus.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum ModelProtocolSuggestionSource {
    ProviderModelExact,
    ProviderCatalogUniform,
    GlobalModelConsensus,
}

impl ModelProtocolSuggestionSource {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::ProviderModelExact => "provider-model-exact",
            Self::ProviderCatalogUniform => "provider-catalog-uniform",
            Self::GlobalModelConsensus => "global-model-consensus",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "provider-model-exact" => Some(Self::ProviderModelExact),
            "provider-catalog-uniform" => Some(Self::ProviderCatalogUniform),
            "global-model-consensus" => Some(Self::GlobalModelConsensus),
            _ => None,
        }
    }
}

/// A catalog-derived protocol prefill. Always advisory: the user can override
/// it before saving, and the saved value is what runs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelProtocolSuggestion {
    pub protocol: ModelProtocol,
    pub source: ModelProtocolSuggestionSource,
    pub catalog_version: String,
}

// ---------------------------------------------------------------------------
// Catalog
// ---------------------------------------------------------------------------

/// The v1 catalog snapshot (pi-ai 0.84.2). Migration 028 permanently references
/// this snapshot; the "current" catalog is only allowed to move forward through
/// new append-only versions.
pub const V1_CATALOG_JSON: &str = include_str!(
    "../../resources/model-protocol-catalog/v1-earendil-works-pi-ai-0.84.2.generated.json"
);

/// Parsed projection of one catalog provider.
#[derive(Debug, Clone, Serialize, Deserialize)]
struct CatalogProvider {
    id: String,
    models: Vec<CatalogModel>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct CatalogModel {
    id: String,
    /// Raw upstream API string. Kept verbatim (including APIs NonaCode cannot
    /// speak) so conflict detection can distinguish "unsupported" from
    /// "conflicting"; only the three supported protocols become suggestions.
    api: String,
}

/// A parsed, validated protocol catalog snapshot.
#[derive(Debug, Clone)]
pub struct ModelProtocolCatalog {
    catalog_version: String,
    providers: Vec<CatalogProvider>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CatalogFile {
    schema_version: i64,
    catalog_version: String,
    providers: Vec<CatalogProvider>,
}

impl ModelProtocolCatalog {
    /// Parses and validates a generated catalog document. Duplicated provider
    /// or model ids are rejected: the generator guarantees uniqueness and a
    /// violation would make resolution non-deterministic.
    pub fn from_json(source: &str) -> Result<Self, String> {
        let file: CatalogFile = serde_json::from_str(source)
            .map_err(|error| format!("catalog JSON is invalid: {error}"))?;
        if file.schema_version != 1 {
            return Err(format!(
                "unsupported catalog schema version: {}",
                file.schema_version
            ));
        }
        let mut seen_providers = std::collections::HashSet::new();
        for provider in &file.providers {
            if !seen_providers.insert(provider.id.as_str()) {
                return Err(format!(
                    "catalog provider id is duplicated: {}",
                    provider.id
                ));
            }
            let mut seen_models = std::collections::HashSet::new();
            for model in &provider.models {
                if model.id.is_empty() || model.api.is_empty() {
                    return Err(format!(
                        "catalog provider {} has an empty model id/api",
                        provider.id
                    ));
                }
                if !seen_models.insert(model.id.as_str()) {
                    return Err(format!(
                        "catalog provider {} duplicates model id {}",
                        provider.id, model.id
                    ));
                }
            }
        }
        Ok(Self {
            catalog_version: file.catalog_version,
            providers: file.providers,
        })
    }

    #[allow(dead_code)]
    pub fn catalog_version(&self) -> &str {
        &self.catalog_version
    }

    fn provider(&self, provider_id: &str) -> Option<&CatalogProvider> {
        // Case-sensitive exact match, mirroring DSH's catalog index.
        self.providers
            .iter()
            .find(|provider| provider.id == provider_id)
    }

    /// The distinct raw APIs used by every model of a catalog provider.
    fn provider_apis<'a>(&self, provider: &'a CatalogProvider) -> Vec<&'a str> {
        let mut apis: Vec<&'a str> = Vec::new();
        for model in &provider.models {
            if !apis.contains(&model.api.as_str()) {
                apis.push(model.api.as_str());
            }
        }
        apis
    }

    /// Distinct raw APIs of every exact model-id hit across the whole catalog.
    fn global_model_apis(&self, model_id: &str) -> Vec<&str> {
        let mut apis: Vec<&str> = Vec::new();
        for provider in &self.providers {
            for model in &provider.models {
                if model.id == model_id && !apis.contains(&model.api.as_str()) {
                    apis.push(model.api.as_str());
                }
            }
        }
        apis
    }
}

/// The catalog version the app currently uses for form prefill, discovery
/// enrichment and import materialization.
pub fn current_catalog() -> &'static ModelProtocolCatalog {
    static CATALOG: OnceLock<ModelProtocolCatalog> = OnceLock::new();
    CATALOG.get_or_init(|| {
        ModelProtocolCatalog::from_json(V1_CATALOG_JSON)
            .unwrap_or_else(|error| panic!("embedded model protocol catalog is invalid: {error}"))
    })
}

/// The catalog snapshot locked by migration 028. Published migrations keep the
/// snapshot they shipped with, so later catalog upgrades never rewrite history.
pub fn migration_028_catalog() -> &'static ModelProtocolCatalog {
    static CATALOG: OnceLock<ModelProtocolCatalog> = OnceLock::new();
    CATALOG.get_or_init(|| {
        ModelProtocolCatalog::from_json(V1_CATALOG_JSON).unwrap_or_else(|error| {
            panic!("migration 028 model protocol catalog is invalid: {error}")
        })
    })
}

/// Deterministic protocol resolution over a catalog snapshot.
///
/// Priority (§9.1 of the archived protocol-ownership plan):
/// 1. `provider-model-exact` — provider id AND model id hit the catalog with a
///    supported API;
/// 2. `provider-catalog-uniform` — the provider id hits the catalog, the model
///    id does not, and every model of that provider catalog uses one supported
///    API (DSH `sharedCatalogApi()` semantics);
/// 3. `global-model-consensus` — only when the provider id has NO catalog
///    entry (typical custom relay): the model id's exact matches across the
///    whole catalog agree on one supported API;
/// 4. otherwise no suggestion — the user must choose manually.
///
/// Matching is case-sensitive on raw ids. Name/label similarity, prefix,
/// family or base-URL guessing is strictly out of scope.
pub fn suggest_model_protocol(
    catalog: &ModelProtocolCatalog,
    provider_id: &str,
    model_id: &str,
) -> Option<ModelProtocolSuggestion> {
    if let Some(provider) = catalog.provider(provider_id) {
        if let Some(model) = provider.models.iter().find(|model| model.id == model_id) {
            return ModelProtocol::parse(&model.api).map(|protocol| ModelProtocolSuggestion {
                protocol,
                source: ModelProtocolSuggestionSource::ProviderModelExact,
                catalog_version: catalog.catalog_version.clone(),
            });
        }
        let apis = catalog.provider_apis(provider);
        if apis.len() == 1 {
            return ModelProtocol::parse(apis[0]).map(|protocol| ModelProtocolSuggestion {
                protocol,
                source: ModelProtocolSuggestionSource::ProviderCatalogUniform,
                catalog_version: catalog.catalog_version.clone(),
            });
        }
        // Known provider, unknown model, mixed catalog: no suggestion.
        return None;
    }
    // Unknown provider (custom relay): fall back to a global model consensus.
    let apis = catalog.global_model_apis(model_id);
    if apis.len() == 1 {
        return ModelProtocol::parse(apis[0]).map(|protocol| ModelProtocolSuggestion {
            protocol,
            source: ModelProtocolSuggestionSource::GlobalModelConsensus,
            catalog_version: catalog.catalog_version.clone(),
        });
    }
    None
}

#[cfg(test)]
mod tests {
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
}
