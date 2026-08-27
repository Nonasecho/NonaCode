//! Chat Context vertical slice (Task 5.4.1).
//!
//! Persists compaction checkpoints, projects a token budget over the live
//! transcript + turn queue, drives an LLM summarize step to compress history,
//! and streams compaction progress to the frontend over a Tauri Channel.
//!
//! Wire DTOs mirror `src/domain/chatContext.ts` (camelCase) one-to-one. The
//! domain invariant `budget.usedTokens === sum(sources.tokens)` is enforced by
//! construction in [`store::ChatContextStore::project_scope_state`].

mod store;

use std::collections::HashMap;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

use crate::services::lifecycle::LifecycleSupervisor;

/// The six context source kinds, in the fixed order
/// `system / history / checkpoint / attachments / memory / skills`.
/// Serialized lowercase to match `ChatContextSourceKind` in
/// `src/domain/chatContext.ts`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ChatContextSourceKindDto {
    System,
    History,
    Checkpoint,
    Attachments,
    Memory,
    Skills,
}

impl ChatContextSourceKindDto {
    /// The canonical 6-source order, matching `CHAT_CONTEXT_SOURCE_ORDER`.
    pub const ORDER: [Self; 6] = [
        Self::System,
        Self::History,
        Self::Checkpoint,
        Self::Attachments,
        Self::Memory,
        Self::Skills,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::System => "system",
            Self::History => "history",
            Self::Checkpoint => "checkpoint",
            Self::Attachments => "attachments",
            Self::Memory => "memory",
            Self::Skills => "skills",
        }
    }
}

/// Whether a source is injected, deferred, or excluded.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ChatContextInjectionStatusDto {
    Included,
    Deferred,
    Excluded,
}

/// Overall scope health: derived from the budget, or `compacting` / `failed`
/// when an active checkpoint drives the state.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ChatContextStatusDto {
    Healthy,
    Warning,
    Critical,
    Compacting,
    Failed,
}

/// Manual or automatic compaction trigger.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ChatContextCompactionTriggerDto {
    Manual,
    Automatic,
}

impl ChatContextCompactionTriggerDto {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Manual => "manual",
            Self::Automatic => "automatic",
        }
    }
}

/// Per-checkpoint lifecycle status.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ChatContextCheckpointStatusDto {
    Compacting,
    Completed,
    Failed,
}

impl ChatContextCheckpointStatusDto {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Compacting => "compacting",
            Self::Completed => "completed",
            Self::Failed => "failed",
        }
    }
}

/// The kind of a compaction progress update pushed over the Channel.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ChatContextCompactionUpdateKindDto {
    Started,
    Completed,
    Failed,
}

/// A single context source snapshot: kind, human labels, token count, and
/// injection status.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatContextSourceSnapshotDto {
    pub kind: ChatContextSourceKindDto,
    pub label: String,
    pub description: String,
    pub tokens: i64,
    pub injection_status: ChatContextInjectionStatusDto,
}

/// Token budget envelope. `used_tokens === sum(sources.tokens)` by invariant.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatContextBudgetDto {
    pub max_tokens: i64,
    pub used_tokens: i64,
    pub remaining_tokens: i64,
    pub reserved_tokens: i64,
    pub warning_at_tokens: i64,
    pub critical_at_tokens: i64,
    pub projected_queued_tokens: i64,
}

/// One persisted compaction checkpoint.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatContextCheckpointDto {
    pub id: String,
    pub generation: i64,
    pub trigger: ChatContextCompactionTriggerDto,
    pub status: ChatContextCheckpointStatusDto,
    pub compacted_through_sequence: i64,
    pub before_tokens: i64,
    pub after_tokens: Option<i64>,
    pub summary: String,
    pub retained_facts: Vec<String>,
    pub sources: Vec<ChatContextSourceSnapshotDto>,
    pub started_at: String,
    pub ended_at: Option<String>,
    pub error: Option<String>,
}

/// Full scope projection: budget, 6 sources, active checkpoint, and history.
/// `context_window_known` reports whether `budget.max_tokens` came from the
/// model's configured context window (true) or the fallback profile (false),
/// so the UI can flag an estimate instead of a real limit.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatContextScopeStateDto {
    pub workspace_path: String,
    pub conversation_id: String,
    pub generation: i64,
    pub status: ChatContextStatusDto,
    pub automatic_compaction_pending: bool,
    pub budget: ChatContextBudgetDto,
    pub sources: Vec<ChatContextSourceSnapshotDto>,
    pub active_checkpoint: Option<ChatContextCheckpointDto>,
    pub checkpoints: Vec<ChatContextCheckpointDto>,
    #[serde(default = "default_context_window_known")]
    pub context_window_known: bool,
}

fn default_context_window_known() -> bool {
    true
}

