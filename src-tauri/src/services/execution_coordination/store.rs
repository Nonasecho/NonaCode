use std::collections::HashSet;

use anyhow::{Context, Result};
use chrono::{DateTime, SecondsFormat, Utc};
use rusqlite::{params, Connection, OptionalExtension, Transaction};

use crate::{
    db::AppDatabase,
    services::{
        error::ServiceError,
        execution_coordination::{
            AgentIdentityDto, MessageBusCapabilitiesDto, MessageBusMessageDto,
            MessageBusSnapshotDto, SendMessageRequest, TodoCapabilitiesDto, TodoItemDto,
            TodoMutationRequest, TodoSnapshotDto, TodoStatusDto, MAX_AGENT_ID_LENGTH,
            MAX_DISPLAY_NAME_LENGTH, MAX_MESSAGES, MAX_MESSAGE_BODY_LENGTH, MAX_MESSAGE_ID_LENGTH,
            MAX_MESSAGE_PARTICIPANTS, MAX_ROLE_LENGTH, MAX_TODO_DESCRIPTION_LENGTH,
            MAX_TODO_ID_LENGTH, MAX_TODO_ITEMS, MAX_TODO_TITLE_LENGTH, MAX_WORKSPACE_PATH_LENGTH,
        },
        workspace::path::workspace_path_key,
    },
};


#[path = "store_ops.rs"]
mod ops;
pub(crate) use self::ops::*;

/// Stateless execution coordination store. Message Bus and Todo persistence
/// lives in the config DB; the store holds no per-workspace caches. Constructed
/// once and held in [`crate::AppState`].
#[derive(Debug, Default)]
pub struct ExecutionCoordinationStore;

impl ExecutionCoordinationStore {
    pub fn new() -> Self {
        Self
    }
}

/// Upper bound for one projected Message Bus page.
///
/// Only the projection is bounded. `load_message_state` deliberately stays
/// unbounded, because `send_message` reads the whole list, appends one message
/// and writes the whole list back through `persist_message_state`: bounding that
/// read would silently delete every message older than the page. The bounded
/// read lives in `load_message_page` instead, and `has_more` reports the
/// truncation so the UI can say that older messages are not shown.
const MAX_MESSAGE_PAGE: usize = 50;

/// Minimal Agent settings projection this aggregate needs: the catalog
/// revision (the second Message Bus optimistic lock) and the identity rows used
/// to validate participants and project the participant directory.
struct AgentIdentityCatalog {
    revision: i64,
    agents: Vec<StoredAgentIdentity>,
}

struct StoredAgentIdentity {
    id: String,
    kind: String,
    enabled: bool,
    display_name: String,
    role: String,
}

/// One persisted message with its frozen identity snapshots. Mirrors
/// `MessageBusMessage` plus the storage sort order.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct StoredMessage {
    id: String,
    sent_at: String,
    source: AgentIdentityDto,
    target: AgentIdentityDto,
    body: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct MessageBusState {
    revision: i64,
    messages: Vec<StoredMessage>,
}

/// One bounded, read-only Message Bus page: the revision, at most
/// `MAX_MESSAGE_PAGE` messages in oldest-first order, and whether older messages
/// were dropped.
///
/// This is deliberately a separate type from [`MessageBusState`]. That struct is
/// the persisted shape (`send_message` clones it, appends and writes it back), so
/// it must never carry a truncated list; the page is what the snapshot projects.
struct MessageBusPage {
    revision: i64,
    messages: Vec<StoredMessage>,
    has_more: bool,
}

impl MessageBusPage {
    /// Bounds an already-loaded full state to its newest page. `send_message`
    /// reads and writes the complete list but returns the same snapshot shape as
    /// `load_messages`, so it projects through this rather than exposing the full
    /// history it just persisted.
    fn newest_of(state: &MessageBusState) -> Self {
        let first = state.messages.len().saturating_sub(MAX_MESSAGE_PAGE);
        Self {
            revision: state.revision,
            messages: state.messages[first..].to_vec(),
            has_more: first > 0,
        }
    }
}

