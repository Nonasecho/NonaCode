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

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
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

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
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

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProviderModelDefinition {
    pub id: String,
    pub provider_id: String,
    pub label: String,
    pub description: String,
    pub context_window: Option<i64>,
    pub max_tokens: Option<i64>,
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

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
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
struct StoredImportPreview {
    preview: ProviderModelImportPreview,
    staged: Option<ProviderModelSettingsSnapshot>,
}

#[derive(Debug)]
struct ImportedDocument {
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
            .or(stored_credential.as_deref());
        let mut request = client.get(endpoint);
        if let Some(credential) = effective_credential.filter(|value| !value.is_empty()) {
            // The listing is always the OpenAI-compatible `/models` shape with
            // bearer auth: discovery must not guess protocols (or auth styles)
            // from the provider id. Native-Anthropic roots that do not serve
            // this shape simply yield a listing failure, and the user adds
            // models manually with a catalog suggestion.
            request = request.bearer_auth(credential);
        }
        let response = request
            .send()
            .await
            .context("request provider model discovery")?;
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

impl ProviderModelMutationInput {
    fn expected_revision(&self) -> i64 {
        match self {
            Self::CreateProvider {
                expected_revision, ..
            }
            | Self::UpdateProvider {
                expected_revision, ..
            }
            | Self::RemoveProvider {
                expected_revision, ..
            }
            | Self::UpsertModel {
                expected_revision, ..
            }
            | Self::RemoveModel {
                expected_revision, ..
            }
            | Self::SetDefaultModel {
                expected_revision, ..
            }
            | Self::SetModelRoles {
                expected_revision, ..
            }
            | Self::SetCredential {
                expected_revision, ..
            }
            | Self::ClearCredential {
                expected_revision, ..
            } => *expected_revision,
        }
    }

    fn validate(&self) -> Result<()> {
        if self.expected_revision() < 1 {
            return validation("expectedRevision");
        }
        match self {
            Self::CreateProvider { provider, .. } => validate_provider_draft(provider),
            Self::UpdateProvider {
                provider_id,
                display_name,
                base_url,
                ..
            } => {
                validate_provider_id(provider_id)?;
                validate_display_name(display_name)?;
                validate_base_url(base_url)
            }
            Self::RemoveProvider { provider_id, .. }
            | Self::ClearCredential { provider_id, .. } => validate_provider_id(provider_id),
            Self::UpsertModel {
                provider_id, model, ..
            } => {
                validate_provider_id(provider_id)?;
                validate_model_draft(model)
            }
            Self::RemoveModel {
                provider_id,
                model_id,
                ..
            } => {
                validate_provider_id(provider_id)?;
                validate_model_id(model_id)
            }
            Self::SetDefaultModel { model_id, .. } => validate_model_id(model_id),
            Self::SetModelRoles { roles, .. } => validate_model_role_ids(roles, "roles"),
            Self::SetCredential {
                provider_id,
                secret,
                ..
            } => {
                validate_provider_id(provider_id)?;
                if utf16_len(secret.trim()) < MIN_CREDENTIAL_LENGTH
                    || utf16_len(secret) > MAX_CREDENTIAL_LENGTH
                {
                    return validation("secret");
                }
                Ok(())
            }
        }
    }
}

fn apply_mutation(
    snapshot: &mut ProviderModelSettingsSnapshot,
    input: ProviderModelMutationInput,
) -> Result<()> {
    match input {
        ProviderModelMutationInput::CreateProvider { provider, .. } => {
            if snapshot.providers.iter().any(|item| item.id == provider.id) {
                return Err(ServiceError::conflict(
                    "provider",
                    "provider settings already contain this provider",
                )
                .into());
            }
            snapshot.providers.push(ProviderDefinition {
                id: provider.id,
                kind: "custom".to_owned(),
                display_name: provider.display_name,
                base_url: provider.base_url,
                credential: missing_credential(),
                models: Vec::new(),
            });
        }
        ProviderModelMutationInput::UpdateProvider {
            provider_id,
            display_name,
            base_url,
            ..
        } => {
            let provider = require_provider_mut(snapshot, &provider_id)?;
            if !credential_origins_match(&provider.base_url, &base_url)? {
                provider.credential = missing_credential();
            }
            provider.display_name = display_name;
            provider.base_url = base_url;
        }
        ProviderModelMutationInput::RemoveProvider { provider_id, .. } => {
            let provider = require_provider(snapshot, &provider_id)?;
            if provider.kind != "custom" {
                return validation("providerId");
            }
            snapshot.providers.retain(|item| item.id != provider_id);
        }
        ProviderModelMutationInput::UpsertModel {
            provider_id, model, ..
        } => {
            if let Some(owner) = find_model_owner(snapshot, &model.id) {
                if owner.id != provider_id {
                    return Err(ServiceError::conflict(
                        "model",
                        "provider settings model belongs to another provider",
                    )
                    .into());
                }
            }
            let provider = require_provider_mut(snapshot, &provider_id)?;
            if let Some(existing) = provider.models.iter_mut().find(|item| item.id == model.id) {
                existing.label = model.label;
                existing.description = model.description;
                existing.context_window = model.context_window;
                existing.max_tokens = model.max_tokens;
                existing.enabled = model.enabled;
                // Editing the protocol only affects future requests: in-flight
                // streams keep the route snapshot they were started with.
                existing.protocol = model.protocol;
            } else {
                provider.models.push(ProviderModelDefinition {
                    id: model.id,
                    provider_id,
                    label: model.label,
                    description: model.description,
                    context_window: model.context_window,
                    max_tokens: model.max_tokens,
                    enabled: model.enabled,
                    protocol: model.protocol,
                });
            }
        }
        ProviderModelMutationInput::RemoveModel {
            provider_id,
            model_id,
            ..
        } => {
            let provider = require_provider_mut(snapshot, &provider_id)?;
            if !provider.models.iter().any(|item| item.id == model_id) {
                return Err(
                    ServiceError::not_found("model", "provider model was not found").into(),
                );
            }
            provider.models.retain(|item| item.id != model_id);
        }
        ProviderModelMutationInput::SetDefaultModel { model_id, .. } => {
            let (_, model) = find_model(snapshot, &model_id)
                .ok_or_else(|| ServiceError::not_found("model", "provider model was not found"))?;
            if !model.enabled {
                return validation("modelId");
            }
            snapshot.default_model_id = model_id;
        }
        ProviderModelMutationInput::SetModelRoles { roles, .. } => {
            validate_model_role_targets(snapshot, &snapshot.model_roles, &roles, "roles")?;
            snapshot.model_roles = roles;
        }
        ProviderModelMutationInput::SetCredential { provider_id, .. } => {
            let provider = require_provider_mut(snapshot, &provider_id)?;
            provider.credential = ProviderCredentialState {
                status: "configured".to_owned(),
                source: Some("keystore".to_owned()),
                updated_at: Some(now_iso()),
            };
        }
        ProviderModelMutationInput::ClearCredential { provider_id, .. } => {
            require_provider_mut(snapshot, &provider_id)?.credential = missing_credential();
        }
    }
    Ok(())
}

fn stage_import(
    current: &ProviderModelSettingsSnapshot,
    document: ImportedDocument,
) -> Result<StoredImportPreview> {
    let mut staged = current.clone();
    let mut counts = ProviderModelImportCounts::default();
    let mut conflicts = Vec::new();
    let warnings = vec![import_issue(
        "non-destructive",
        "Providers and Models omitted from the import remain unchanged.",
        None,
        None,
    )];

    for imported in document.providers {
        let existing_index = staged
            .providers
            .iter()
            .position(|item| item.id == imported.id);
        if let Some(index) = existing_index {
            if staged.providers[index].kind != imported.kind {
                conflicts.push(import_issue(
                    "provider-kind-conflict",
                    "An import cannot change an existing Provider kind.",
                    Some(imported.id),
                    None,
                ));
                continue;
            }
        } else if imported.kind != "custom" {
            conflicts.push(import_issue(
                "unknown-built-in-provider",
                "An import cannot create a built-in Provider.",
                Some(imported.id),
                None,
            ));
            continue;
        }

        let (provider_index, mut provider_changed) = match existing_index {
            Some(index) => (index, false),
            None => {
                staged.providers.push(ProviderDefinition {
                    id: imported.id.clone(),
                    kind: "custom".to_owned(),
                    display_name: imported.display_name.clone(),
                    base_url: imported.base_url.clone(),
                    credential: missing_credential(),
                    models: Vec::new(),
                });
                counts.providers_created += 1;
                (staged.providers.len() - 1, true)
            }
        };

        {
            let provider = &mut staged.providers[provider_index];
            if !credential_origins_match(&provider.base_url, &imported.base_url)? {
                provider.credential = missing_credential();
                provider_changed = true;
            }
            provider_changed |=
                assign_if_changed(&mut provider.display_name, imported.display_name);
            provider_changed |= assign_if_changed(&mut provider.base_url, imported.base_url);
            if imported.credential_present && provider.credential.status != "configured" {
                provider.credential = ProviderCredentialState {
                    status: "configured".to_owned(),
                    source: Some("mock-import".to_owned()),
                    updated_at: Some(now_iso()),
                };
                counts.credential_changes += 1;
                provider_changed = true;
            }
        }

        let catalog = current_catalog();
        let imported_provider_id = imported.id.clone();
        for imported_model in imported.models {
            if let Some(owner) = find_model_owner(&staged, &imported_model.id) {
                if owner.id != imported_provider_id {
                    return validation("sourceText");
                }
            }
            // A missing model protocol is materialized from the same
            // deterministic catalog resolver migration 028 uses; the user's
            // explicit value always wins. Models the catalog cannot classify
            // reject the import instead of inheriting anything.
            let protocol = match imported_model.protocol {
                Some(protocol) => protocol,
                None => {
                    match suggest_model_protocol(catalog, &imported_provider_id, &imported_model.id)
                    {
                        Some(suggestion) => suggestion.protocol,
                        None => {
                            conflicts.push(import_issue(
                            "model-protocol-unresolved",
                            "The model has no protocol and the catalog cannot suggest one; set protocol explicitly.",
                            Some(imported_provider_id.clone()),
                            Some(imported_model.id),
                        ));
                            continue;
                        }
                    }
                }
            };
            let provider = &mut staged.providers[provider_index];
            if let Some(model) = provider
                .models
                .iter_mut()
                .find(|item| item.id == imported_model.id)
            {
                let mut model_changed = false;
                model_changed |= assign_if_changed(&mut model.label, imported_model.label);
                model_changed |=
                    assign_if_changed(&mut model.description, imported_model.description);
                model_changed |=
                    assign_if_changed(&mut model.context_window, imported_model.context_window);
                model_changed |=
                    assign_if_changed(&mut model.max_tokens, imported_model.max_tokens);
                model_changed |= assign_if_changed(&mut model.enabled, imported_model.enabled);
                model_changed |= assign_if_changed(&mut model.protocol, protocol);
                if model_changed {
                    counts.models_updated += 1;
                    provider_changed = true;
                } else {
                    counts.unchanged += 1;
                }
            } else {
                provider.models.push(ProviderModelDefinition {
                    id: imported_model.id,
                    provider_id: imported_provider_id.clone(),
                    label: imported_model.label,
                    description: imported_model.description,
                    context_window: imported_model.context_window,
                    max_tokens: imported_model.max_tokens,
                    enabled: imported_model.enabled,
                    protocol,
                });
                counts.models_created += 1;
                provider_changed = true;
            }
        }

        if existing_index.is_some() {
            if provider_changed {
                counts.providers_updated += 1;
            } else {
                counts.unchanged += 1;
            }
        }
    }

    if let Some(default_model_id) = document.default_model_id {
        let (_, model) = find_model(&staged, &default_model_id).ok_or_else(|| {
            ServiceError::validation("sourceText", "import default is unavailable")
        })?;
        if !model.enabled {
            return validation("sourceText");
        }
        staged.default_model_id = default_model_id;
    }
    let cleared_roles = if let Some(model_roles) = document.model_roles {
        let previous_roles = staged.model_roles.clone();
        validate_model_role_targets(&staged, &current.model_roles, &model_roles, "sourceText")?;
        staged.model_roles = model_roles;
        previous_roles
            .iter()
            .into_iter()
            .filter_map(|(role, previous_model_id)| {
                let next_model_id = match role {
                    "judge" => &staged.model_roles.judge,
                    "direct" => &staged.model_roles.direct,
                    "plan" => &staged.model_roles.plan,
                    "execute" => &staged.model_roles.execute,
                    "review" => &staged.model_roles.review,
                    "search" => &staged.model_roles.search,
                    _ => unreachable!("canonical model role"),
                };
                (previous_model_id.is_some() && next_model_id.is_none()).then(|| role.to_owned())
            })
            .collect()
    } else {
        unavailable_model_roles(&staged)
    };
    normalize_default_model(&mut staged)?;
    normalize_model_roles(&mut staged);
    validate_snapshot(&staged)?;
    let has_changes = staged != *current;
    let preview = ProviderModelImportPreview {
        id: format!("provider-import-{}", Uuid::new_v4()),
        base_revision: current.revision,
        can_apply: conflicts.is_empty(),
        has_changes,
        counts,
        conflicts,
        warnings,
        cleared_roles,
    };
    Ok(StoredImportPreview {
        staged: preview.can_apply.then_some(staged),
        preview,
    })
}

fn parse_import_document(source_text: &str) -> Result<ImportedDocument> {
    if source_text.trim().is_empty() || utf16_len(source_text) > MAX_IMPORT_LENGTH {
        return validation("sourceText");
    }
    let value: Value = serde_json::from_str(source_text).map_err(|_| {
        ServiceError::validation("sourceText", "provider import document is invalid")
    })?;
    let object = value.as_object().ok_or_else(|| {
        ServiceError::validation("sourceText", "provider import document is invalid")
    })?;
    if object.get("version").and_then(Value::as_i64) != Some(1) {
        return validation("sourceText");
    }
    let provider_values = object
        .get("providers")
        .and_then(Value::as_array)
        .ok_or_else(|| {
            ServiceError::validation("sourceText", "provider import document is invalid")
        })?;
    let mut provider_ids = HashSet::new();
    let mut model_ids = HashSet::new();
    let mut providers = Vec::with_capacity(provider_values.len());
    for provider_value in provider_values {
        let provider = provider_value.as_object().ok_or_else(|| {
            ServiceError::validation("sourceText", "provider import document is invalid")
        })?;
        let id = import_string(provider.get("id"))?;
        validate_provider_id(&id)?;
        if !provider_ids.insert(id.clone()) {
            return validation("sourceText");
        }
        let kind = import_string(provider.get("kind"))?;
        if kind != "built-in" && kind != "custom" {
            return validation("sourceText");
        }
        let display_name = import_string(provider.get("displayName"))?;
        validate_display_name(&display_name)?;
        let base_url = import_string(provider.get("baseUrl"))?;
        validate_base_url(&base_url)?;
        // The import contract is the new model-owned-protocol shape: a
        // Provider-level protocol field is a removed concept and is rejected
        // outright instead of being aliased or silently migrated.
        if provider.get("protocol").is_some() {
            return Err(ServiceError::validation(
                "sourceText",
                "provider protocol has been removed; set protocol on each model",
            )
            .into());
        }
        let credential_present = match provider.get("credential") {
            None => false,
            Some(Value::String(secret))
                if !secret.trim().is_empty() && utf16_len(secret) <= MAX_CREDENTIAL_LENGTH =>
            {
                true
            }
            Some(_) => return validation("sourceText"),
        };
        let model_values = provider
            .get("models")
            .and_then(Value::as_array)
            .ok_or_else(|| {
                ServiceError::validation("sourceText", "provider import document is invalid")
            })?;
        let mut models = Vec::with_capacity(model_values.len());
        for model_value in model_values {
            let model = model_value.as_object().ok_or_else(|| {
                ServiceError::validation("sourceText", "provider import document is invalid")
            })?;
            let model_id = import_string(model.get("id"))?;
            validate_model_id(&model_id)?;
            if !model_ids.insert(model_id.clone()) {
                return validation("sourceText");
            }
            let label = import_string(model.get("label"))?;
            validate_model_label(&label)?;
            let description = import_string_allow_empty(model.get("description"))?;
            validate_model_description(&description)?;
            let model_enabled = model
                .get("enabled")
                .and_then(Value::as_bool)
                .ok_or_else(|| {
                    ServiceError::validation("sourceText", "provider import document is invalid")
                })?;
            let context_window = import_capacity(model.get("contextWindow"))?;
            let max_tokens = import_capacity(model.get("maxTokens"))?;
            // Optional but, when present, must be one of the supported
            // protocols — an unknown value rejects the import rather than
            // falling back to a default.
            let protocol = match model.get("protocol") {
                None => None,
                Some(value) => {
                    let text = value.as_str().ok_or_else(|| {
                        ServiceError::validation(
                            "sourceText",
                            "provider import model protocol is invalid",
                        )
                    })?;
                    Some(ModelProtocol::parse(text).ok_or_else(|| {
                        ServiceError::validation(
                            "sourceText",
                            "provider import model protocol is invalid",
                        )
                    })?)
                }
            };
            models.push(ImportedModel {
                id: model_id,
                label,
                description,
                context_window,
                max_tokens,
                enabled: model_enabled,
                protocol,
            });
        }
        providers.push(ImportedProvider {
            id,
            kind,
            display_name,
            base_url,
            credential_present,
            models,
        });
    }
    let default_model_id = match object.get("defaultModelId") {
        None => None,
        Some(value) => {
            let id = import_string(Some(value))?;
            validate_model_id(&id)?;
            Some(id)
        }
    };
    let model_roles = object
        .get("modelRoles")
        .map(parse_import_model_roles)
        .transpose()?;
    Ok(ImportedDocument {
        providers,
        default_model_id,
        model_roles,
    })
}

pub(crate) fn load_snapshot(connection: &Connection) -> Result<ProviderModelSettingsSnapshot> {
    let state = connection
        .query_row(
            "SELECT revision, default_model_id
             FROM provider_model_settings_state WHERE singleton_id = 1",
            [],
            |row| Ok((row.get::<_, i64>(0)?, row.get::<_, Option<String>>(1)?)),
        )
        .optional()
        .context("query provider settings state")?
        .ok_or_else(|| {
            ServiceError::not_found("provider_settings", "provider settings state is missing")
        })?;

    let mut model_roles = ModelRoles::default();
    let mut role_statement = connection
        .prepare("SELECT role, model_id FROM provider_model_role ORDER BY role ASC")
        .context("prepare provider model role query")?;
    let role_rows = role_statement
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })
        .context("query provider model roles")?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    for (role, model_id) in role_rows {
        model_roles.set(&role, Some(model_id))?;
    }

    let mut provider_statement = connection
        .prepare(
            "SELECT id, kind, display_name, base_url,
                    credential_status, credential_source, credential_updated_at
             FROM provider_model_provider ORDER BY sort_order ASC",
        )
        .context("prepare provider settings query")?;
    let mut providers = provider_statement
        .query_map([], read_provider_row)
        .context("query provider settings")?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    drop(provider_statement);

    let mut model_statement = connection
        .prepare(
            "SELECT id, provider_id, label, description, context_window, max_tokens, enabled,
                    protocol
             FROM provider_model_model ORDER BY provider_id ASC, sort_order ASC",
        )
        .context("prepare provider model query")?;
    let models = model_statement
        .query_map([], read_model_row)
        .context("query provider models")?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    for model in models {
        let provider = providers
            .iter_mut()
            .find(|item| item.id == model.provider_id)
            .context("provider model owner is missing")?;
        provider.models.push(model);
    }

    let snapshot = ProviderModelSettingsSnapshot {
        revision: state.0,
        capabilities: capabilities(),
        // A NULL default is the "no Model configured" state; the wire shape
        // keeps a plain string, so NULL maps to "".
        default_model_id: state.1.unwrap_or_default(),
        model_roles,
        providers,
    };
    validate_snapshot(&snapshot)?;
    Ok(snapshot)
}

