//! Helpers for `store.rs`, split out of that file (#11).
//!
//! Declared from the production file as a private child module: a child module can reach the
//! parent's private types and fields, and `pub(super)` here exposes these items to the parent
//! (and its test child) without widening anything outside the store module.

pub(crate) use super::*;

#[path = "store_tail_ops.rs"]
mod tail_ops;
pub(crate) use self::tail_ops::*;

use rusqlite::params;

impl ProviderModelMutationInput {
    pub(crate) fn expected_revision(&self) -> i64 {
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

    pub(crate) fn validate(&self) -> Result<()> {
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

pub(crate) fn apply_mutation(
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
                existing.temperature = model.temperature;
                existing.top_p = model.top_p;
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
                    temperature: model.temperature,
                    top_p: model.top_p,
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

pub(crate) fn stage_import(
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
                model_changed |=
                    assign_if_changed(&mut model.temperature, imported_model.temperature);
                model_changed |= assign_if_changed(&mut model.top_p, imported_model.top_p);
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
                    temperature: imported_model.temperature,
                    top_p: imported_model.top_p,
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

pub(crate) fn parse_import_document(source_text: &str) -> Result<ImportedDocument> {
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
            let temperature = import_sampling(model.get("temperature"), MAX_MODEL_TEMPERATURE)?;
            let top_p = import_sampling(model.get("topP"), MAX_MODEL_TOP_P)?;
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
                temperature,
                top_p,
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
                    protocol, temperature, top_p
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

pub(crate) fn read_provider_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ProviderDefinition> {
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

pub(crate) fn read_model_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ProviderModelDefinition> {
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
        // Appended columns: keep protocol at index 7 so the fail-closed parse
        // above stays untouched.
        temperature: row.get(8)?,
        top_p: row.get(9)?,
    })
}

pub(crate) fn persist_snapshot(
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
                        context_window, max_tokens, enabled, protocol,
                        temperature, top_p
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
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
                        model.temperature,
                        model.top_p,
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