/// One persisted Todo item with its storage sort order. Mirrors `TodoItem`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct StoredTodoItem {
    id: String,
    title: String,
    description: String,
    status: TodoStatusDto,
    created_at: String,
    updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct TodoState {
    revision: i64,
    items: Vec<StoredTodoItem>,
}

/// Fixture messages seeded lazily on first workspace access. Mirrors
/// `initialMessageSpecs` in
/// `src/mocks/fixtures/executionCoordinationFixtures.ts`.
const FIXTURE_MESSAGES: &[(&str, &str, &str, &str, &str)] = &[
    (
        "message-fixture-1",
        "2026-07-17T23:58:00.000Z",
        "orchestrator-main",
        "research-specialist",
        "Collect source-backed evidence for the current policy boundary.",
    ),
    (
        "message-fixture-2",
        "2026-07-17T23:59:00.000Z",
        "research-specialist",
        "orchestrator-main",
        "The current workflow remains simulated and session-only.",
    ),
];

/// Fixture Todo items seeded lazily on first workspace access. Mirrors
/// `initialTodoState` in `src/mocks/fixtures/executionCoordinationFixtures.ts`.
const FIXTURE_TODO_ITEMS: &[(&str, &str, &str, &str, &str, &str)] = &[
    (
        "todo-fixture-1",
        "Review execution policy boundaries",
        "Confirm that policy settings do not create a worktree or apply files.",
        "pending",
        "2026-07-17T23:56:00.000Z",
        "2026-07-17T23:56:00.000Z",
    ),
    (
        "todo-fixture-2",
        "Inspect simulated coordination state",
        "Verify Message Bus history and Todo state remain in session memory.",
        "in-progress",
        "2026-07-17T23:57:00.000Z",
        "2026-07-17T23:57:00.000Z",
    ),
];

/// Legal status transitions. Mirrors `TODO_TRANSITIONS` in
/// `src/domain/todo.ts`; staying on the current status is always allowed.
fn status_transition_allowed(current: TodoStatusDto, next: TodoStatusDto) -> bool {
    if current == next {
        return true;
    }
    match current {
        TodoStatusDto::Pending => {
            matches!(next, TodoStatusDto::InProgress | TodoStatusDto::Cancelled)
        }
        TodoStatusDto::InProgress => matches!(
            next,
            TodoStatusDto::Pending | TodoStatusDto::Completed | TodoStatusDto::Cancelled
        ),
        TodoStatusDto::Completed => matches!(next, TodoStatusDto::Pending),
        TodoStatusDto::Cancelled => matches!(next, TodoStatusDto::Pending),
    }
}

// ---------- Message Bus ----------

/// Loads (lazily seeding the fixture history on first access) the Message Bus
/// for one workspace and projects a snapshot with the current Agent identity
/// directory. Both `loadMessages` and `sendMessage` validate the Agent catalog
/// revision, so every projection is coherent with the catalog it reads.
pub fn load_messages(db: &AppDatabase, workspace_path: &str) -> Result<MessageBusSnapshotDto> {
    validate_workspace_path(workspace_path)?;
    db.with_config_mut(|connection| {
        let transaction = connection
            .transaction()
            .context("start message bus load transaction")?;
        let workspace_key = workspace_path_key(workspace_path)?;
        let catalog = load_agent_identity_catalog(&transaction)?;
        let page = ensure_message_page(&transaction, &workspace_key, &catalog)?;
        let projected = project_message_snapshot(workspace_path, &page, &catalog)?;
        transaction
            .commit()
            .context("commit message bus load transaction")?;
        Ok(projected)
    })
}

