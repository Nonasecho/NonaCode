pub mod agent_settings;
#[cfg(test)]
mod chat_history_integration_tests;
pub mod conversation;
pub(crate) mod error;
pub mod history_search;
pub mod ledger;
#[cfg(test)]
mod memory_integration_tests;
// Task 0.7.1 establishes this foundation before the first long-running consumer.
#[allow(dead_code)]
pub mod lifecycle;
pub mod memory;
pub mod memory_organizer;
pub mod provider_model_settings;
pub mod skill_library;
// Task 0.4.1 establishes this boundary before the first real filesystem consumer.
#[allow(dead_code)]
pub mod security;
pub mod transcript;
pub mod workspace;