fn read_provider_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ProviderDefinition> {
    Ok(ProviderDefinition {
        id: row.get(0)?,
        kind: row.get(1)?,
        display_name: row.get(2)?,
        base_url: row.get(3)?,
        credential: ProviderCredentialState {
            status: row.get(4)?,
            source: row.get(5)?,
            updated_at: row.get(6)?,
        },
        models: Vec::new(),
    })
}

fn read_model_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ProviderModelDefinition> {
    let protocol_text: String = row.get(7)?;
    Ok(ProviderModelDefinition {
        id: row.get(0)?,
        provider_id: row.get(1)?,
        label: row.get(2)?,
        description: row.get(3)?,
        context_window: row.get(4)?,
        max_tokens: row.get(5)?,
        enabled: row.get::<_, i64>(6)? != 0,
        // Fail closed: an unknown stored protocol is a corrupted row, never
        // a signal to guess OpenAI Completions.
        protocol: ModelProtocol::parse(&protocol_text).ok_or_else(|| {
            rusqlite::Error::FromSqlConversionFailure(
                7,
                rusqlite::types::Type::Text,
                format!("unknown model protocol: {protocol_text}").into(),
            )
        })?,
    })
}

fn persist_snapshot(
    transaction: &Transaction<'_>,
    snapshot: &ProviderModelSettingsSnapshot,
) -> Result<()> {
    let credentials = {
        let mut statement = transaction.prepare(
            "SELECT provider_id, ciphertext, nonce, updated_at FROM provider_credential",
        )?;
        let rows = statement
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, Vec<u8>>(1)?,
                    row.get::<_, Vec<u8>>(2)?,
                    row.get::<_, String>(3)?,
                ))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        rows
    };
    transaction
        .execute("DELETE FROM provider_model_role", [])
        .context("clear provider model roles")?;
    transaction
        .execute("DELETE FROM provider_model_settings_state", [])
        .context("clear provider settings state")?;
    transaction
        .execute("DELETE FROM provider_model_model", [])
        .context("clear provider models")?;
    transaction
        .execute("DELETE FROM provider_model_provider", [])
        .context("clear providers")?;

    for (provider_order, provider) in snapshot.providers.iter().enumerate() {
        transaction
            .execute(
                "INSERT INTO provider_model_provider (
                    id, sort_order, kind, display_name, base_url,
                    credential_status, credential_source, credential_updated_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![
                    provider.id,
                    provider_order as i64,
                    provider.kind,
                    provider.display_name,
                    provider.base_url,
                    provider.credential.status,
                    provider.credential.source,
                    provider.credential.updated_at,
                ],
            )
            .context("insert provider settings row")?;
        for (model_order, model) in provider.models.iter().enumerate() {
            transaction
                .execute(
                    "INSERT INTO provider_model_model (
                        id, provider_id, sort_order, label, description,
                        context_window, max_tokens, enabled, protocol
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                    params![
                        model.id,
                        provider.id,
                        model_order as i64,
                        model.label,
                        model.description,
                        model.context_window,
                        model.max_tokens,
                        i64::from(model.enabled),
                        model.protocol.as_str(),
                    ],
                )
                .context("insert provider model row")?;
        }
    }
    let retained_provider_ids = snapshot
        .providers
        .iter()
        .map(|provider| provider.id.as_str())
        .collect::<HashSet<_>>();
    for (provider_id, ciphertext, nonce, updated_at) in credentials {
        if !retained_provider_ids.contains(provider_id.as_str()) {
            continue;
        }
        transaction.execute(
            "INSERT INTO provider_credential (provider_id, ciphertext, nonce, updated_at)
             VALUES (?1, ?2, ?3, ?4)",
            params![provider_id, ciphertext, nonce, updated_at],
        )?;
    }
    let persisted_default = Some(snapshot.default_model_id.as_str())
        .filter(|default_model_id| !default_model_id.is_empty());
    transaction
        .execute(
            "INSERT INTO provider_model_settings_state (singleton_id, revision, default_model_id)
             VALUES (1, ?1, ?2)",
            params![snapshot.revision, persisted_default],
        )
        .context("insert provider settings state")?;
    for (role, model_id) in snapshot.model_roles.iter() {
        if let Some(model_id) = model_id {
            transaction
                .execute(
                    "INSERT INTO provider_model_role (role, model_id) VALUES (?1, ?2)",
                    params![role, model_id],
                )
                .context("insert provider model role")?;
        }
    }
    Ok(())
}

