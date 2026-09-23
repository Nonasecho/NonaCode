//! Helpers for `store.rs`, split out of that file (#11).
//!
//! Declared from the production file as a private child module: a child module can reach the
//! parent's private types and fields, and `pub(crate)` here exposes these items to the parent
//! (and its test child, which imports some of them by name) without widening the public API.

use super::*;

impl AgentSettingsMutationInput {
    pub(crate) fn expected_revision(&self) -> i64 {
        match self {
            Self::CreateTemplate {
                expected_revision, ..
            }
            | Self::UpdateTemplate {
                expected_revision, ..
            }
            | Self::SetTemplateEnabled {
                expected_revision, ..
            }
            | Self::RemoveTemplate {
                expected_revision, ..
            }
            | Self::SetDefaultOrchestrator {
                expected_revision, ..
            }
            | Self::CreateRoute {
                expected_revision, ..
            }
            | Self::UpdateRoute {
                expected_revision, ..
            }
            | Self::SetRouteEnabled {
                expected_revision, ..
            }
            | Self::RemoveRoute {
                expected_revision, ..
            } => *expected_revision,
        }
    }

    pub(crate) fn expected_model_catalog_revision(&self) -> i64 {
        match self {
            Self::CreateTemplate {
                expected_model_catalog_revision,
                ..
            }
            | Self::UpdateTemplate {
                expected_model_catalog_revision,
                ..
            }
            | Self::SetTemplateEnabled {
                expected_model_catalog_revision,
                ..
            }
            | Self::RemoveTemplate {
                expected_model_catalog_revision,
                ..
            }
            | Self::SetDefaultOrchestrator {
                expected_model_catalog_revision,
                ..
            }
            | Self::CreateRoute {
                expected_model_catalog_revision,
                ..
            }
            | Self::UpdateRoute {
                expected_model_catalog_revision,
                ..
            }
            | Self::SetRouteEnabled {
                expected_model_catalog_revision,
                ..
            }
            | Self::RemoveRoute {
                expected_model_catalog_revision,
                ..
            } => *expected_model_catalog_revision,
        }
    }

    pub(crate) fn validate(&self) -> Result<()> {
        if self.expected_revision() < 1 {
            return validation("expectedRevision");
        }
        if self.expected_model_catalog_revision() < 1 {
            return validation("expectedModelCatalogRevision");
        }
        match self {
            Self::CreateTemplate { template, .. } => validate_template_draft(template),
            Self::UpdateTemplate {
                template_id,
                display_name,
                role,
                description,
                instructions,
                preferred_model_id,
                ..
            } => {
                validate_agent_id(template_id, "templateId")?;
                validate_editable_template_fields(
                    display_name,
                    role,
                    description,
                    instructions,
                    preferred_model_id,
                )
            }
            Self::SetTemplateEnabled { template_id, .. }
            | Self::RemoveTemplate { template_id, .. }
            | Self::SetDefaultOrchestrator { template_id, .. } => {
                validate_agent_id(template_id, "templateId")
            }
            Self::CreateRoute { route, .. } => validate_route(route),
            Self::UpdateRoute {
                route_id,
                label,
                source_agent_id,
                target_agent_id,
                trigger_policy,
                ..
            } => validate_route(&DelegationRoute {
                id: route_id.clone(),
                label: label.clone(),
                enabled: true,
                source_agent_id: source_agent_id.clone(),
                target_agent_id: target_agent_id.clone(),
                trigger_policy: trigger_policy.clone(),
            }),
            Self::SetRouteEnabled { route_id, .. } | Self::RemoveRoute { route_id, .. } => {
                validate_agent_id(route_id, "routeId")
            }
        }
    }
}

impl DelegationRequestInput {
    pub(crate) fn validate(&self) -> Result<()> {
        if self.expected_revision < 1 {
            return validation("expectedRevision");
        }
        if self.expected_model_catalog_revision < 1 {
            return validation("expectedModelCatalogRevision");
        }
        validate_agent_id(&self.route_id, "routeId")?;
        validate_required_text(
            &self.task_summary,
            MAX_DELEGATION_TASK_SUMMARY_LENGTH,
            "taskSummary",
        )
    }
}