/// Appends one simulated message with the dual optimistic lock (Message Bus
/// revision + Agent catalog revision). The source/target must be current
/// enabled Agents; the message id and sent-at timestamp are supplied by the
/// caller (the command layer) and validated here.
pub fn send_message(
    db: &AppDatabase,
    input: SendMessageRequest,
    message_id: String,
    sent_at: String,
) -> Result<MessageBusSnapshotDto> {
    validate_send_request(&input)?;
    validate_message_metadata(&message_id, &sent_at)?;
    db.with_config_mut(|connection| {
        let transaction = connection
            .transaction()
            .context("start message bus send transaction")?;
        let workspace_key = workspace_path_key(&input.workspace_path)?;
        let catalog = load_agent_identity_catalog(&transaction)?;
        if catalog.revision != input.expected_agent_catalog_revision {
            return validation("expectedAgentCatalogRevision");
        }
        let current = ensure_message_state(&transaction, &workspace_key, &catalog)?;
        if current.revision != input.expected_revision {
            return validation("expectedRevision");
        }
        let source = find_enabled_agent(&catalog, &input.source_agent_id)
            .ok_or_else(participant_validation_error)?;
        let target = find_enabled_agent(&catalog, &input.target_agent_id)
            .ok_or_else(participant_validation_error)?;

        let message = StoredMessage {
            id: message_id,
            sent_at,
            source: identity_from_agent(source),
            target: identity_from_agent(target),
            body: input.body,
        };
        let mut next = current.clone();
        next.revision = current.revision + 1;
        next.messages.push(message);
        validate_message_state(&next)?;
        persist_message_state(&transaction, &workspace_key, &next)?;
        transaction
            .commit()
            .context("commit message bus send transaction")?;
        project_message_snapshot(&input.workspace_path, &MessageBusPage::newest_of(&next), &catalog)
    })
}

// ---------- Todo ----------

/// Loads (lazily seeding the fixture items on first access) the Todo list for
/// one workspace.
pub fn load_todos(db: &AppDatabase, workspace_path: &str) -> Result<TodoSnapshotDto> {
    validate_workspace_path(workspace_path)?;
    db.with_config_mut(|connection| {
        let transaction = connection
            .transaction()
            .context("start todo load transaction")?;
        let workspace_key = workspace_path_key(workspace_path)?;
        let state = ensure_todo_state(&transaction, &workspace_key)?;
        let projected = project_todo_snapshot(workspace_path, &state)?;
        transaction
            .commit()
            .context("commit todo load transaction")?;
        Ok(projected)
    })
}

/// Applies one Todo mutation under a single config transaction with the
/// optimistic lock, domain status transitions, and Mock-parity no-op semantics
/// (identical updates do not bump the revision). A new item id and timestamp
/// are supplied by the caller (the command layer) and validated here.
pub fn mutate_todo(
    db: &AppDatabase,
    input: TodoMutationRequest,
    new_item_id: Option<String>,
    timestamp: String,
) -> Result<TodoSnapshotDto> {
    validate_todo_mutation(&input)?;
    validate_todo_timestamp(&timestamp)?;
    if let Some(new_id) = &new_item_id {
        validate_todo_id(new_id)?;
    }
    db.with_config_mut(|connection| {
        let transaction = connection
            .transaction()
            .context("start todo mutation transaction")?;
        let workspace_key = workspace_path_key(input.workspace_path())?;
        let current = ensure_todo_state(&transaction, &workspace_key)?;
        if current.revision != input.expected_revision() {
            return validation("expectedRevision");
        }
        let mut next = current.clone();
        let changed = apply_todo_mutation(&mut next, &input, new_item_id.as_deref(), &timestamp)?;
        validate_todo_state(&next)?;
        if !changed {
            // Semantic no-op: commit the (possibly fresh) seed but do not bump.
            let projected = project_todo_snapshot(input.workspace_path(), &next)?;
            transaction
                .commit()
                .context("commit todo no-op transaction")?;
            return Ok(projected);
        }
        next.revision = current.revision + 1;
        persist_todo_state(&transaction, &workspace_key, &next)?;
        transaction
            .commit()
            .context("commit todo mutation transaction")?;
        project_todo_snapshot(input.workspace_path(), &next)
    })
}