fn providers_with_changed_credential_origins(
    current: &ProviderModelSettingsSnapshot,
    next: &ProviderModelSettingsSnapshot,
) -> Result<Vec<String>> {
    let next_providers = next
        .providers
        .iter()
        .map(|provider| (provider.id.as_str(), provider))
        .collect::<HashMap<_, _>>();
    current
        .providers
        .iter()
        .filter_map(|provider| {
            next_providers
                .get(provider.id.as_str())
                .map(|next_provider| (provider, *next_provider))
        })
        .filter_map(|(provider, next_provider)| {
            match credential_origins_match(&provider.base_url, &next_provider.base_url) {
                Ok(true) => None,
                Ok(false) => Some(Ok(provider.id.clone())),
                Err(error) => Some(Err(error)),
            }
        })
        .collect()
}

fn clear_credentials(transaction: &Transaction<'_>, provider_ids: &[String]) -> Result<()> {
    for provider_id in provider_ids {
        transaction.execute(
            "DELETE FROM provider_credential WHERE provider_id = ?1",
            params![provider_id],
        )?;
    }
    Ok(())
}

fn credential_origins_match(left: &str, right: &str) -> Result<bool> {
    let left = Url::parse(left).context("parse existing provider credential origin")?;
    let right = Url::parse(right).context("parse updated provider credential origin")?;
    Ok(left.origin() == right.origin())
}

