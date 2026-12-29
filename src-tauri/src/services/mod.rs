pub mod agent_settings;
pub mod app_settings;
pub mod attachment;
pub mod auto_work_contract;
// Dormant Stage C Auto Work pipeline: production chat streaming still runs the
// legacy dispatcher until the Stage D capability handshake lands. Compiled for
// tests only so the design and its `#[cfg(test)]` integration tests keep
// running while the shipped binary does not carry an unwired pipeline; removing
// the gate is the activation step.
#[cfg(test)]
pub mod auto_work_orchestrator;
#[cfg(test)]
mod automation_integration_tests;
pub mod chat_composer;
pub mod chat_context;
#[cfg(test)]
mod chat_history_integration_tests;
#[cfg(test)]
mod chat_runtime_integration_tests;
pub mod chat_streaming;
pub mod chat_turn_queue;
pub mod claw_hub;
pub mod cli_harness;
pub mod conversation;
pub mod cron_run;
pub mod cron_task;
pub(crate) mod error;
pub mod execution_coordination;
pub mod execution_policy;
pub mod history_search;
pub mod keystore;
pub mod ledger;
pub mod mcp_hub;
#[cfg(test)]
mod mcp_hubs_integration_tests;
pub mod mcp_server;
#[cfg(test)]
mod memory_integration_tests;
// Task 0.7.1 establishes this foundation before the first long-running consumer.
#[allow(dead_code)]
pub mod lifecycle;
pub mod memory;
pub mod memory_organizer;
pub mod provider_api;
pub mod provider_http;
pub mod provider_model_settings;
pub mod scm;
pub mod security;
pub mod skill_library;
pub mod stage_workflow;
pub mod system_tools;
pub mod terminal_jobs;
#[cfg(test)]
mod terminal_system_tools_integration_tests;
pub mod transcript;
pub mod tool_catalog;
pub mod tunnel;
#[cfg(test)]
mod workflow_execution_integration_tests;
pub mod workspace;
pub mod workspace_files;
#[cfg(test)]
mod workspace_files_git_integration_tests;