// ---------- Agent identity catalog ----------

/// Reads the Agent settings revision and template identities (in sort order)
/// from the config database. Mirrors `MockAgentSettingsStore.captureIdentityCatalog`.
fn load_agent_identity_catalog(connection: &Connection) -> Result<AgentIdentityCatalog> {
    let revision = connection
        .query_row(
            "SELECT revision FROM agent_settings_state WHERE singleton_id = 1",
            [],
            |row| row.get::<_, i64>(0),
        )
        .optional()
        .context("query agent settings revision")?
        .ok_or_else(|| {
            ServiceError::not_found("agent_settings", "agent settings state is missing")
        })?;

    let mut statement = connection
        .prepare(
            "SELECT id, kind, enabled, display_name, role
             FROM agent_settings_template ORDER BY sort_order ASC",
        )
        .context("prepare agent identity query")?;
    let agents = statement
        .query_map([], |row| {
            Ok(StoredAgentIdentity {
                id: row.get(0)?,
                kind: row.get(1)?,
                enabled: row.get::<_, i64>(2)? != 0,
                display_name: row.get(3)?,
                role: row.get(4)?,
            })
        })
        .context("query agent identities")?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(AgentIdentityCatalog { revision, agents })
}

fn find_enabled_agent<'a>(
    catalog: &'a AgentIdentityCatalog,
    id: &str,
) -> Option<&'a StoredAgentIdentity> {
    catalog
        .agents
        .iter()
        .find(|agent| agent.id == id && agent.enabled)
}

fn identity_from_agent(agent: &StoredAgentIdentity) -> AgentIdentityDto {
    AgentIdentityDto {
        id: agent.id.clone(),
        kind: agent.kind.clone(),
        display_name: agent.display_name.clone(),
        role: agent.role.clone(),
    }
}

// ---------- Message Bus state ----------

/// Loads one workspace's full Message Bus state, seeding the fixture history on
/// first access. Used by `send_message`, which must see (and then rewrite) every
/// persisted message, so this read stays unbounded on purpose.
fn ensure_message_state(
    transaction: &Transaction<'_>,
    workspace_key: &str,
    catalog: &AgentIdentityCatalog,
) -> Result<MessageBusState> {
    if let Some(state) = load_message_state(transaction, workspace_key)? {
        return Ok(state);
    }
    seed_message_state(transaction, workspace_key, catalog)
}

/// Loads one workspace's bounded Message Bus page for projection, seeding the
/// fixture history on first access. Mirrors `ensure_message_state` except that
/// the read is bounded; the seeded fixture history is far below the page bound,
/// so a freshly seeded workspace is never truncated.
fn ensure_message_page(
    transaction: &Transaction<'_>,
    workspace_key: &str,
    catalog: &AgentIdentityCatalog,
) -> Result<MessageBusPage> {
    if let Some(page) = load_message_page(transaction, workspace_key)? {
        return Ok(page);
    }
    let seeded = seed_message_state(transaction, workspace_key, catalog)?;
    Ok(MessageBusPage {
        revision: seeded.revision,
        messages: seeded.messages,
        has_more: false,
    })
}

/// Seeds the fixture history on first access. The fixture message identities
/// resolve from the current Agent catalog, mirroring the Mock store's
/// seed-at-first-access behavior. Shared by the bounded and unbounded reads so
/// both seed byte-identical history.
fn seed_message_state(
    transaction: &Transaction<'_>,
    workspace_key: &str,
    catalog: &AgentIdentityCatalog,
) -> Result<MessageBusState> {
    let mut messages = Vec::with_capacity(FIXTURE_MESSAGES.len());
    for (id, sent_at, source_agent_id, target_agent_id, body) in FIXTURE_MESSAGES.iter() {
        let source = catalog
            .agents
            .iter()
            .find(|agent| &agent.id == source_agent_id)
            .ok_or_else(|| {
                ServiceError::validation(
                    "participant",
                    "message fixture agent identity is unavailable",
                )
            })?;
        let target = catalog
            .agents
            .iter()
            .find(|agent| &agent.id == target_agent_id)
            .ok_or_else(|| {
                ServiceError::validation(
                    "participant",
                    "message fixture agent identity is unavailable",
                )
            })?;
        messages.push(StoredMessage {
            id: (*id).to_owned(),
            sent_at: (*sent_at).to_owned(),
            source: identity_from_agent(source),
            target: identity_from_agent(target),
            body: (*body).to_owned(),
        });
    }
    let seeded = MessageBusState {
        revision: 1,
        messages,
    };
    validate_message_state(&seeded)?;
    persist_message_state(transaction, workspace_key, &seeded)?;
    Ok(seeded)
}