fn validate_snapshot(snapshot: &ProviderModelSettingsSnapshot) -> Result<()> {
    // Zero Providers is a legal state: a fresh install has nothing configured
    // and the user adds Providers by hand.
    if snapshot.revision < 1 {
        return validation("snapshot");
    }
    let mut provider_ids = HashSet::new();
    let mut model_ids = HashSet::new();
    let mut enabled_model_ids = HashSet::new();
    let mut default_enabled = false;
    for provider in &snapshot.providers {
        validate_provider_id(&provider.id)?;
        if !provider_ids.insert(provider.id.as_str()) {
            return validation("snapshot");
        }
        if provider.kind != "built-in" && provider.kind != "custom" {
            return validation("snapshot");
        }
        validate_display_name(&provider.display_name)?;
        validate_base_url(&provider.base_url)?;
        validate_credential(&provider.credential)?;
        for model in &provider.models {
            validate_model_id(&model.id)?;
            if !model_ids.insert(model.id.as_str()) || model.provider_id != provider.id {
                return validation("snapshot");
            }
            validate_model_label(&model.label)?;
            validate_model_description(&model.description)?;
            validate_model_capacity(model.context_window)?;
            validate_model_capacity(model.max_tokens)?;
            // `protocol` is the typed `ModelProtocol` enum: representation
            // guarantees it is one of the supported protocols. There is
            // intentionally no default or inheritance to validate against.
            if model.id == snapshot.default_model_id && model.enabled {
                default_enabled = true;
            }
            if model.enabled {
                enabled_model_ids.insert(model.id.as_str());
            }
        }
    }
    if !snapshot.default_model_id.is_empty() && !default_enabled {
        return validation("defaultModelId");
    }
    validate_model_role_ids(&snapshot.model_roles, "modelRoles")?;
    if snapshot
        .model_roles
        .iter()
        .into_iter()
        .any(|(_, model_id)| {
            model_id
                .as_deref()
                .is_some_and(|id| !enabled_model_ids.contains(id))
        })
    {
        return validation("modelRoles");
    }
    Ok(())
}