pub(crate) fn apply_mutation(
    state: &mut AgentSettingsState,
    provider_snapshot: &ProviderModelSettingsSnapshot,
    input: AgentSettingsMutationInput,
) -> Result<()> {
    match input {
        AgentSettingsMutationInput::CreateTemplate { template, .. } => {
            if state
                .templates
                .iter()
                .any(|candidate| candidate.id == template.id)
            {
                return validation("templateId");
            }
            assert_preferred_model_available(provider_snapshot, &template.preferred_model_id)?;
            state.templates.push(StoredAgentTemplate {
                id: template.id,
                kind: template.kind,
                origin: "custom".to_owned(),
                enabled: template.enabled,
                display_name: template.display_name,
                role: template.role,
                description: template.description,
                instructions: template.instructions,
                preferred_model_id: template.preferred_model_id,
            });
        }
        AgentSettingsMutationInput::UpdateTemplate {
            template_id,
            display_name,
            role,
            description,
            instructions,
            preferred_model_id,
            ..
        } => {
            assert_preferred_model_available(provider_snapshot, &preferred_model_id)?;
            let template = require_template_mut(state, &template_id)?;
            template.display_name = display_name;
            template.role = role;
            template.description = description;
            template.instructions = instructions;
            template.preferred_model_id = preferred_model_id;
        }
        AgentSettingsMutationInput::SetTemplateEnabled {
            template_id,
            enabled,
            ..
        } => require_template_mut(state, &template_id)?.enabled = enabled,
        AgentSettingsMutationInput::RemoveTemplate { template_id, .. } => {
            let template = require_template(state, &template_id)?;
            if template.origin != "custom" {
                return validation("templateId");
            }
            if state.routes.iter().any(|route| {
                route.source_agent_id == template_id || route.target_agent_id == template_id
            }) {
                return validation("templateId");
            }
            state
                .templates
                .retain(|candidate| candidate.id != template_id);
        }
        AgentSettingsMutationInput::SetDefaultOrchestrator { template_id, .. } => {
            let template = require_template(state, &template_id)?;
            if template.kind != "orchestrator" || !template.enabled {
                return validation("templateId");
            }
            state.default_orchestrator_id = template_id;
        }
        AgentSettingsMutationInput::CreateRoute { route, .. } => {
            if state
                .routes
                .iter()
                .any(|candidate| candidate.id == route.id)
            {
                return validation("routeId");
            }
            validate_route_against_state(state, &route, None)?;
            state.routes.push(route);
        }
        AgentSettingsMutationInput::UpdateRoute {
            route_id,
            label,
            source_agent_id,
            target_agent_id,
            trigger_policy,
            ..
        } => {
            let route_index = require_route_index(state, &route_id)?;
            let candidate = DelegationRoute {
                id: route_id,
                label,
                enabled: state.routes[route_index].enabled,
                source_agent_id,
                target_agent_id,
                trigger_policy,
            };
            validate_route_against_state(state, &candidate, Some(route_index))?;
            state.routes[route_index] = candidate;
        }
        AgentSettingsMutationInput::SetRouteEnabled {
            route_id, enabled, ..
        } => require_route_mut(state, &route_id)?.enabled = enabled,
        AgentSettingsMutationInput::RemoveRoute { route_id, .. } => {
            require_route(state, &route_id)?;
            state.routes.retain(|candidate| candidate.id != route_id);
        }
    }
    Ok(())
}