/// Reads every persisted message for one workspace, oldest-first. Feeds
/// `send_message`'s read-modify-write, so it is deliberately unbounded: the
/// bounded projection page is [`load_message_page`].
fn load_message_state(
    connection: &Connection,
    workspace_key: &str,
) -> Result<Option<MessageBusState>> {
    let revision = connection
        .query_row(
            "SELECT revision FROM execution_coordination_message_state
             WHERE workspace_path_key = ?1",
            params![workspace_key],
            |row| row.get::<_, i64>(0),
        )
        .optional()
        .context("query execution coordination message state")?;
    let Some(revision) = revision else {
        return Ok(None);
    };

    let mut statement = connection
        .prepare(
            "SELECT id, sent_at,
                    source_agent_id, source_kind, source_display_name, source_role,
                    target_agent_id, target_kind, target_display_name, target_role,
                    body
             FROM execution_coordination_message
             WHERE workspace_path_key = ?1
             ORDER BY sort_order ASC",
        )
        .context("prepare execution coordination message query")?;
    let messages = statement
        .query_map(params![workspace_key], map_stored_message)
        .context("query execution coordination messages")?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(Some(MessageBusState { revision, messages }))
}

/// Reads the bounded projection page: the newest `MAX_MESSAGE_PAGE` messages,
/// oldest-first, and whether older messages were dropped.
///
/// The query walks the rows newest-first so the *selection* is the newest page
/// while the SQL `LIMIT` still applies to correctly ordered matching rows, then
/// fetches `MAX_MESSAGE_PAGE + 1` of them so `has_more` is known from the extra
/// row without a second read. The rows are reversed back to oldest-first before
/// returning, because that is the order every consumer and the UI expect.
/// `id DESC` is the deterministic tiebreaker for the cut, since `sort_order` is
/// unique only by construction.
fn load_message_page(
    connection: &Connection,
    workspace_key: &str,
) -> Result<Option<MessageBusPage>> {
    let revision = connection
        .query_row(
            "SELECT revision FROM execution_coordination_message_state
             WHERE workspace_path_key = ?1",
            params![workspace_key],
            |row| row.get::<_, i64>(0),
        )
        .optional()
        .context("query execution coordination message state")?;
    let Some(revision) = revision else {
        return Ok(None);
    };

    let mut statement = connection
        .prepare(
            "SELECT id, sent_at,
                    source_agent_id, source_kind, source_display_name, source_role,
                    target_agent_id, target_kind, target_display_name, target_role,
                    body
             FROM execution_coordination_message
             WHERE workspace_path_key = ?1
             ORDER BY sort_order DESC, id DESC
             LIMIT ?2",
        )
        .context("prepare execution coordination message page query")?;
    let mut messages = statement
        .query_map(params![workspace_key, MAX_MESSAGE_PAGE as i64 + 1], map_stored_message)
        .context("query execution coordination message page")?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let has_more = messages.len() > MAX_MESSAGE_PAGE;
    if has_more {
        messages.truncate(MAX_MESSAGE_PAGE);
    }
    messages.reverse();
    Ok(Some(MessageBusPage {
        revision,
        messages,
        has_more,
    }))
}