fn validate_credential(credential: &ProviderCredentialState) -> Result<()> {
    match credential.status.as_str() {
        "missing" if credential.source.is_none() && credential.updated_at.is_none() => Ok(()),
        "configured" | "needs-attention" => {
            // 'keystore' is the production source written by services::keystore
            // (migration 009 allow-list extension); the mock/fixture sources
            // cover seeded and test-imported credentials.
            if !matches!(
                credential.source.as_deref(),
                Some("fixture" | "mock-entry" | "mock-import" | "keystore")
            ) || credential
                .updated_at
                .as_deref()
                .and_then(|value| DateTime::parse_from_rfc3339(value).ok())
                .is_none()
            {
                return validation("credential");
            }
            Ok(())
        }
        _ => validation("credential"),
    }
}

/// Keeps `default_model_id` pointing at a usable Model: the current default
/// wins when it is still enabled, otherwise the first enabled Model is adopted.
/// With no usable Model at all the default
/// becomes empty, which is the legal "nothing configured yet" state.
fn normalize_default_model(snapshot: &mut ProviderModelSettingsSnapshot) -> Result<()> {
    let current_available = find_model(snapshot, &snapshot.default_model_id)
        .map(|(_, model)| model.enabled)
        .unwrap_or(false);
    if current_available {
        return Ok(());
    }
    snapshot.default_model_id = snapshot
        .providers
        .iter()
        .flat_map(|provider| provider.models.iter())
        .find(|model| model.enabled)
        .map(|model| model.id.clone())
        .unwrap_or_default();
    Ok(())
}

fn normalize_model_roles(snapshot: &mut ProviderModelSettingsSnapshot) {
    let enabled_model_ids = snapshot
        .providers
        .iter()
        .flat_map(|provider| provider.models.iter())
        .filter(|model| model.enabled)
        .map(|model| model.id.clone())
        .collect::<HashSet<_>>();
    for (_, model_id) in snapshot.model_roles.iter_mut() {
        if model_id
            .as_ref()
            .is_some_and(|id| !enabled_model_ids.contains(id))
        {
            *model_id = None;
        }
    }
}

