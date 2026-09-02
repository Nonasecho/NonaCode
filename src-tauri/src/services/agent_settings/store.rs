use std::collections::HashSet;

use anyhow::{Context, Result};
use chrono::{DateTime, SecondsFormat, Utc};
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    db::AppDatabase,
    services::{
        error::ServiceError,
        provider_model_settings::store::{
            load_snapshot as load_provider_snapshot, ProviderModelSettingsSnapshot,
        },
    },
};

const MAX_AGENT_ID_LENGTH: usize = 64;
const MAX_AGENT_DISPLAY_NAME_LENGTH: usize = 80;
const MAX_AGENT_ROLE_LENGTH: usize = 100;
const MAX_AGENT_DESCRIPTION_LENGTH: usize = 320;
const MAX_AGENT_INSTRUCTIONS_LENGTH: usize = 4_000;
const MAX_DELEGATION_ROUTE_LABEL_LENGTH: usize = 100;
const MAX_DELEGATION_TASK_SUMMARY_LENGTH: usize = 1_200;

#[derive(Debug, Default)]
pub struct AgentSettingsStore;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentSettingsSnapshot {
    pub revision: i64,
    pub model_catalog_revision: i64,
    pub capabilities: AgentSettingsCapabilities,
    pub default_orchestrator_id: String,
    pub default_model_id: String,
    pub available_models: Vec<AgentModelOption>,
    pub templates: Vec<AgentTemplate>,
    pub routes: Vec<DelegationRoute>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentSettingsCapabilities {
    pub catalog: &'static str,
    pub delegation: &'static str,
    pub execution: &'static str,
    pub persistence: &'static str,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentModelOption {
    pub id: String,
    pub provider_id: String,
    pub label: String,
    pub description: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentTemplate {
    pub id: String,
    pub kind: String,
    pub origin: String,
    pub enabled: bool,
    pub display_name: String,
    pub role: String,
    pub description: String,
    pub instructions: String,
    pub preferred_model_id: String,
    pub effective_model_id: String,
    pub model_binding_status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DelegationRoute {
    pub id: String,
    pub label: String,
    pub enabled: bool,
    pub source_agent_id: String,
    pub target_agent_id: String,
    pub trigger_policy: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateAgentTemplateDraft {
    pub id: String,
    pub kind: String,
    pub enabled: bool,
    pub display_name: String,
    pub role: String,
    pub description: String,
    pub instructions: String,
    pub preferred_model_id: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "action", rename_all_fields = "camelCase")]
pub enum AgentSettingsMutationInput {
    #[serde(rename = "create-template")]
    CreateTemplate {
        expected_revision: i64,
        expected_model_catalog_revision: i64,
        template: CreateAgentTemplateDraft,
    },
    #[serde(rename = "update-template")]
    UpdateTemplate {
        expected_revision: i64,
        expected_model_catalog_revision: i64,
        template_id: String,
        display_name: String,
        role: String,
        description: String,
        instructions: String,
        preferred_model_id: String,
    },
    #[serde(rename = "set-template-enabled")]
    SetTemplateEnabled {
        expected_revision: i64,
        expected_model_catalog_revision: i64,
        template_id: String,
        enabled: bool,
    },
    #[serde(rename = "remove-template")]
    RemoveTemplate {
        expected_revision: i64,
        expected_model_catalog_revision: i64,
        template_id: String,
    },
    #[serde(rename = "set-default-orchestrator")]
    SetDefaultOrchestrator {
        expected_revision: i64,
        expected_model_catalog_revision: i64,
        template_id: String,
    },
    #[serde(rename = "create-route")]
    CreateRoute {
        expected_revision: i64,
        expected_model_catalog_revision: i64,
        route: DelegationRoute,
    },
    #[serde(rename = "update-route")]
    UpdateRoute {
        expected_revision: i64,
        expected_model_catalog_revision: i64,
        route_id: String,
        label: String,
        source_agent_id: String,
        target_agent_id: String,
        trigger_policy: String,
    },
    #[serde(rename = "set-route-enabled")]
    SetRouteEnabled {
        expected_revision: i64,
        expected_model_catalog_revision: i64,
        route_id: String,
        enabled: bool,
    },
    #[serde(rename = "remove-route")]
    RemoveRoute {
        expected_revision: i64,
        expected_model_catalog_revision: i64,
        route_id: String,
    },
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DelegationRequestInput {
    pub expected_revision: i64,
    pub expected_model_catalog_revision: i64,
    pub route_id: String,
    pub task_summary: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DelegationIdentitySnapshot {
    pub id: String,
    pub kind: String,
    pub display_name: String,
    pub role: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DelegationReceipt {
    pub id: String,
    pub created_at: String,
    pub outcome: &'static str,
    pub execution_occurred: bool,
    pub agent_revision: i64,
    pub model_catalog_revision: i64,
    pub route: DelegationRoute,
    pub source: DelegationIdentitySnapshot,
    pub target: DelegationIdentitySnapshot,
    pub effective_target_model: AgentModelOption,
    pub task_summary: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct AgentSettingsState {
    revision: i64,
    default_orchestrator_id: String,
    templates: Vec<StoredAgentTemplate>,
    routes: Vec<DelegationRoute>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct StoredAgentTemplate {
    id: String,
    kind: String,
    origin: String,
    enabled: bool,
    display_name: String,
    role: String,
    description: String,
    instructions: String,
    preferred_model_id: String,
}

impl AgentSettingsStore {
    pub fn new() -> Self {
        Self
    }

    pub fn load_catalog(&self, db: &AppDatabase) -> Result<AgentSettingsSnapshot> {
        db.with_config(|connection| {
            let state = load_state(connection)?;
            let provider_snapshot = load_provider_snapshot(connection)?;
            project_snapshot(&state, &provider_snapshot)
        })
    }

    pub fn mutate_catalog(
        &self,
        db: &AppDatabase,
        input: AgentSettingsMutationInput,
    ) -> Result<AgentSettingsSnapshot> {
        input.validate()?;
        let expected_revision = input.expected_revision();
        let expected_model_catalog_revision = input.expected_model_catalog_revision();
        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start agent settings mutation transaction")?;
            let current = load_state(&transaction)?;
            let provider_snapshot = load_provider_snapshot(&transaction)?;
            assert_revisions(
                &current,
                &provider_snapshot,
                expected_revision,
                expected_model_catalog_revision,
            )?;
            validate_state(&current)?;

            let mut next = current.clone();
            apply_mutation(&mut next, &provider_snapshot, input)?;
            normalize_default_orchestrator(&mut next)?;
            validate_state(&next)?;
            let projected = project_snapshot(&next, &provider_snapshot)?;
            if next == current {
                return Ok(projected);
            }

            next.revision = current.revision + 1;
            persist_state(&transaction, &next)?;
            transaction
                .commit()
                .context("commit agent settings mutation transaction")?;
            project_snapshot(&next, &provider_snapshot)
        })
    }

    pub fn test_delegation(
        &self,
        db: &AppDatabase,
        input: DelegationRequestInput,
    ) -> Result<DelegationReceipt> {
        self.test_delegation_with_metadata(
            db,
            input,
            format!("delegation-receipt-{}", Uuid::new_v4()),
            Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true),
        )
    }

    fn test_delegation_with_metadata(
        &self,
        db: &AppDatabase,
        input: DelegationRequestInput,
        receipt_id: String,
        created_at: String,
    ) -> Result<DelegationReceipt> {
        input.validate()?;
        validate_receipt_metadata(&receipt_id, &created_at)?;
        db.with_config(|connection| {
            let state = load_state(connection)?;
            let provider_snapshot = load_provider_snapshot(connection)?;
            assert_revisions(
                &state,
                &provider_snapshot,
                input.expected_revision,
                input.expected_model_catalog_revision,
            )?;

            let route = require_route(&state, &input.route_id)?.clone();
            validate_route(&route)?;
            if !route.enabled {
                return validation("routeId");
            }
            let source = state
                .templates
                .iter()
                .find(|template| template.id == route.source_agent_id)
                .ok_or_else(|| {
                    ServiceError::not_found(
                        "agent_template",
                        "delegation route endpoint is missing",
                    )
                })?;
            let target = state
                .templates
                .iter()
                .find(|template| template.id == route.target_agent_id)
                .ok_or_else(|| {
                    ServiceError::not_found(
                        "agent_template",
                        "delegation route endpoint is missing",
                    )
                })?;
            validate_stored_template(source)?;
            validate_stored_template(target)?;
            if source.kind != "orchestrator" || target.kind != "subagent" {
                return validation("routeId");
            }
            if !source.enabled || !target.enabled {
                return validation("routeId");
            }

            let effective_target_model =
                resolve_effective_target_model(target, &provider_snapshot)?;

            Ok(DelegationReceipt {
                id: receipt_id,
                created_at,
                outcome: "simulated",
                execution_occurred: false,
                agent_revision: state.revision,
                model_catalog_revision: provider_snapshot.revision,
                route,
                source: identity_from_template(source),
                target: identity_from_template(target),
                effective_target_model,
                task_summary: input.task_summary,
            })
        })
    }
}

impl AgentSettingsMutationInput {
    fn expected_revision(&self) -> i64 {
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

    fn expected_model_catalog_revision(&self) -> i64 {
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

    fn validate(&self) -> Result<()> {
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
    fn validate(&self) -> Result<()> {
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

fn apply_mutation(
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

fn load_state(connection: &Connection) -> Result<AgentSettingsState> {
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

fn persist_state(transaction: &Transaction<'_>, state: &AgentSettingsState) -> Result<()> {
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

fn project_snapshot(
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

fn project_available_models(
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

fn validate_state(state: &AgentSettingsState) -> Result<()> {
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

fn validate_stored_template(template: &StoredAgentTemplate) -> Result<()> {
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

fn validate_template_draft(template: &CreateAgentTemplateDraft) -> Result<()> {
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

fn validate_editable_template_fields(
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

fn validate_route(route: &DelegationRoute) -> Result<()> {
    validate_agent_id(&route.id, "routeId")?;
    validate_required_text(&route.label, MAX_DELEGATION_ROUTE_LABEL_LENGTH, "label")?;
    validate_agent_id(&route.source_agent_id, "sourceAgentId")?;
    validate_agent_id(&route.target_agent_id, "targetAgentId")?;
    if !matches!(route.trigger_policy.as_str(), "explicit" | "confirm") {
        return validation("triggerPolicy");
    }
    Ok(())
}

fn validate_route_against_state(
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

fn normalize_default_orchestrator(state: &mut AgentSettingsState) -> Result<()> {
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

fn assert_preferred_model_available(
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

fn resolve_effective_target_model(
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

fn assert_revisions(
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

fn require_template<'a>(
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

fn require_template_mut<'a>(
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

fn require_route<'a>(state: &'a AgentSettingsState, route_id: &str) -> Result<&'a DelegationRoute> {
    state
        .routes
        .iter()
        .find(|route| route.id == route_id)
        .ok_or_else(|| {
            ServiceError::not_found("delegation_route", "delegation route was not found").into()
        })
}

fn require_route_mut<'a>(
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

fn require_route_index(state: &AgentSettingsState, route_id: &str) -> Result<usize> {
    state
        .routes
        .iter()
        .position(|route| route.id == route_id)
        .ok_or_else(|| {
            ServiceError::not_found("delegation_route", "delegation route was not found").into()
        })
}

fn identity_from_template(template: &StoredAgentTemplate) -> DelegationIdentitySnapshot {
    DelegationIdentitySnapshot {
        id: template.id.clone(),
        kind: template.kind.clone(),
        display_name: template.display_name.clone(),
        role: template.role.clone(),
    }
}

fn validate_agent_id(value: &str, field: &'static str) -> Result<()> {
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

fn validate_required_text(value: &str, max_length: usize, field: &'static str) -> Result<()> {
    if value.is_empty() || value != value.trim() || utf16_len(value) > max_length {
        return validation(field);
    }
    Ok(())
}

fn validate_optional_text(value: &str, max_length: usize, field: &'static str) -> Result<()> {
    if value != value.trim() || utf16_len(value) > max_length {
        return validation(field);
    }
    Ok(())
}

fn validate_receipt_metadata(receipt_id: &str, created_at: &str) -> Result<()> {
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

fn utf16_len(value: &str) -> usize {
    value.encode_utf16().count()
}

fn validation<T>(field: &'static str) -> Result<T> {
    Err(ServiceError::validation(field, "agent settings input is invalid").into())
}

#[cfg(test)]
mod tests {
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
}