pub(crate) fn load_state(connection: &Connection) -> Result<AgentSettingsState> {
    let (revision, default_orchestrator_id) = connection
        .query_row(
            "SELECT revision, default_orchestrator_id
             FROM agent_settings_state WHERE singleton_id = 1",
            [],
            |row| Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?)),
        )
        .optional()
        .context("query agent settings state")?
        .ok_or_else(|| {
            ServiceError::not_found("agent_settings", "agent settings state is missing")
        })?;

    let mut template_statement = connection
        .prepare(
            "SELECT id, kind, origin, enabled, display_name, role, description,
                    instructions, preferred_model_id
             FROM agent_settings_template ORDER BY sort_order ASC",
        )
        .context("prepare agent template query")?;
    let templates = template_statement
        .query_map([], |row| {
            Ok(StoredAgentTemplate {
                id: row.get(0)?,
                kind: row.get(1)?,
                origin: row.get(2)?,
                enabled: row.get::<_, i64>(3)? != 0,
                display_name: row.get(4)?,
                role: row.get(5)?,
                description: row.get(6)?,
                instructions: row.get(7)?,
                preferred_model_id: row.get(8)?,
            })
        })
        .context("query agent templates")?
        .collect::<rusqlite::Result<Vec<_>>>()?;

    let mut route_statement = connection
        .prepare(
            "SELECT id, label, enabled, source_agent_id, target_agent_id, trigger_policy
             FROM agent_settings_route ORDER BY sort_order ASC",
        )
        .context("prepare delegation route query")?;
    let routes = route_statement
        .query_map([], |row| {
            Ok(DelegationRoute {
                id: row.get(0)?,
                label: row.get(1)?,
                enabled: row.get::<_, i64>(2)? != 0,
                source_agent_id: row.get(3)?,
                target_agent_id: row.get(4)?,
                trigger_policy: row.get(5)?,
            })
        })
        .context("query delegation routes")?
        .collect::<rusqlite::Result<Vec<_>>>()?;

    Ok(AgentSettingsState {
        revision,
        default_orchestrator_id,
        templates,
        routes,
    })
}

pub(crate) fn persist_state(transaction: &Transaction<'_>, state: &AgentSettingsState) -> Result<()> {
    transaction
        .execute("DELETE FROM agent_settings_state", [])
        .context("clear agent settings state")?;
    transaction
        .execute("DELETE FROM agent_settings_route", [])
        .context("clear delegation routes")?;
    transaction
        .execute("DELETE FROM agent_settings_template", [])
        .context("clear agent templates")?;

    for (sort_order, template) in state.templates.iter().enumerate() {
        transaction
            .execute(
                "INSERT INTO agent_settings_template (
                    id, sort_order, kind, origin, enabled, display_name, role,
                    description, instructions, preferred_model_id
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                params![
                    template.id,
                    sort_order as i64,
                    template.kind,
                    template.origin,
                    i64::from(template.enabled),
                    template.display_name,
                    template.role,
                    template.description,
                    template.instructions,
                    template.preferred_model_id,
                ],
            )
            .context("insert agent template")?;
    }
    transaction
        .execute(
            "INSERT INTO agent_settings_state (singleton_id, revision, default_orchestrator_id)
             VALUES (1, ?1, ?2)",
            params![state.revision, state.default_orchestrator_id],
        )
        .context("insert agent settings state")?;
    for (sort_order, route) in state.routes.iter().enumerate() {
        transaction
            .execute(
                "INSERT INTO agent_settings_route (
                    id, sort_order, label, enabled, source_agent_id, target_agent_id,
                    trigger_policy
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![
                    route.id,
                    sort_order as i64,
                    route.label,
                    i64::from(route.enabled),
                    route.source_agent_id,
                    route.target_agent_id,
                    route.trigger_policy,
                ],
            )
            .context("insert delegation route")?;
    }
    Ok(())
}