fn unavailable_model_roles(snapshot: &ProviderModelSettingsSnapshot) -> Vec<String> {
    snapshot
        .model_roles
        .iter()
        .into_iter()
        .filter_map(|(role, model_id)| {
            model_id.as_deref().and_then(|model_id| {
                (!find_model(snapshot, model_id)
                    .map(|(_, model)| model.enabled)
                    .unwrap_or(false))
                .then(|| role.to_owned())
            })
        })
        .collect()
}

fn validate_model_role_ids(roles: &ModelRoles, field: &'static str) -> Result<()> {
    for (_, model_id) in roles.iter() {
        if model_id.as_deref().is_some_and(|id| !valid_model_id(id)) {
            return validation(field);
        }
    }
    Ok(())
}

fn validate_model_role_targets(
    snapshot: &ProviderModelSettingsSnapshot,
    current_roles: &ModelRoles,
    roles: &ModelRoles,
    field: &'static str,
) -> Result<()> {
    validate_model_role_ids(roles, field)?;
    for (role, model_id) in roles.iter() {
        let Some(model_id) = model_id.as_deref() else {
            continue;
        };
        let Some((provider, model)) = find_model(snapshot, model_id) else {
            return validation(field);
        };
        if !model.enabled {
            return validation(field);
        }
        let current_model_id = match role {
            "judge" => &current_roles.judge,
            "direct" => &current_roles.direct,
            "plan" => &current_roles.plan,
            "execute" => &current_roles.execute,
            "review" => &current_roles.review,
            "search" => &current_roles.search,
            _ => unreachable!("canonical model role"),
        };
        if current_model_id.as_deref() != Some(model_id)
            && provider.credential.status != "configured"
        {
            return validation(field);
        }
    }
    Ok(())
}

impl ModelRoles {
    fn iter(&self) -> [(&'static str, &Option<String>); 6] {
        [
            ("judge", &self.judge),
            ("direct", &self.direct),
            ("plan", &self.plan),
            ("execute", &self.execute),
            ("review", &self.review),
            ("search", &self.search),
        ]
    }

    fn iter_mut(&mut self) -> [(&'static str, &mut Option<String>); 6] {
        [
            ("judge", &mut self.judge),
            ("direct", &mut self.direct),
            ("plan", &mut self.plan),
            ("execute", &mut self.execute),
            ("review", &mut self.review),
            ("search", &mut self.search),
        ]
    }

    fn set(&mut self, role: &str, model_id: Option<String>) -> Result<()> {
        let slot = match role {
            "judge" => &mut self.judge,
            "direct" => &mut self.direct,
            "plan" => &mut self.plan,
            "execute" => &mut self.execute,
            "review" => &mut self.review,
            "search" => &mut self.search,
            _ => return validation("modelRoles"),
        };
        *slot = model_id;
        Ok(())
    }
}

fn find_model<'a>(
    snapshot: &'a ProviderModelSettingsSnapshot,
    model_id: &str,
) -> Option<(&'a ProviderDefinition, &'a ProviderModelDefinition)> {
    snapshot.providers.iter().find_map(|provider| {
        provider
            .models
            .iter()
            .find(|model| model.id == model_id)
            .map(|model| (provider, model))
    })
}

fn find_model_owner<'a>(
    snapshot: &'a ProviderModelSettingsSnapshot,
    model_id: &str,
) -> Option<&'a ProviderDefinition> {
    find_model(snapshot, model_id).map(|(provider, _)| provider)
}

fn require_provider<'a>(
    snapshot: &'a ProviderModelSettingsSnapshot,
    provider_id: &str,
) -> Result<&'a ProviderDefinition> {
    snapshot
        .providers
        .iter()
        .find(|provider| provider.id == provider_id)
        .ok_or_else(|| {
            ServiceError::not_found("provider", "provider settings entry was not found").into()
        })
}

fn require_provider_mut<'a>(
    snapshot: &'a mut ProviderModelSettingsSnapshot,
    provider_id: &str,
) -> Result<&'a mut ProviderDefinition> {
    snapshot
        .providers
        .iter_mut()
        .find(|provider| provider.id == provider_id)
        .ok_or_else(|| {
            ServiceError::not_found("provider", "provider settings entry was not found").into()
        })
}

fn validate_provider_draft(provider: &ProviderDraft) -> Result<()> {
    validate_provider_id(&provider.id)?;
    validate_display_name(&provider.display_name)?;
    validate_base_url(&provider.base_url)
}

fn validate_model_draft(model: &ModelDraft) -> Result<()> {
    validate_model_id(&model.id)?;
    validate_model_label(&model.label)?;
    validate_model_description(&model.description)?;
    validate_model_capacity(model.context_window)?;
    validate_model_capacity(model.max_tokens)
}

fn validate_model_capacity(value: Option<i64>) -> Result<()> {
    if value.is_some_and(|capacity| capacity <= 0 || capacity > MAX_MODEL_CAPACITY) {
        return validation("modelCapacity");
    }
    Ok(())
}

fn validate_provider_id(value: &str) -> Result<()> {
    if !valid_id(value, MAX_PROVIDER_ID_LENGTH) {
        return validation("providerId");
    }
    Ok(())
}

fn validate_model_id(value: &str) -> Result<()> {
    if !valid_model_id(value) {
        return validation("modelId");
    }
    Ok(())
}

fn valid_model_id(value: &str) -> bool {
    if value.is_empty() || value != value.trim() || value.len() > MAX_MODEL_ID_LENGTH {
        return false;
    }
    let mut chars = value.chars();
    matches!(chars.next(), Some(first) if first.is_ascii_alphanumeric())
        && chars.all(|character| {
            character.is_ascii_alphanumeric() || matches!(character, '.' | '_' | '-' | '/' | ':')
        })
}

