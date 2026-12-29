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
    ClaudeCodeCli,
    CodexCli,
}

impl ModelProtocol {
    /// Stable SQLite/wire serialization. These exact strings are also the
    /// CHECK-constraint allow-list in migration 031.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::OpenAiCompletions => "openai-completions",
            Self::OpenAiResponses => "openai-responses",
            Self::AnthropicMessages => "anthropic-messages",
            Self::ClaudeCodeCli => "claude-code-cli",
            Self::CodexCli => "codex-cli",
        }
    }

    /// True when this model executes through a local external coding CLI binary
    /// (`claude` or `codex`) rather than an in-process HTTP API adapter.
    pub const fn is_cli(self) -> bool {
        matches!(self, Self::ClaudeCodeCli | Self::CodexCli)
    }

    /// All supported protocols, in stable order.
    pub const ALL: [Self; 5] = [
        Self::OpenAiCompletions,
        Self::OpenAiResponses,
        Self::AnthropicMessages,
        Self::ClaudeCodeCli,
        Self::CodexCli,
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
#[path = "model_protocol_catalog_tests.rs"] mod tests; 
