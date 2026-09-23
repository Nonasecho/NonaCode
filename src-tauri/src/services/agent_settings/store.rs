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
pub(crate) struct AgentSettingsState {
    revision: i64,
    default_orchestrator_id: String,
    templates: Vec<StoredAgentTemplate>,
    routes: Vec<DelegationRoute>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct StoredAgentTemplate {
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
        db.with_config_read(|connection| {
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
        db.with_config_read(|connection| {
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

#[path = "store_tail.rs"]
mod tail;
pub(crate) use self::tail::*;

#[cfg(test)]
#[path = "store_tests.rs"] mod tests; 