fn valid_id(value: &str, max_length: usize) -> bool {
    if value.is_empty() || value != value.trim() || value.len() > max_length {
        return false;
    }
    let mut chars = value.chars();
    matches!(chars.next(), Some(first) if first.is_ascii_lowercase() || first.is_ascii_digit())
        && chars.all(|character| {
            character.is_ascii_lowercase()
                || character.is_ascii_digit()
                || matches!(character, '.' | '_' | '-')
        })
}

fn validate_display_name(value: &str) -> Result<()> {
    if !canonical_bounded(value, MAX_PROVIDER_NAME_LENGTH, false) {
        return validation("displayName");
    }
    Ok(())
}

fn validate_base_url(value: &str) -> Result<()> {
    let parsed = Url::parse(value).ok();
    let protocol_valid = parsed
        .as_ref()
        .is_some_and(|url| matches!(url.scheme(), "http" | "https"));
    // The base URL is an API ROOT: each protocol adapter appends its own
    // endpoint (`/chat/completions`, `/responses`, `/v1/messages`). A full
    // inference endpoint would corrupt sibling protocols on the same
    // Provider, so the known endpoint suffixes are rejected up front.
    let endpoint_suffix = BASE_URL_ENDPOINT_SUFFIXES
        .iter()
        .any(|suffix| value.trim_end_matches('/').ends_with(suffix));
    if !canonical_bounded(value, MAX_PROVIDER_BASE_URL_LENGTH, false)
        || !protocol_valid
        || endpoint_suffix
    {
        return validation("baseUrl");
    }
    Ok(())
}

fn validate_model_label(value: &str) -> Result<()> {
    if !canonical_bounded(value, MAX_MODEL_LABEL_LENGTH, false) {
        return validation("label");
    }
    Ok(())
}

fn validate_model_description(value: &str) -> Result<()> {
    if !canonical_bounded(value, MAX_MODEL_DESCRIPTION_LENGTH, true) {
        return validation("description");
    }
    Ok(())
}

fn canonical_bounded(value: &str, max_length: usize, allow_empty: bool) -> bool {
    value == value.trim() && utf16_len(value) <= max_length && (allow_empty || !value.is_empty())
}

fn utf16_len(value: &str) -> usize {
    value.encode_utf16().count()
}

fn validate_apply_input(input: &ApplyProviderModelImportInput) -> Result<()> {
    if input.expected_revision < 1
        || input.preview_id.is_empty()
        || input.preview_id != input.preview_id.trim()
    {
        return validation("applyImport");
    }
    Ok(())
}

fn assert_revision(snapshot: &ProviderModelSettingsSnapshot, expected_revision: i64) -> Result<()> {
    if snapshot.revision != expected_revision {
        return validation("expectedRevision");
    }
    Ok(())
}

fn validation<T>(field: &'static str) -> Result<T> {
    Err(ServiceError::validation(field, "provider settings input is invalid").into())
}

fn import_string(value: Option<&Value>) -> Result<String> {
    let value = value.and_then(Value::as_str).ok_or_else(|| {
        ServiceError::validation("sourceText", "provider import document is invalid")
    })?;
    if value.is_empty() || value != value.trim() {
        return validation("sourceText");
    }
    Ok(value.to_owned())
}

fn import_string_allow_empty(value: Option<&Value>) -> Result<String> {
    let value = value.and_then(Value::as_str).ok_or_else(|| {
        ServiceError::validation("sourceText", "provider import document is invalid")
    })?;
    if value != value.trim() {
        return validation("sourceText");
    }
    Ok(value.to_owned())
}

fn parse_import_model_roles(value: &Value) -> Result<ModelRoles> {
    let object = value.as_object().ok_or_else(|| {
        ServiceError::validation("sourceText", "provider import modelRoles is invalid")
    })?;
    const ROLE_KEYS: [&str; 6] = ["judge", "direct", "plan", "execute", "review", "search"];
    if object.len() != ROLE_KEYS.len()
        || object.keys().any(|key| !ROLE_KEYS.contains(&key.as_str()))
    {
        return validation("sourceText");
    }
    let parse_slot = |key: &str| -> Result<Option<String>> {
        match object.get(key) {
            Some(Value::Null) => Ok(None),
            Some(Value::String(model_id)) => {
                validate_model_id(model_id)?;
                Ok(Some(model_id.clone()))
            }
            _ => validation("sourceText"),
        }
    };
    Ok(ModelRoles {
        judge: parse_slot("judge")?,
        direct: parse_slot("direct")?,
        plan: parse_slot("plan")?,
        execute: parse_slot("execute")?,
        review: parse_slot("review")?,
        search: parse_slot("search")?,
    })
}

fn import_capacity(value: Option<&Value>) -> Result<Option<i64>> {
    let Some(value) = value else { return Ok(None) };
    let capacity = value.as_i64().ok_or_else(|| {
        ServiceError::validation("sourceText", "provider model capacity is invalid")
    })?;
    validate_model_capacity(Some(capacity))?;
    Ok(Some(capacity))
}

fn discovery_endpoint(base_url: &str) -> Result<Url> {
    let mut endpoint = Url::parse(base_url).context("parse provider discovery URL")?;
    let path = endpoint.path().trim_end_matches('/');
    if !path.ends_with("/models") {
        endpoint.set_path(&format!("{path}/models"));
    }
    Ok(endpoint)
}

fn load_stored_discovery_credential(
    db: &AppDatabase,
    provider_id: &str,
    base_url: &str,
) -> Result<Option<String>> {
    let matches_persisted_url = db.with_config(|connection| {
        let persisted_url = connection
            .query_row(
                "SELECT base_url FROM provider_model_provider WHERE id = ?1",
                params![provider_id],
                |row| row.get::<_, String>(0),
            )
            .optional()?;
        Ok(persisted_url.as_deref() == Some(base_url))
    })?;
    if !matches_persisted_url {
        return Ok(None);
    }
    Keystore::load_credential(db, provider_id)
}