pub(crate) fn project_snapshot(
    state: &AgentSettingsState,
    provider_snapshot: &ProviderModelSettingsSnapshot,
) -> Result<AgentSettingsSnapshot> {
    validate_state(state)?;
    let available_models = project_available_models(provider_snapshot)?;
    // An empty catalog (no Provider configured yet) is legal; the default is
    // only checked when Provider settings actually name one.
    if !provider_snapshot.default_model_id.is_empty()
        && !available_models
            .iter()
            .any(|model| model.id == provider_snapshot.default_model_id)
    {
        return validation("modelCatalog");
    }
    let available_ids = available_models
        .iter()
        .map(|model| model.id.as_str())
        .collect::<HashSet<_>>();
    let templates = state
        .templates
        .iter()
        .map(|template| {
            let preferred_available = available_ids.contains(template.preferred_model_id.as_str());
            AgentTemplate {
                id: template.id.clone(),
                kind: template.kind.clone(),
                origin: template.origin.clone(),
                enabled: template.enabled,
                display_name: template.display_name.clone(),
                role: template.role.clone(),
                description: template.description.clone(),
                instructions: template.instructions.clone(),
                preferred_model_id: template.preferred_model_id.clone(),
                effective_model_id: if preferred_available {
                    template.preferred_model_id.clone()
                } else {
                    provider_snapshot.default_model_id.clone()
                },
                model_binding_status: if preferred_available {
                    "available".to_owned()
                } else {
                    "fallback".to_owned()
                },
            }
        })
        .collect();
    Ok(AgentSettingsSnapshot {
        revision: state.revision,
        model_catalog_revision: provider_snapshot.revision,
        capabilities: AgentSettingsCapabilities {
            catalog: "simulated",
            delegation: "simulated",
            execution: "unavailable",
            persistence: "config",
        },
        default_orchestrator_id: state.default_orchestrator_id.clone(),
        default_model_id: provider_snapshot.default_model_id.clone(),
        available_models,
        templates,
        routes: state.routes.clone(),
    })
}

pub(crate) fn project_available_models(
    provider_snapshot: &ProviderModelSettingsSnapshot,
) -> Result<Vec<AgentModelOption>> {
    let models = provider_snapshot
        .providers
        .iter()
        .flat_map(|provider| {
            provider
                .models
                .iter()
                .filter(|model| model.enabled)
                .map(|model| AgentModelOption {
                    id: model.id.clone(),
                    provider_id: provider.id.clone(),
                    label: model.label.clone(),
                    description: model.description.clone(),
                })
        })
        .collect::<Vec<_>>();
    for model in &models {
        validate_agent_id(&model.id, "modelCatalog")?;
        validate_agent_id(&model.provider_id, "modelCatalog")?;
        validate_required_text(&model.label, 80, "modelCatalog")?;
        validate_optional_text(&model.description, 320, "modelCatalog")?;
    }
    Ok(models)
}

pub(crate) fn validate_state(state: &AgentSettingsState) -> Result<()> {
    if state.revision < 1 || state.templates.is_empty() {
        return validation("snapshot");
    }
    let mut template_ids = HashSet::new();
    for template in &state.templates {
        validate_stored_template(template)?;
        if !template_ids.insert(template.id.as_str()) {
            return validation("snapshot");
        }
    }
    let default = state
        .templates
        .iter()
        .find(|template| template.id == state.default_orchestrator_id)
        .ok_or_else(|| {
            ServiceError::validation(
                "defaultOrchestratorId",
                "agent settings default orchestrator is invalid",
            )
        })?;
    if default.kind != "orchestrator" || !default.enabled {
        return validation("defaultOrchestratorId");
    }

    let mut route_ids = HashSet::new();
    let mut route_pairs = HashSet::new();
    for route in &state.routes {
        validate_route(route)?;
        if !route_ids.insert(route.id.as_str()) {
            return validation("snapshot");
        }
        let source = state
            .templates
            .iter()
            .find(|template| template.id == route.source_agent_id);
        let target = state
            .templates
            .iter()
            .find(|template| template.id == route.target_agent_id);
        if !source.is_some_and(|template| template.kind == "orchestrator")
            || !target.is_some_and(|template| template.kind == "subagent")
        {
            return validation("snapshot");
        }
        if !route_pairs.insert((
            route.source_agent_id.as_str(),
            route.target_agent_id.as_str(),
        )) {
            return validation("snapshot");
        }
    }
    Ok(())
}

pub(crate) fn validate_stored_template(template: &StoredAgentTemplate) -> Result<()> {
    validate_agent_id(&template.id, "snapshot")?;
    if !matches!(template.kind.as_str(), "orchestrator" | "subagent")
        || !matches!(template.origin.as_str(), "built-in" | "custom")
    {
        return validation("snapshot");
    }
    validate_editable_template_fields(
        &template.display_name,
        &template.role,
        &template.description,
        &template.instructions,
        &template.preferred_model_id,
    )
}