/// Maps one `execution_coordination_message` row. Shared by the unbounded read
/// and the bounded page so both project exactly the same message shape.
fn map_stored_message(row: &rusqlite::Row<'_>) -> rusqlite::Result<StoredMessage> {
    Ok(StoredMessage {
        id: row.get(0)?,
        sent_at: row.get(1)?,
        source: AgentIdentityDto {
            id: row.get(2)?,
            kind: row.get(3)?,
            display_name: row.get(4)?,
            role: row.get(5)?,
        },
        target: AgentIdentityDto {
            id: row.get(6)?,
            kind: row.get(7)?,
            display_name: row.get(8)?,
            role: row.get(9)?,
        },
        body: row.get(10)?,
    })
}

/// Persists one workspace's Message Bus state with a full delete-and-reinsert,
/// matching the stage_workflow/execution_policy aggregate pattern.
fn persist_message_state(
    transaction: &Transaction<'_>,
    workspace_key: &str,
    state: &MessageBusState,
) -> Result<()> {
    transaction
        .execute(
            "DELETE FROM execution_coordination_message WHERE workspace_path_key = ?1",
            params![workspace_key],
        )
        .context("clear execution coordination messages")?;
    transaction
        .execute(
            "DELETE FROM execution_coordination_message_state WHERE workspace_path_key = ?1",
            params![workspace_key],
        )
        .context("clear execution coordination message state")?;
    transaction
        .execute(
            "INSERT INTO execution_coordination_message_state (workspace_path_key, revision)
             VALUES (?1, ?2)",
            params![workspace_key, state.revision],
        )
        .context("insert execution coordination message state")?;
    for (sort_order, message) in state.messages.iter().enumerate() {
        transaction
            .execute(
                "INSERT INTO execution_coordination_message (
                    workspace_path_key, id, sent_at,
                    source_agent_id, source_kind, source_display_name, source_role,
                    target_agent_id, target_kind, target_display_name, target_role,
                    body, sort_order
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
                params![
                    workspace_key,
                    message.id,
                    message.sent_at,
                    message.source.id,
                    message.source.kind,
                    message.source.display_name,
                    message.source.role,
                    message.target.id,
                    message.target.kind,
                    message.target.display_name,
                    message.target.role,
                    message.body,
                    sort_order as i64,
                ],
            )
            .context("insert execution coordination message")?;
    }
    Ok(())
}

fn project_message_snapshot(
    workspace_path: &str,
    page: &MessageBusPage,
    catalog: &AgentIdentityCatalog,
) -> Result<MessageBusSnapshotDto> {
    if page.revision < 1 {
        return validation("snapshot");
    }
    // The page is a suffix of the validated full state, so the per-message
    // invariants and the oldest-first ordering are checked over the page itself.
    // `MAX_MESSAGES` is enforced where it matters, on the mutation read
    // (`validate_message_state`), which is the only path that writes history.
    validate_message_sequence(&page.messages)?;
    let participants = catalog
        .agents
        .iter()
        .filter(|agent| agent.enabled)
        .map(identity_from_agent)
        .collect::<Vec<_>>();
    if participants.len() > MAX_MESSAGE_PARTICIPANTS {
        return validation("participants");
    }
    Ok(MessageBusSnapshotDto {
        workspace_path: workspace_path.to_owned(),
        revision: page.revision,
        agent_catalog_revision: catalog.revision,
        capabilities: MessageBusCapabilitiesDto::default(),
        participants,
        messages: page
            .messages
            .iter()
            .map(|message| MessageBusMessageDto {
                id: message.id.clone(),
                sent_at: message.sent_at.clone(),
                outcome: "simulated",
                source: message.source.clone(),
                target: message.target.clone(),
                body: message.body.clone(),
            })
            .collect(),
        // True when older messages exist beyond the bounded page; the dropped
        // rows are always the oldest, because the page keeps the newest ones.
        has_more: page.has_more,
    })
}

// ---------- Todo state ----------


#[cfg(test)]
#[path = "store_tests.rs"] mod tests; 