fn parse_discovery_response(value: Value) -> Result<ProviderModelDiscoveryResult> {
    let object = value
        .as_object()
        .ok_or_else(|| anyhow!("provider model discovery response is invalid"))?;
    let values = object
        .get("data")
        .or_else(|| object.get("models"))
        .and_then(Value::as_array)
        .ok_or_else(|| anyhow!("provider model discovery response has no models"))?;
    let mut models = Vec::new();
    let mut seen = HashSet::new();
    for value in values {
        let Some(item) = value.as_object() else {
            continue;
        };
        let Some(id) = item
            .get("id")
            .or_else(|| item.get("name"))
            .and_then(Value::as_str)
            .filter(|value| !value.trim().is_empty())
        else {
            continue;
        };
        if !seen.insert(id.to_owned()) {
            continue;
        }
        let label = item
            .get("label")
            .or_else(|| item.get("displayName"))
            .or_else(|| item.get("name"))
            .and_then(Value::as_str)
            .map(ToOwned::to_owned);
        let context_window = discovery_capacity(
            item,
            &[
                "contextWindow",
                "context_window",
                // OpenRouter exposes the window as `context_length`.
                "context_length",
                // Gateway-specific spellings seen in the wild.
                "max_context_length",
                "max_model_len",
                "max_context_tokens",
            ],
        );
        let max_tokens = discovery_capacity(
            item,
            &[
                "maxTokens",
                "max_tokens",
                // Gemini's OpenAI-compatible `/models` uses `outputTokenLimit`.
                "outputTokenLimit",
                "max_completion_tokens",
                "max_output_tokens",
            ],
        );
        models.push(ProviderModelDiscoveryCandidate {
            id: id.to_owned(),
            label,
            context_window,
            max_tokens,
            // Attached by `discover_models` from the local catalog; the
            // listing itself never carries protocol information.
            protocol_suggestion: None,
        });
    }
    Ok(ProviderModelDiscoveryResult { models })
}

fn discovery_capacity(object: &serde_json::Map<String, Value>, keys: &[&str]) -> Option<i64> {
    keys.iter()
        .find_map(|key| {
            object.get(*key).and_then(|value| {
                // Numbers directly; numeric strings ("128000") too — some
                // gateways serialize capacities as strings.
                value.as_i64().or_else(|| {
                    value
                        .as_str()
                        .and_then(|text| text.trim().parse::<i64>().ok())
                })
            })
        })
        .filter(|value| *value > 0 && *value <= MAX_MODEL_CAPACITY)
}

fn assign_if_changed<T: PartialEq>(target: &mut T, value: T) -> bool {
    if *target == value {
        return false;
    }
    *target = value;
    true
}

fn import_issue(
    code: &str,
    message: &str,
    provider_id: Option<String>,
    model_id: Option<String>,
) -> ProviderModelImportIssue {
    ProviderModelImportIssue {
        code: code.to_owned(),
        message: message.to_owned(),
        provider_id,
        model_id,
    }
}

fn capabilities() -> ProviderModelSettingsCapabilities {
    ProviderModelSettingsCapabilities {
        mutations: "real",
        credentials: "keystore",
        import: "real",
    }
}

fn missing_credential() -> ProviderCredentialState {
    ProviderCredentialState {
        status: "missing".to_owned(),
        source: None,
        updated_at: None,
    }
}

fn now_iso() -> String {
    Utc::now().to_rfc3339()
}

/// Test-only helper that restores the Provider/Model fixture migration 002
/// used to seed and migration 024 now removes. Production databases start
/// empty, so every test that needs a usable Model asks for this fixture
/// explicitly instead of depending on migration seeds. Every model carries an
/// explicit protocol, matching the migration 028 schema.
#[cfg(test)]
pub(crate) fn seed_provider_fixture(db: &AppDatabase) -> Result<()> {
    db.with_config_mut(|connection| {
        let transaction = connection
            .transaction()
            .context("start provider fixture transaction")?;
        transaction
            .execute_batch(
                "INSERT INTO provider_model_provider (
                    id, sort_order, kind, display_name, base_url,
                    credential_status, credential_source, credential_updated_at
                 ) VALUES
                    ('anthropic', 0, 'built-in', 'Anthropic', 'https://api.anthropic.com',
                     'configured', 'fixture', '2026-07-18T08:00:00.000Z'),
                    ('openai', 1, 'built-in', 'OpenAI', 'https://api.openai.com/v1',
                     'needs-attention', 'fixture', '2026-07-18T08:05:00.000Z'),
                    ('google', 2, 'built-in', 'Google',
                     'https://generativelanguage.googleapis.com',
                     'missing', NULL, NULL),
                    ('local-gateway', 3, 'custom', 'Local Gateway', 'http://127.0.0.1:11434/v1',
                     'missing', NULL, NULL);

                 INSERT INTO provider_model_model (
                    id, provider_id, sort_order, label, description,
                    context_window, max_tokens, enabled, protocol
                 ) VALUES
                    ('claude-sonnet', 'anthropic', 0, 'Claude Sonnet',
                     'Balanced reasoning and implementation', 200000, 8192, 1,
                     'anthropic-messages'),
                    ('claude-opus', 'anthropic', 1, 'Claude Opus',
                     'Deep analysis for complex changes', 200000, 32000, 0,
                     'anthropic-messages'),
                    ('gpt-5-codex', 'openai', 0, 'GPT-5 Codex',
                     'Code-focused agent work', 400000, 128000, 1, 'openai-responses'),
                    ('gemini-pro', 'google', 0, 'Gemini Pro',
                     'Long-context analysis', 1000000, 64000, 1, 'openai-completions'),
                    ('local-code', 'local-gateway', 0, 'Local Code',
                     'Offline-compatible coding fixture', 128000, 16000, 1,
                     'openai-completions');

                 UPDATE provider_model_settings_state
                 SET default_model_id = 'claude-sonnet'
                 WHERE singleton_id = 1;",
            )
            .context("seed provider fixture rows")?;
        transaction
            .commit()
            .context("commit provider fixture transaction")?;
        Ok(())
    })
}

#[cfg(test)]
mod tests {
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
}