pub(crate) fn validate_template_draft(template: &CreateAgentTemplateDraft) -> Result<()> {
    validate_agent_id(&template.id, "templateId")?;
    if !matches!(template.kind.as_str(), "orchestrator" | "subagent") {
        return validation("kind");
    }
    validate_editable_template_fields(
        &template.display_name,
        &template.role,
        &template.description,
        &template.instructions,
        &template.preferred_model_id,
    )
}

pub(crate) fn validate_editable_template_fields(
    display_name: &str,
    role: &str,
    description: &str,
    instructions: &str,
    preferred_model_id: &str,
) -> Result<()> {
    validate_required_text(display_name, MAX_AGENT_DISPLAY_NAME_LENGTH, "displayName")?;
    validate_required_text(role, MAX_AGENT_ROLE_LENGTH, "role")?;
    validate_optional_text(description, MAX_AGENT_DESCRIPTION_LENGTH, "description")?;
    validate_required_text(instructions, MAX_AGENT_INSTRUCTIONS_LENGTH, "instructions")?;
    validate_agent_id(preferred_model_id, "preferredModelId")
}

pub(crate) fn validate_route(route: &DelegationRoute) -> Result<()> {
    validate_agent_id(&route.id, "routeId")?;
    validate_required_text(&route.label, MAX_DELEGATION_ROUTE_LABEL_LENGTH, "label")?;
    validate_agent_id(&route.source_agent_id, "sourceAgentId")?;
    validate_agent_id(&route.target_agent_id, "targetAgentId")?;
    if !matches!(route.trigger_policy.as_str(), "explicit" | "confirm") {
        return validation("triggerPolicy");
    }
    Ok(())
}

pub(crate) fn validate_route_against_state(
    state: &AgentSettingsState,
    route: &DelegationRoute,
    replaced_index: Option<usize>,
) -> Result<()> {
    let source = state
        .templates
        .iter()
        .find(|template| template.id == route.source_agent_id);
    let target = state
        .templates
        .iter()
        .find(|template| template.id == route.target_agent_id);
    if !source.is_some_and(|template| template.kind == "orchestrator")
        || !target.is_some_and(|template| template.kind == "subagent")
    {
        return validation("route");
    }
    if state.routes.iter().enumerate().any(|(index, candidate)| {
        Some(index) != replaced_index
            && candidate.source_agent_id == route.source_agent_id
            && candidate.target_agent_id == route.target_agent_id
    }) {
        return validation("route");
    }
    Ok(())
}

pub(crate) fn normalize_default_orchestrator(state: &mut AgentSettingsState) -> Result<()> {
    let current_available = state.templates.iter().any(|template| {
        template.id == state.default_orchestrator_id
            && template.kind == "orchestrator"
            && template.enabled
    });
    if current_available {
        return Ok(());
    }
    state.default_orchestrator_id = state
        .templates
        .iter()
        .find(|template| template.kind == "orchestrator" && template.enabled)
        .map(|template| template.id.clone())
        .ok_or_else(|| {
            ServiceError::validation(
                "defaultOrchestratorId",
                "agent settings require an enabled orchestrator",
            )
        })?;
    Ok(())
}

pub(crate) fn assert_preferred_model_available(
    provider_snapshot: &ProviderModelSettingsSnapshot,
    model_id: &str,
) -> Result<()> {
    if !project_available_models(provider_snapshot)?
        .iter()
        .any(|model| model.id == model_id)
    {
        return validation("preferredModelId");
    }
    Ok(())
}

pub(crate) fn resolve_effective_target_model(
    target: &StoredAgentTemplate,
    provider_snapshot: &ProviderModelSettingsSnapshot,
) -> Result<AgentModelOption> {
    let available_models = project_available_models(provider_snapshot)?;
    let effective_model_id = if available_models
        .iter()
        .any(|model| model.id == target.preferred_model_id)
    {
        target.preferred_model_id.as_str()
    } else {
        provider_snapshot.default_model_id.as_str()
    };
    available_models
        .into_iter()
        .find(|model| model.id == effective_model_id)
        .ok_or_else(|| {
            ServiceError::validation(
                "effectiveTargetModel",
                "delegation target model is unavailable",
            )
            .into()
        })
}