/// A compaction progress update pushed over the Tauri Channel. Mirrors
/// `ChatContextCompactionUpdate`.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatContextCompactionUpdateDto {
    pub kind: ChatContextCompactionUpdateKindDto,
    pub state: ChatContextScopeStateDto,
    pub checkpoint: ChatContextCheckpointDto,
}

/// Final result of a compaction operation. Mirrors `ChatContextCompactionResult`.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatContextCompactionResultDto {
    pub workspace_path: String,
    pub conversation_id: String,
    pub state: ChatContextScopeStateDto,
    pub checkpoint: ChatContextCheckpointDto,
}

/// Scope request shared by `get_scope_state` and `follow_scope`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatContextScopeRequest {
    pub workspace_path: String,
    pub conversation_id: String,
}

/// Compaction request.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatContextCompactionRequest {
    pub workspace_path: String,
    pub conversation_id: String,
    pub trigger: ChatContextCompactionTriggerDto,
}

/// In-memory record of an active compaction flight for one scope. Held under
/// the store's per-scope mutex so a second `compact` call for the same scope
/// is rejected while the first is still running.
#[derive(Debug, Clone)]
pub(crate) struct ActiveFlight {
    pub(crate) checkpoint_id: String,
    #[allow(dead_code)]
    pub(crate) generation: i64,
}

/// Holds per-scope in-flight compaction state plus a reference to the shared
/// lifecycle supervisor (reserved for supervised summarize tasks in a
/// follow-up; today `compact` runs inline).
#[derive(Debug)]
pub struct ChatContextStore {
    flights: Mutex<HashMap<String, ActiveFlight>>,
    #[allow(dead_code)]
    supervisor: LifecycleSupervisor,
}

impl ChatContextStore {
    pub fn new(supervisor: LifecycleSupervisor) -> Self {
        Self {
            flights: Mutex::new(HashMap::new()),
            supervisor,
        }
    }

    /// A process restart cannot retain a live compaction task. Convert any
    /// persisted active checkpoints into a terminal failure before commands are
    /// served, so the UI and generation state cannot remain stuck forever.
    pub fn recover_in_flight(db: &crate::db::AppDatabase) -> anyhow::Result<()> {
        let ended_at = chrono::Utc::now().to_rfc3339();
        db.with_chat_history_mut(|conn| {
            conn.execute(
                "UPDATE chat_context_checkpoint
                 SET status = 'failed', ended_at = ?1,
                     error = 'Chat context compaction was interrupted by application restart'
                 WHERE status = 'compacting'",
                rusqlite::params![ended_at],
            )?;
            Ok(())
        })
    }

    /// The canonical scope key used by the in-flight map. Mirrors the TS
    /// `chatComposerScopeKey` helper.
    pub(crate) fn scope_key(workspace_path: &str, conversation_id: &str) -> String {
        format!("{workspace_path}\u{1}{conversation_id}")
    }

    /// Inserts an active flight for a scope, returning `Err` if one already
    /// exists (double-compact guard).
    pub(crate) fn register_flight(&self, flight: ActiveFlight, key: &str) -> Result<(), ()> {
        let mut flights = self.flights.lock().map_err(|_| ())?;
        if flights.contains_key(key) {
            return Err(());
        }
        flights.insert(key.to_string(), flight);
        Ok(())
    }

    /// Removes an active flight, matching by checkpoint id so a stale entry
    /// from a superseded flight is never cleared by the wrong caller.
    pub(crate) fn clear_flight(&self, key: &str, checkpoint_id: &str) {
        if let Ok(mut flights) = self.flights.lock() {
            if flights.get(key).map(|f| f.checkpoint_id.as_str()) == Some(checkpoint_id) {
                flights.remove(key);
            }
        }
    }

    /// Returns a snapshot of the active flight for a scope, if any.
    pub(crate) fn active_flight(&self, key: &str) -> Option<ActiveFlight> {
        self.flights
            .lock()
            .ok()
            .and_then(|flights| flights.get(key).cloned())
    }
}

// Budget profile constants. The budget envelope scales to the active model's
// configured context window; MAX_TOKENS is the default assumed window when the
// model or its window is unknown (256k matches the typical modern default;
// `context_window_known` stays false so the UI still marks it as an estimate).
// Warning/critical thresholds are derived at 60% / 80% of the window, and
// reserved tokens are clamped to a quarter of the window so `remaining` stays
// meaningful for small models.
const MAX_TOKENS: i64 = 256_000;
const MIN_CONTEXT_WINDOW: i64 = 1024;
const RESERVED_TOKENS: i64 = 1024;

// Fixed token estimate for the system prompt source. History tokens are
// computed from the live transcript; the other five are UX placeholders until
// their backing stores ship.
const SYSTEM_SOURCE_TOKENS: i64 = 720;
