//! Helpers split out of `store_tail.rs` (#11).
//!
//! Child of `store_tail`; pub(crate) keeps the parent glob re-export legal.

use super::*;
use rusqlite::params;

pub(crate) fn providers_with_changed_credential_origins(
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

pub(crate) fn clear_credentials(transaction: &Transaction<'_>, provider_ids: &[String]) -> Result<()> {
    for provider_id in provider_ids {
        transaction.execute(
            "DELETE FROM provider_credential WHERE provider_id = ?1",
            params![provider_id],
        )?;
    }
    Ok(())
}

pub(crate) fn credential_origins_match(left: &str, right: &str) -> Result<bool> {
    let left = Url::parse(left).context("parse existing provider credential origin")?;
    let right = Url::parse(right).context("parse updated provider credential origin")?;
    if left.scheme() == "cli" || right.scheme() == "cli" {
        return Ok(left.scheme() == right.scheme() && left.host_str() == right.host_str());
    }
    Ok(left.origin() == right.origin())
}

pub(crate) fn validate_snapshot(snapshot: &ProviderModelSettingsSnapshot) -> Result<()> {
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
            validate_model_sampling(model.temperature, MAX_MODEL_TEMPERATURE)?;
            validate_model_sampling(model.top_p, MAX_MODEL_TOP_P)?;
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

pub(crate) fn validate_credential(credential: &ProviderCredentialState) -> Result<()> {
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
pub(crate) fn normalize_default_model(snapshot: &mut ProviderModelSettingsSnapshot) -> Result<()> {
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

pub(crate) fn normalize_model_roles(snapshot: &mut ProviderModelSettingsSnapshot) {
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

pub(crate) fn unavailable_model_roles(snapshot: &ProviderModelSettingsSnapshot) -> Vec<String> {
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

pub(crate) fn validate_model_role_ids(roles: &ModelRoles, field: &'static str) -> Result<()> {
    for (_, model_id) in roles.iter() {
        if model_id.as_deref().is_some_and(|id| !valid_model_id(id)) {
            return validation(field);
        }
    }
    Ok(())
}

pub(crate) fn validate_model_role_targets(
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
    pub(crate) fn iter(&self) -> [(&'static str, &Option<String>); 6] {
        [
            ("judge", &self.judge),
            ("direct", &self.direct),
            ("plan", &self.plan),
            ("execute", &self.execute),
            ("review", &self.review),
            ("search", &self.search),
        ]
    }

    pub(crate) fn iter_mut(&mut self) -> [(&'static str, &mut Option<String>); 6] {
        [
            ("judge", &mut self.judge),
            ("direct", &mut self.direct),
            ("plan", &mut self.plan),
            ("execute", &mut self.execute),
            ("review", &mut self.review),
            ("search", &mut self.search),
        ]
    }

    pub(crate) fn set(&mut self, role: &str, model_id: Option<String>) -> Result<()> {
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

pub(crate) fn find_model<'a>(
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

pub(crate) fn find_model_owner<'a>(
    snapshot: &'a ProviderModelSettingsSnapshot,
    model_id: &str,
) -> Option<&'a ProviderDefinition> {
    find_model(snapshot, model_id).map(|(provider, _)| provider)
}

pub(crate) fn require_provider<'a>(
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

pub(crate) fn require_provider_mut<'a>(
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

pub(crate) fn validate_provider_draft(provider: &ProviderDraft) -> Result<()> {
    validate_provider_id(&provider.id)?;
    validate_display_name(&provider.display_name)?;
    validate_base_url(&provider.base_url)
}

pub(crate) fn validate_model_draft(model: &ModelDraft) -> Result<()> {
    validate_model_id(&model.id)?;
    validate_model_label(&model.label)?;
    validate_model_description(&model.description)?;
    validate_model_capacity(model.context_window)?;
    validate_model_capacity(model.max_tokens)?;
    validate_model_sampling(model.temperature, MAX_MODEL_TEMPERATURE)?;
    validate_model_sampling(model.top_p, MAX_MODEL_TOP_P)
}

pub(crate) fn validate_model_capacity(value: Option<i64>) -> Result<()> {
    if value.is_some_and(|capacity| capacity <= 0 || capacity > MAX_MODEL_CAPACITY) {
        return validation("modelCapacity");
    }
    Ok(())
}

/// Sampling values are plain positive decimals bounded by the API contract:
/// temperature (0, 2] and top_p (0, 1]. Zero is rejected as the de-facto
/// "deterministic" request it never reliably was; NULL is "field not sent".
pub(crate) fn validate_model_sampling(value: Option<f64>, max: f64) -> Result<()> {
    if value.is_some_and(|sampling| !(sampling > 0.0 && sampling <= max)) {
        return validation("modelSampling");
    }
    Ok(())
}

pub(crate) fn validate_provider_id(value: &str) -> Result<()> {
    if !valid_id(value, MAX_PROVIDER_ID_LENGTH) {
        return validation("providerId");
    }
    Ok(())
}

pub(crate) fn validate_model_id(value: &str) -> Result<()> {
    if !valid_model_id(value) {
        return validation("modelId");
    }
    Ok(())
}

pub(crate) fn valid_model_id(value: &str) -> bool {
    if value.is_empty() || value != value.trim() || value.len() > MAX_MODEL_ID_LENGTH {
        return false;
    }
    let mut chars = value.chars();
    matches!(chars.next(), Some(first) if first.is_ascii_alphanumeric())
        && chars.all(|character| {
            character.is_ascii_alphanumeric() || matches!(character, '.' | '_' | '-' | '/' | ':')
        })
}

pub(crate) fn valid_id(value: &str, max_length: usize) -> bool {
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

pub(crate) fn validate_display_name(value: &str) -> Result<()> {
    if !canonical_bounded(value, MAX_PROVIDER_NAME_LENGTH, false) {
        return validation("displayName");
    }
    Ok(())
}

pub(crate) fn validate_base_url(value: &str) -> Result<()> {
    let parsed = Url::parse(value).ok();
    let protocol_valid = parsed.as_ref().is_some_and(|url| match url.scheme() {
        "http" | "https" => true,
        "cli" => url.host_str().is_some_and(|host| !host.trim().is_empty()),
        _ => false,
    });
    // The base URL is an API ROOT: each protocol adapter appends its own
    // endpoint (`/chat/completions`, `/responses`, `/v1/messages`). A full
    // inference endpoint would corrupt sibling protocols on the same
    // Provider, so the known endpoint suffixes are rejected up front.
    let is_cli_scheme = parsed.as_ref().is_some_and(|url| url.scheme() == "cli");
    let endpoint_suffix = !is_cli_scheme
        && BASE_URL_ENDPOINT_SUFFIXES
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

pub(crate) fn validate_model_label(value: &str) -> Result<()> {
    if !canonical_bounded(value, MAX_MODEL_LABEL_LENGTH, false) {
        return validation("label");
    }
    Ok(())
}

pub(crate) fn validate_model_description(value: &str) -> Result<()> {
    if !canonical_bounded(value, MAX_MODEL_DESCRIPTION_LENGTH, true) {
        return validation("description");
    }
    Ok(())
}

pub(crate) fn canonical_bounded(value: &str, max_length: usize, allow_empty: bool) -> bool {
    value == value.trim() && utf16_len(value) <= max_length && (allow_empty || !value.is_empty())
}

pub(crate) fn utf16_len(value: &str) -> usize {
    value.encode_utf16().count()
}

pub(crate) fn validate_apply_input(input: &ApplyProviderModelImportInput) -> Result<()> {
    if input.expected_revision < 1
        || input.preview_id.is_empty()
        || input.preview_id != input.preview_id.trim()
    {
        return validation("applyImport");
    }
    Ok(())
}

pub(crate) fn assert_revision(snapshot: &ProviderModelSettingsSnapshot, expected_revision: i64) -> Result<()> {
    if snapshot.revision != expected_revision {
        return validation("expectedRevision");
    }
    Ok(())
}

pub(crate) fn validation<T>(field: &'static str) -> Result<T> {
    Err(ServiceError::validation(field, "provider settings input is invalid").into())
}

pub(crate) fn import_string(value: Option<&Value>) -> Result<String> {
    let value = value.and_then(Value::as_str).ok_or_else(|| {
        ServiceError::validation("sourceText", "provider import document is invalid")
    })?;
    if value.is_empty() || value != value.trim() {
        return validation("sourceText");
    }
    Ok(value.to_owned())
}

pub(crate) fn import_string_allow_empty(value: Option<&Value>) -> Result<String> {
    let value = value.and_then(Value::as_str).ok_or_else(|| {
        ServiceError::validation("sourceText", "provider import document is invalid")
    })?;
    if value != value.trim() {
        return validation("sourceText");
    }
    Ok(value.to_owned())
}

pub(crate) fn parse_import_model_roles(value: &Value) -> Result<ModelRoles> {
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

pub(crate) fn import_capacity(value: Option<&Value>) -> Result<Option<i64>> {
    let Some(value) = value else { return Ok(None) };
    let capacity = value.as_i64().ok_or_else(|| {
        ServiceError::validation("sourceText", "provider model capacity is invalid")
    })?;
    validate_model_capacity(Some(capacity))?;
    Ok(Some(capacity))
}

/// Optional decimal for `temperature` / `topP`: absent stays `None`, present
/// must be a JSON number inside the sampling bounds (`validate_model_sampling`
/// reuses the store-wide validator). `null` is rejected — omitted is the way to
/// say "not configured" — so typos cannot silently disable a limit.
pub(crate) fn import_sampling(
    value: Option<&Value>,
    max: f64,
) -> Result<Option<f64>> {
    let Some(value) = value else { return Ok(None) };
    let sampling = value.as_f64().ok_or_else(|| {
        ServiceError::validation("sourceText", "provider model sampling value is invalid")
    })?;
    validate_model_sampling(Some(sampling), max)?;
    Ok(Some(sampling))
}

pub(crate) fn discovery_endpoint(base_url: &str) -> Result<Url> {
    let mut endpoint = Url::parse(base_url).context("parse provider discovery URL")?;
    let path = endpoint.path().trim_end_matches('/');
    if !path.ends_with("/models") {
        endpoint.set_path(&format!("{path}/models"));
    }
    Ok(endpoint)
}

pub(crate) fn load_stored_discovery_credential(
    db: &AppDatabase,
    provider_id: &str,
    base_url: &str,
) -> Result<Option<String>> {
    let matches_persisted_url = db.with_config_read(|connection| {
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

pub(crate) fn parse_discovery_response(value: Value) -> Result<ProviderModelDiscoveryResult> {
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

pub(crate) fn discovery_capacity(object: &serde_json::Map<String, Value>, keys: &[&str]) -> Option<i64> {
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

pub(crate) fn assign_if_changed<T: PartialEq>(target: &mut T, value: T) -> bool {
    if *target == value {
        return false;
    }
    *target = value;
    true
}

pub(crate) fn import_issue(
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

pub(crate) fn capabilities() -> ProviderModelSettingsCapabilities {
    ProviderModelSettingsCapabilities {
        mutations: "real",
        credentials: "keystore",
        import: "real",
    }
}

pub(crate) fn missing_credential() -> ProviderCredentialState {
    ProviderCredentialState {
        status: "missing".to_owned(),
        source: None,
        updated_at: None,
    }
}

pub(crate) fn now_iso() -> String {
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