pub(crate) fn assert_revisions(
    state: &AgentSettingsState,
    provider_snapshot: &ProviderModelSettingsSnapshot,
    expected_revision: i64,
    expected_model_catalog_revision: i64,
) -> Result<()> {
    if state.revision != expected_revision {
        return validation("expectedRevision");
    }
    if provider_snapshot.revision != expected_model_catalog_revision {
        return validation("expectedModelCatalogRevision");
    }
    Ok(())
}

pub(crate) fn require_template<'a>(
    state: &'a AgentSettingsState,
    template_id: &str,
) -> Result<&'a StoredAgentTemplate> {
    state
        .templates
        .iter()
        .find(|template| template.id == template_id)
        .ok_or_else(|| {
            ServiceError::not_found("agent_template", "agent template was not found").into()
        })
}

pub(crate) fn require_template_mut<'a>(
    state: &'a mut AgentSettingsState,
    template_id: &str,
) -> Result<&'a mut StoredAgentTemplate> {
    state
        .templates
        .iter_mut()
        .find(|template| template.id == template_id)
        .ok_or_else(|| {
            ServiceError::not_found("agent_template", "agent template was not found").into()
        })
}

pub(crate) fn require_route<'a>(state: &'a AgentSettingsState, route_id: &str) -> Result<&'a DelegationRoute> {
    state
        .routes
        .iter()
        .find(|route| route.id == route_id)
        .ok_or_else(|| {
            ServiceError::not_found("delegation_route", "delegation route was not found").into()
        })
}

pub(crate) fn require_route_mut<'a>(
    state: &'a mut AgentSettingsState,
    route_id: &str,
) -> Result<&'a mut DelegationRoute> {
    state
        .routes
        .iter_mut()
        .find(|route| route.id == route_id)
        .ok_or_else(|| {
            ServiceError::not_found("delegation_route", "delegation route was not found").into()
        })
}

pub(crate) fn require_route_index(state: &AgentSettingsState, route_id: &str) -> Result<usize> {
    state
        .routes
        .iter()
        .position(|route| route.id == route_id)
        .ok_or_else(|| {
            ServiceError::not_found("delegation_route", "delegation route was not found").into()
        })
}

pub(crate) fn identity_from_template(template: &StoredAgentTemplate) -> DelegationIdentitySnapshot {
    DelegationIdentitySnapshot {
        id: template.id.clone(),
        kind: template.kind.clone(),
        display_name: template.display_name.clone(),
        role: template.role.clone(),
    }
}

pub(crate) fn validate_agent_id(value: &str, field: &'static str) -> Result<()> {
    if value.is_empty()
        || value != value.trim()
        || utf16_len(value) > MAX_AGENT_ID_LENGTH
        || !value
            .chars()
            .next()
            .is_some_and(|character| character.is_ascii_lowercase() || character.is_ascii_digit())
        || !value.chars().all(|character| {
            character.is_ascii_lowercase()
                || character.is_ascii_digit()
                || matches!(character, '.' | '_' | '-')
        })
    {
        return validation(field);
    }
    Ok(())
}

pub(crate) fn validate_required_text(value: &str, max_length: usize, field: &'static str) -> Result<()> {
    if value.is_empty() || value != value.trim() || utf16_len(value) > max_length {
        return validation(field);
    }
    Ok(())
}

pub(crate) fn validate_optional_text(value: &str, max_length: usize, field: &'static str) -> Result<()> {
    if value != value.trim() || utf16_len(value) > max_length {
        return validation(field);
    }
    Ok(())
}

pub(crate) fn validate_receipt_metadata(receipt_id: &str, created_at: &str) -> Result<()> {
    validate_agent_id(receipt_id, "receiptId")?;
    let parsed = DateTime::parse_from_rfc3339(created_at).ok();
    if !parsed.is_some_and(|timestamp| {
        timestamp
            .to_utc()
            .to_rfc3339_opts(SecondsFormat::Millis, true)
            == created_at
    }) {
        return validation("createdAt");
    }
    Ok(())
}

pub(crate) fn utf16_len(value: &str) -> usize {
    value.encode_utf16().count()
}

pub(crate) fn validation<T>(field: &'static str) -> Result<T> {
    Err(ServiceError::validation(field, "agent settings input is invalid").into())
}

