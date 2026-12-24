use std::{
    collections::{HashMap, HashSet},
    sync::{Mutex, MutexGuard},
};

use anyhow::{anyhow, Context, Result};
use chrono::{DateTime, Utc};
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use url::Url;
use uuid::Uuid;

use crate::{
    db::AppDatabase,
    model_protocol_catalog::{
        current_catalog, suggest_model_protocol, ModelProtocol, ModelProtocolSuggestion,
    },
    services::{error::ServiceError, keystore::Keystore},
};

const MAX_PROVIDER_ID_LENGTH: usize = 64;
const MAX_PROVIDER_NAME_LENGTH: usize = 80;
const MAX_PROVIDER_BASE_URL_LENGTH: usize = 512;
const MAX_MODEL_ID_LENGTH: usize = 96;
const MAX_MODEL_LABEL_LENGTH: usize = 80;
const MAX_MODEL_DESCRIPTION_LENGTH: usize = 240;
const MAX_MODEL_CAPACITY: i64 = 10_000_000_000;
/// Sampling bounds shared with `validate_model_sampling`: temperature is the
/// inclusive API maximum 2.0, top_p the inclusive 1.0.
const MAX_MODEL_TEMPERATURE: f64 = 2.0;
const MAX_MODEL_TOP_P: f64 = 1.0;
const MIN_CREDENTIAL_LENGTH: usize = 8;
const MAX_CREDENTIAL_LENGTH: usize = 4_096;
const MAX_IMPORT_LENGTH: usize = 100_000;
const MAX_IMPORT_PREVIEWS: usize = 64;
/// Base URLs are API ROOT addresses: the protocol adapter appends
/// `/chat/completions`, `/responses` or the Anthropic Messages endpoint
/// itself. A full inference endpoint would corrupt the other protocols
/// sharing the same Provider, so the known suffixes are rejected up front.
const BASE_URL_ENDPOINT_SUFFIXES: &[&str] = &["/chat/completions", "/responses", "/messages"];

#[derive(Debug, Default)]
pub struct ProviderModelSettingsStore {
    previews: Mutex<HashMap<String, StoredImportPreview>>,
}

// PartialEq only: the snapshot embeds ProviderModelDefinition, whose optional
// sampling fields are f64, which has no Eq.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProviderModelSettingsSnapshot {
    pub revision: i64,
    pub capabilities: ProviderModelSettingsCapabilities,
    pub default_model_id: String,
    pub model_roles: ModelRoles,
    pub providers: Vec<ProviderDefinition>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ModelRoles {
    pub judge: Option<String>,
    pub direct: Option<String>,
    pub plan: Option<String>,
    pub execute: Option<String>,
    pub review: Option<String>,
    pub search: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProviderModelSettingsCapabilities {
    pub mutations: &'static str,
    pub credentials: &'static str,
    pub import: &'static str,
}

// PartialEq only: the optional sampling fields are f64, which has no Eq.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProviderDefinition {
    pub id: String,
    pub kind: String,
    pub display_name: String,
    pub base_url: String,
    pub credential: ProviderCredentialState,
    pub models: Vec<ProviderModelDefinition>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProviderCredentialState {
    pub status: String,
    pub source: Option<String>,
    pub updated_at: Option<String>,
}

// PartialEq only: the optional sampling fields are f64, which has no Eq.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProviderModelDefinition {
    pub id: String,
    pub provider_id: String,
    pub label: String,
    pub description: String,
    pub context_window: Option<i64>,
    pub max_tokens: Option<i64>,
    /// Sampling default sent as the request's top-level `temperature` key.
    /// `None` never emits the field, so the adapter default applies.
    pub temperature: Option<f64>,
    /// Sampling default sent as the request's top-level `top_p` key. `None`
    /// never emits the field, so the adapter default applies.
    pub top_p: Option<f64>,
    pub enabled: bool,
    /// The wire protocol this Model speaks. Every saved Model has one; the
    /// owning Provider only shares the connection (root address + credential).
    pub protocol: ModelProtocol,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "action")]
pub enum ProviderModelMutationInput {
    #[serde(rename = "create-provider")]
    CreateProvider {
        #[serde(rename = "expectedRevision")]
        expected_revision: i64,
        provider: ProviderDraft,
    },
    #[serde(rename = "update-provider")]
    UpdateProvider {
        #[serde(rename = "expectedRevision")]
        expected_revision: i64,
        #[serde(rename = "providerId")]
        provider_id: String,
        #[serde(rename = "displayName")]
        display_name: String,
        #[serde(rename = "baseUrl")]
        base_url: String,
    },
    #[serde(rename = "remove-provider")]
    RemoveProvider {
        #[serde(rename = "expectedRevision")]
        expected_revision: i64,
        #[serde(rename = "providerId")]
        provider_id: String,
    },
    #[serde(rename = "upsert-model")]
    UpsertModel {
        #[serde(rename = "expectedRevision")]
        expected_revision: i64,
        #[serde(rename = "providerId")]
        provider_id: String,
        model: ModelDraft,
    },
    #[serde(rename = "remove-model")]
    RemoveModel {
        #[serde(rename = "expectedRevision")]
        expected_revision: i64,
        #[serde(rename = "providerId")]
        provider_id: String,
        #[serde(rename = "modelId")]
        model_id: String,
    },
    #[serde(rename = "set-default-model")]
    SetDefaultModel {
        #[serde(rename = "expectedRevision")]
        expected_revision: i64,
        #[serde(rename = "modelId")]
        model_id: String,
    },
    #[serde(rename = "set-model-roles")]
    SetModelRoles {
        #[serde(rename = "expectedRevision")]
        expected_revision: i64,
        roles: ModelRoles,
    },
    #[serde(rename = "set-credential")]
    SetCredential {
        #[serde(rename = "expectedRevision")]
        expected_revision: i64,
        #[serde(rename = "providerId")]
        provider_id: String,
        secret: String,
    },
    #[serde(rename = "clear-credential")]
    ClearCredential {
        #[serde(rename = "expectedRevision")]
        expected_revision: i64,
        #[serde(rename = "providerId")]
        provider_id: String,
    },
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderDraft {
    pub id: String,
    pub display_name: String,
    pub base_url: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelDraft {
    pub id: String,
    pub label: String,
    pub description: String,
    pub context_window: Option<i64>,
    pub max_tokens: Option<i64>,
    pub temperature: Option<f64>,
    pub top_p: Option<f64>,
    pub enabled: bool,
    pub protocol: ModelProtocol,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderModelDiscoveryInput {
    pub provider_id: String,
    pub base_url: String,
    pub credential: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProviderModelDiscoveryCandidate {
    pub id: String,
    pub label: Option<String>,
    pub context_window: Option<i64>,
    pub max_tokens: Option<i64>,
    /// Local catalog prefill, never the result of protocol probing: the
    /// `/models` listing carries ids and capacities only.
    pub protocol_suggestion: Option<ModelProtocolSuggestion>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProviderModelDiscoveryResult {
    pub models: Vec<ProviderModelDiscoveryCandidate>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderModelImportInput {
    pub source_text: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApplyProviderModelImportInput {
    pub preview_id: String,
    pub expected_revision: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProviderModelImportPreview {
    pub id: String,
    pub base_revision: i64,
    pub can_apply: bool,
    pub has_changes: bool,
    pub counts: ProviderModelImportCounts,
    pub conflicts: Vec<ProviderModelImportIssue>,
    pub warnings: Vec<ProviderModelImportIssue>,
    pub cleared_roles: Vec<String>,
}

// PartialEq only: the embedded snapshot no longer implements Eq (f64
// sampling fields).
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ApplyProviderModelImportResult {
    pub snapshot: ProviderModelSettingsSnapshot,
    pub cleared_roles: Vec<String>,
}

impl std::ops::Deref for ApplyProviderModelImportResult {
    type Target = ProviderModelSettingsSnapshot;

    fn deref(&self) -> &Self::Target {
        &self.snapshot
    }
}

#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProviderModelImportCounts {
    pub providers_created: i64,
    pub providers_updated: i64,
    pub models_created: i64,
    pub models_updated: i64,
    pub unchanged: i64,
    pub credential_changes: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProviderModelImportIssue {
    pub code: String,
    pub message: String,
    pub provider_id: Option<String>,
    pub model_id: Option<String>,
}

#[derive(Debug, Clone)]
pub(crate) struct StoredImportPreview {
    preview: ProviderModelImportPreview,
    staged: Option<ProviderModelSettingsSnapshot>,
}

#[derive(Debug)]
pub(crate) struct ImportedDocument {
    providers: Vec<ImportedProvider>,
    default_model_id: Option<String>,
    model_roles: Option<ModelRoles>,
}

#[derive(Debug)]
struct ImportedProvider {
    id: String,
    kind: String,
    display_name: String,
    base_url: String,
    credential_present: bool,
    models: Vec<ImportedModel>,
}

#[derive(Debug)]
struct ImportedModel {
    id: String,
    label: String,
    description: String,
    context_window: Option<i64>,
    max_tokens: Option<i64>,
    temperature: Option<f64>,
    top_p: Option<f64>,
    enabled: bool,
    /// Explicit protocol from the import document. Missing values are
    /// materialized from the catalog before staging; unresolvable ones
    /// reject the import.
    protocol: Option<ModelProtocol>,
}

impl ProviderModelSettingsStore {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn load_settings(&self, db: &AppDatabase) -> Result<ProviderModelSettingsSnapshot> {
        db.with_config(load_snapshot)
    }

    pub async fn discover_models(
        &self,
        db: &AppDatabase,
        input: ProviderModelDiscoveryInput,
    ) -> Result<ProviderModelDiscoveryResult> {
        validate_provider_id(&input.provider_id)?;
        validate_base_url(&input.base_url)?;
        if let Some(credential) = input.credential.as_deref() {
            if utf16_len(credential.trim()) < MIN_CREDENTIAL_LENGTH
                || utf16_len(credential) > MAX_CREDENTIAL_LENGTH
            {
                return validation("credential");
            }
        }

        let endpoint = discovery_endpoint(&input.base_url)?;
        let proxy = crate::services::provider_http::ProviderProxy::resolve(db);
        let client = crate::services::provider_http::provider_client(
            &proxy,
            Some(std::time::Duration::from_secs(15)),
        )
        .context("create provider discovery client")?;
        let stored_credential = if input.credential.is_none() {
            load_stored_discovery_credential(db, &input.provider_id, &input.base_url)?
        } else {
            None
        };
        let effective_credential = input
            .credential
            .as_deref()
            .map(str::trim)
            .or(stored_credential.as_deref())
            .filter(|value| !value.is_empty());
        let send_discovery = |url: Url| {
            let mut request = client.get(url);
            if let Some(credential) = effective_credential {
                // The listing is always the OpenAI-compatible `/models` shape with
                // bearer auth: discovery must not guess protocols (or auth styles)
                // from the provider id. Native-Anthropic roots that do not serve
                // this shape simply yield a listing failure, and the user adds
                // models manually with a catalog suggestion.
                request = request.bearer_auth(credential);
            }
            request.send()
        };
        let mut response = send_discovery(endpoint)
            .await
            .context("request provider model discovery")?;
        if response.status() == reqwest::StatusCode::NOT_FOUND
            && crate::services::provider_http::has_empty_url_path(&input.base_url)
        {
            if let Ok(mut v1_endpoint) = Url::parse(&input.base_url) {
                v1_endpoint.set_path("/v1/models");
                if let Ok(retry_response) = send_discovery(v1_endpoint).await {
                    if retry_response.status() != reqwest::StatusCode::NOT_FOUND {
                        response = retry_response;
                    }
                }
            }
        }
        if !response.status().is_success() {
            return Err(anyhow!(
                "provider model discovery returned HTTP {}",
                response.status()
            ));
        }
        let payload: Value = response
            .json()
            .await
            .context("decode provider model discovery response")?;
        let mut result = parse_discovery_response(payload)?;
        // The listing only proves ids and capacities; protocol suggestions
        // come exclusively from the local versioned catalog.
        let catalog = current_catalog();
        for candidate in &mut result.models {
            candidate.protocol_suggestion =
                suggest_model_protocol(catalog, &input.provider_id, &candidate.id);
        }
        Ok(result)
    }

    /// Catalog-only protocol suggestion for models added by hand: the same
    /// deterministic resolver discovery uses, exposed for the model form's
    /// prefill (shown to the user, overridable, materialized on save).
    pub fn suggest_model_protocol_for(
        &self,
        provider_id: &str,
        model_id: &str,
    ) -> Result<Option<ModelProtocolSuggestion>> {
        validate_provider_id(provider_id)?;
        validate_model_id(model_id)?;
        Ok(suggest_model_protocol(
            current_catalog(),
            provider_id,
            model_id,
        ))
    }

    pub fn mutate_settings(
        &self,
        db: &AppDatabase,
        input: ProviderModelMutationInput,
    ) -> Result<ProviderModelSettingsSnapshot> {
        input.validate()?;
        let expected_revision = input.expected_revision();
        let credential_write = match &input {
            ProviderModelMutationInput::SetCredential {
                provider_id,
                secret,
                ..
            } => {
                // Trim before storing: a pasted key with a trailing newline
                // would otherwise produce a malformed Authorization header and
                // the provider would answer 401/403 forever.
                let (ciphertext, nonce) = Keystore::encrypt(secret.trim())?;
                Some((provider_id.clone(), Some((ciphertext, nonce))))
            }
            ProviderModelMutationInput::ClearCredential { provider_id, .. } => {
                Some((provider_id.clone(), None))
            }
            _ => None,
        };
        let mut previews = self.lock_previews()?;
        let snapshot = db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start provider settings mutation transaction")?;
            let current = load_snapshot(&transaction)?;
            assert_revision(&current, expected_revision)?;
            let mut next = current.clone();
            apply_mutation(&mut next, input)?;
            normalize_default_model(&mut next)?;
            normalize_model_roles(&mut next);
            validate_snapshot(&next)?;
            if next == current {
                return Ok(current);
            }
            let reset_credentials = providers_with_changed_credential_origins(&current, &next)?;
            next.revision = current.revision + 1;
            persist_snapshot(&transaction, &next)?;
            clear_credentials(&transaction, &reset_credentials)?;
            if let Some((provider_id, encrypted)) = &credential_write {
                match encrypted {
                    Some((ciphertext, nonce)) => {
                        transaction.execute(
                            "INSERT INTO provider_credential (provider_id, ciphertext, nonce, updated_at)
                             VALUES (?1, ?2, ?3, ?4)
                             ON CONFLICT(provider_id) DO UPDATE SET
                                ciphertext = excluded.ciphertext,
                                nonce = excluded.nonce,
                                updated_at = excluded.updated_at",
                            params![provider_id, ciphertext, nonce, now_iso()],
                        )?;
                    }
                    None => {
                        transaction.execute(
                            "DELETE FROM provider_credential WHERE provider_id = ?1",
                            params![provider_id],
                        )?;
                    }
                }
            }
            transaction
                .commit()
                .context("commit provider settings mutation transaction")?;
            Ok(next)
        })?;
        if snapshot.revision != expected_revision {
            previews.clear();
        }
        Ok(snapshot)
    }

    pub fn preview_import(
        &self,
        db: &AppDatabase,
        input: ProviderModelImportInput,
    ) -> Result<ProviderModelImportPreview> {
        let document = parse_import_document(&input.source_text)?;
        let mut previews = self.lock_previews()?;
        let current = db.with_config(load_snapshot)?;
        let stored = stage_import(&current, document)?;
        if previews.len() >= MAX_IMPORT_PREVIEWS {
            previews.clear();
        }
        previews.insert(stored.preview.id.clone(), stored.clone());
        Ok(stored.preview)
    }

    pub fn apply_import(
        &self,
        db: &AppDatabase,
        input: ApplyProviderModelImportInput,
    ) -> Result<ApplyProviderModelImportResult> {
        validate_apply_input(&input)?;
        let mut previews = self.lock_previews()?;
        let stored = previews.get(&input.preview_id).cloned().ok_or_else(|| {
            ServiceError::validation("previewId", "provider import preview is unavailable")
        })?;
        if !stored.preview.can_apply || stored.staged.is_none() {
            return Err(ServiceError::validation(
                "previewId",
                "provider import preview contains conflicts",
            )
            .into());
        }

        let snapshot = db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start provider import transaction")?;
            let current = load_snapshot(&transaction)?;
            assert_revision(&current, input.expected_revision)?;
            if stored.preview.base_revision != current.revision {
                return Err(ServiceError::validation(
                    "previewId",
                    "provider import preview is stale",
                )
                .into());
            }
            let mut next = stored
                .staged
                .clone()
                .context("applicable provider import preview has no staged snapshot")?;
            validate_snapshot(&next)?;
            if next == current || !stored.preview.has_changes {
                return Ok(current);
            }
            let reset_credentials = providers_with_changed_credential_origins(&current, &next)?;
            next.revision = current.revision + 1;
            persist_snapshot(&transaction, &next)?;
            clear_credentials(&transaction, &reset_credentials)?;
            transaction
                .commit()
                .context("commit provider import transaction")?;
            Ok(next)
        })?;

        previews.remove(&input.preview_id);
        if snapshot.revision != stored.preview.base_revision {
            previews.clear();
        }
        Ok(ApplyProviderModelImportResult {
            snapshot,
            cleared_roles: stored.preview.cleared_roles,
        })
    }

    fn lock_previews(&self) -> Result<MutexGuard<'_, HashMap<String, StoredImportPreview>>> {
        self.previews
            .lock()
            .map_err(|_| anyhow!("provider import preview lock poisoned"))
    }
}

#[path = "store_tail.rs"]
mod tail;
pub(crate) use self::tail::*;

#[cfg(test)]
#[path = "store_tests.rs"] mod tests; 


