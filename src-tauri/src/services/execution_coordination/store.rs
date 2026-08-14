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
struct StoredMessage {
    id: String,
    sent_at: String,
    source: AgentIdentityDto,
    target: AgentIdentityDto,
    body: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct MessageBusState {
    revision: i64,
    messages: Vec<StoredMessage>,
}

/// One persisted Todo item with its storage sort order. Mirrors `TodoItem`.
#[derive(Debug, Clone, PartialEq, Eq)]
struct StoredTodoItem {
    id: String,
    title: String,
    description: String,
    status: TodoStatusDto,
    created_at: String,
    updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct TodoState {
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
        let state = ensure_message_state(&transaction, &workspace_key, &catalog)?;
        let projected = project_message_snapshot(workspace_path, &state, &catalog)?;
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
        project_message_snapshot(&input.workspace_path, &next, &catalog)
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

/// Loads one workspace's Message Bus state, seeding the fixture history on
/// first access. The fixture message identities resolve from the current Agent
/// catalog, mirroring the Mock store's seed-at-first-access behavior.
fn ensure_message_state(
    transaction: &Transaction<'_>,
    workspace_key: &str,
    catalog: &AgentIdentityCatalog,
) -> Result<MessageBusState> {
    if let Some(state) = load_message_state(transaction, workspace_key)? {
        return Ok(state);
    }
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
        .query_map(params![workspace_key], |row| {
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
        })
        .context("query execution coordination messages")?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(Some(MessageBusState { revision, messages }))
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
    state: &MessageBusState,
    catalog: &AgentIdentityCatalog,
) -> Result<MessageBusSnapshotDto> {
    validate_message_state(state)?;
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
        revision: state.revision,
        agent_catalog_revision: catalog.revision,
        capabilities: MessageBusCapabilitiesDto::default(),
        participants,
        messages: state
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
    })
}

// ---------- Todo state ----------

/// Loads one workspace's Todo state, seeding the fixture items on first access.
fn ensure_todo_state(transaction: &Transaction<'_>, workspace_key: &str) -> Result<TodoState> {
    if let Some(state) = load_todo_state(transaction, workspace_key)? {
        return Ok(state);
    }
    let items = FIXTURE_TODO_ITEMS
        .iter()
        .map(
            |(id, title, description, status, created_at, updated_at)| StoredTodoItem {
                id: (*id).to_owned(),
                title: (*title).to_owned(),
                description: (*description).to_owned(),
                status: parse_status(status).expect("fixture todo status must decode from storage"),
                created_at: (*created_at).to_owned(),
                updated_at: (*updated_at).to_owned(),
            },
        )
        .collect();
    let seeded = TodoState { revision: 1, items };
    validate_todo_state(&seeded)?;
    persist_todo_state(transaction, workspace_key, &seeded)?;
    Ok(seeded)
}

fn load_todo_state(connection: &Connection, workspace_key: &str) -> Result<Option<TodoState>> {
    let revision = connection
        .query_row(
            "SELECT revision FROM execution_coordination_todo_state
             WHERE workspace_path_key = ?1",
            params![workspace_key],
            |row| row.get::<_, i64>(0),
        )
        .optional()
        .context("query execution coordination todo state")?;
    let Some(revision) = revision else {
        return Ok(None);
    };

    let mut statement = connection
        .prepare(
            "SELECT id, title, description, status, created_at, updated_at
             FROM execution_coordination_todo_item
             WHERE workspace_path_key = ?1
             ORDER BY sort_order ASC",
        )
        .context("prepare execution coordination todo query")?;
    let rows = statement
        .query_map(params![workspace_key], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, String>(4)?,
                row.get::<_, String>(5)?,
            ))
        })
        .context("query execution coordination todo items")?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    drop(statement);
    let items = rows
        .into_iter()
        .map(|(id, title, description, status, created_at, updated_at)| {
            Ok(StoredTodoItem {
                id,
                title,
                description,
                status: parse_status(&status).context("decode todo status from storage")?,
                created_at,
                updated_at,
            })
        })
        .collect::<Result<Vec<_>>>()?;
    Ok(Some(TodoState { revision, items }))
}

/// Persists one workspace's Todo state with a full delete-and-reinsert.
fn persist_todo_state(
    transaction: &Transaction<'_>,
    workspace_key: &str,
    state: &TodoState,
) -> Result<()> {
    transaction
        .execute(
            "DELETE FROM execution_coordination_todo_item WHERE workspace_path_key = ?1",
            params![workspace_key],
        )
        .context("clear execution coordination todo items")?;
    transaction
        .execute(
            "DELETE FROM execution_coordination_todo_state WHERE workspace_path_key = ?1",
            params![workspace_key],
        )
        .context("clear execution coordination todo state")?;
    transaction
        .execute(
            "INSERT INTO execution_coordination_todo_state (workspace_path_key, revision)
             VALUES (?1, ?2)",
            params![workspace_key, state.revision],
        )
        .context("insert execution coordination todo state")?;
    for (sort_order, item) in state.items.iter().enumerate() {
        transaction
            .execute(
                "INSERT INTO execution_coordination_todo_item (
                    workspace_path_key, id, title, description, status,
                    created_at, updated_at, sort_order
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![
                    workspace_key,
                    item.id,
                    item.title,
                    item.description,
                    status_value(item.status),
                    item.created_at,
                    item.updated_at,
                    sort_order as i64,
                ],
            )
            .context("insert execution coordination todo item")?;
    }
    Ok(())
}

/// Applies one mutation to a cloned Todo state. Returns whether the mutation
/// changed the items; identical updates and same-status transitions are
/// no-ops, mirroring the Mock store.
fn apply_todo_mutation(
    state: &mut TodoState,
    input: &TodoMutationRequest,
    new_item_id: Option<&str>,
    timestamp: &str,
) -> Result<bool> {
    match input {
        TodoMutationRequest::CreateTodo {
            title, description, ..
        } => {
            let new_id = new_item_id.ok_or_else(|| {
                ServiceError::validation("todoId", "todo creation id is unavailable")
            })?;
            if state.items.iter().any(|item| item.id == new_id) {
                return validation("todoId");
            }
            state.items.push(StoredTodoItem {
                id: new_id.to_owned(),
                title: title.clone(),
                description: description.clone(),
                status: TodoStatusDto::Pending,
                created_at: timestamp.to_owned(),
                updated_at: timestamp.to_owned(),
            });
            Ok(true)
        }
        TodoMutationRequest::UpdateTodo {
            todo_id,
            title,
            description,
            ..
        } => {
            let item = require_todo(state, todo_id)?;
            let changed = item.title != *title || item.description != *description;
            if changed {
                item.title = title.clone();
                item.description = description.clone();
                item.updated_at = timestamp.to_owned();
            }
            Ok(changed)
        }
        TodoMutationRequest::SetStatus {
            todo_id, status, ..
        } => {
            let item = require_todo(state, todo_id)?;
            if !status_transition_allowed(item.status, *status) {
                return validation("status");
            }
            let changed = item.status != *status;
            if changed {
                item.status = *status;
                item.updated_at = timestamp.to_owned();
            }
            Ok(changed)
        }
        TodoMutationRequest::RemoveTodo { todo_id, .. } => {
            require_todo(state, todo_id)?;
            state.items.retain(|item| item.id != *todo_id);
            Ok(true)
        }
    }
}

fn require_todo<'a>(state: &'a mut TodoState, todo_id: &str) -> Result<&'a mut StoredTodoItem> {
    state
        .items
        .iter_mut()
        .find(|item| item.id == todo_id)
        .ok_or_else(|| ServiceError::not_found("todo_item", "todo item was not found"))
        .map_err(Into::into)
}

fn project_todo_snapshot(workspace_path: &str, state: &TodoState) -> Result<TodoSnapshotDto> {
    validate_todo_state(state)?;
    Ok(TodoSnapshotDto {
        workspace_path: workspace_path.to_owned(),
        revision: state.revision,
        capabilities: TodoCapabilitiesDto::default(),
        items: state
            .items
            .iter()
            .map(|item| TodoItemDto {
                id: item.id.clone(),
                title: item.title.clone(),
                description: item.description.clone(),
                status: item.status,
                created_at: item.created_at.clone(),
                updated_at: item.updated_at.clone(),
            })
            .collect(),
    })
}

// ---------- validation ----------

/// Validates the shared Message Bus state invariants: positive revision,
/// bounded message count, unique ids, canonical monotonic timestamps, valid
/// message shape, and distinct source/target identities. Mirrors
/// `messageBusStateValidationError` in `src/domain/messageBus.ts`.
fn validate_message_state(state: &MessageBusState) -> Result<()> {
    if state.revision < 1 || state.messages.len() > MAX_MESSAGES {
        return validation("snapshot");
    }
    let mut ids = HashSet::new();
    let mut previous_sent_at: Option<i64> = None;
    for message in &state.messages {
        validate_message_shape(message)?;
        if !ids.insert(message.id.as_str()) {
            return validation("snapshot");
        }
        let sent_at = canonical_timestamp_millis(&message.sent_at)
            .ok_or_else(|| validation_error("snapshot"))?;
        if let Some(previous) = previous_sent_at {
            if sent_at < previous {
                return validation("snapshot");
            }
        }
        previous_sent_at = Some(sent_at);
    }
    Ok(())
}

fn validate_message_shape(message: &StoredMessage) -> Result<()> {
    if message.id.trim().is_empty()
        || utf16_len(&message.id) > MAX_MESSAGE_ID_LENGTH
        || message.id != message.id.trim()
    {
        return validation("snapshot");
    }
    if !canonical_iso_timestamp(&message.sent_at) {
        return validation("snapshot");
    }
    validate_identity(&message.source)?;
    validate_identity(&message.target)?;
    if message.source.id == message.target.id {
        return validation("snapshot");
    }
    if !canonical_bounded_text(&message.body, MAX_MESSAGE_BODY_LENGTH) {
        return validation("snapshot");
    }
    Ok(())
}

fn validate_identity(identity: &AgentIdentityDto) -> Result<()> {
    validate_agent_id(&identity.id)?;
    if identity.kind != "orchestrator" && identity.kind != "subagent" {
        return validation("snapshot");
    }
    if !canonical_bounded_text(&identity.display_name, MAX_DISPLAY_NAME_LENGTH)
        || !canonical_bounded_text(&identity.role, MAX_ROLE_LENGTH)
    {
        return validation("snapshot");
    }
    Ok(())
}

/// Validates the shared Todo state invariants: positive revision, bounded item
/// count, unique ids, canonical monotonic creation order, and valid item
/// shape. Mirrors `todoStateValidationError` in `src/domain/todo.ts`.
fn validate_todo_state(state: &TodoState) -> Result<()> {
    if state.revision < 1 || state.items.len() > MAX_TODO_ITEMS {
        return validation("snapshot");
    }
    let mut ids = HashSet::new();
    let mut previous_created_at: Option<i64> = None;
    for item in &state.items {
        validate_todo_item(item)?;
        if !ids.insert(item.id.as_str()) {
            return validation("snapshot");
        }
        let created_at = canonical_timestamp_millis(&item.created_at)
            .ok_or_else(|| validation_error("snapshot"))?;
        if let Some(previous) = previous_created_at {
            if created_at < previous {
                return validation("snapshot");
            }
        }
        previous_created_at = Some(created_at);
    }
    Ok(())
}

fn validate_todo_item(item: &StoredTodoItem) -> Result<()> {
    validate_todo_id(&item.id)?;
    if !canonical_bounded_text(&item.title, MAX_TODO_TITLE_LENGTH) {
        return validation("snapshot");
    }
    if item.description.trim() != item.description
        || utf16_len(&item.description) > MAX_TODO_DESCRIPTION_LENGTH
    {
        return validation("snapshot");
    }
    let created_at =
        canonical_timestamp_millis(&item.created_at).ok_or_else(|| validation_error("snapshot"))?;
    let updated_at =
        canonical_timestamp_millis(&item.updated_at).ok_or_else(|| validation_error("snapshot"))?;
    if updated_at < created_at {
        return validation("snapshot");
    }
    Ok(())
}

fn validate_workspace_path(value: &str) -> Result<()> {
    if !canonical_bounded_text(value, MAX_WORKSPACE_PATH_LENGTH) {
        return validation("workspacePath");
    }
    Ok(())
}

fn validate_send_request(input: &SendMessageRequest) -> Result<()> {
    validate_workspace_path(&input.workspace_path)?;
    if input.expected_revision < 1 {
        return validation("expectedRevision");
    }
    if input.expected_agent_catalog_revision < 1 {
        return validation("expectedAgentCatalogRevision");
    }
    validate_agent_id(&input.source_agent_id)?;
    validate_agent_id(&input.target_agent_id)?;
    if input.source_agent_id == input.target_agent_id {
        return validation("participant");
    }
    if !canonical_bounded_text(&input.body, MAX_MESSAGE_BODY_LENGTH) {
        return validation("body");
    }
    Ok(())
}

fn validate_message_metadata(message_id: &str, sent_at: &str) -> Result<()> {
    if message_id.trim().is_empty()
        || message_id != message_id.trim()
        || utf16_len(message_id) > MAX_MESSAGE_ID_LENGTH
    {
        return validation("messageId");
    }
    if !canonical_iso_timestamp(sent_at) {
        return validation("sentAt");
    }
    Ok(())
}

fn validate_todo_mutation(input: &TodoMutationRequest) -> Result<()> {
    validate_workspace_path(input.workspace_path())?;
    if input.expected_revision() < 1 {
        return validation("expectedRevision");
    }
    match input {
        TodoMutationRequest::CreateTodo {
            title, description, ..
        }
        | TodoMutationRequest::UpdateTodo {
            title, description, ..
        } => {
            validate_authored_todo(title, description)?;
        }
        TodoMutationRequest::SetStatus { todo_id, .. } => {
            validate_todo_id(todo_id)?;
        }
        TodoMutationRequest::RemoveTodo { todo_id, .. } => {
            validate_todo_id(todo_id)?;
        }
    }
    Ok(())
}

fn validate_authored_todo(title: &str, description: &str) -> Result<()> {
    if !canonical_bounded_text(title, MAX_TODO_TITLE_LENGTH) {
        return validation("title");
    }
    if description.trim() != description || utf16_len(description) > MAX_TODO_DESCRIPTION_LENGTH {
        return validation("description");
    }
    Ok(())
}

fn validate_todo_timestamp(timestamp: &str) -> Result<()> {
    if !canonical_iso_timestamp(timestamp) {
        return validation("timestamp");
    }
    Ok(())
}

fn validate_todo_id(value: &str) -> Result<()> {
    if value.trim().is_empty()
        || value != value.trim()
        || utf16_len(value) > MAX_TODO_ID_LENGTH
        || !id_pattern(value)
    {
        return validation("todoId");
    }
    Ok(())
}

fn validate_agent_id(value: &str) -> Result<()> {
    if value.trim().is_empty()
        || value != value.trim()
        || utf16_len(value) > MAX_AGENT_ID_LENGTH
        || !id_pattern(value)
    {
        return validation("agentId");
    }
    Ok(())
}

/// Mirrors the `^[a-z0-9][a-z0-9._-]*$` pattern used by both domain modules.
fn id_pattern(value: &str) -> bool {
    let mut characters = value.chars();
    let Some(first) = characters.next() else {
        return false;
    };
    if !(first.is_ascii_lowercase() || first.is_ascii_digit()) {
        return false;
    }
    characters.all(|character| {
        character.is_ascii_lowercase()
            || character.is_ascii_digit()
            || matches!(character, '.' | '_' | '-')
    })
}

/// Mirrors `canonicalText` with a UTF-16 length bound: non-empty, trimmed, and
/// within the JavaScript code-unit limit.
fn canonical_bounded_text(value: &str, max_utf16_len: usize) -> bool {
    !value.is_empty() && value.trim() == value && utf16_len(value) <= max_utf16_len
}

/// Mirrors `canonicalIsoTimestamp`: the value must round-trip through
/// JavaScript's `Date#toISOString`, i.e. a UTC RFC3339 string with millisecond
/// precision and a `Z` suffix.
fn canonical_iso_timestamp(value: &str) -> bool {
    canonical_timestamp_millis(value).is_some()
}

fn canonical_timestamp_millis(value: &str) -> Option<i64> {
    let parsed = DateTime::parse_from_rfc3339(value).ok()?;
    let canonical = parsed
        .with_timezone(&Utc)
        .to_rfc3339_opts(SecondsFormat::Millis, true);
    (canonical == value).then(|| parsed.timestamp_millis())
}

fn parse_status(value: &str) -> Option<TodoStatusDto> {
    match value {
        "pending" => Some(TodoStatusDto::Pending),
        "in-progress" => Some(TodoStatusDto::InProgress),
        "completed" => Some(TodoStatusDto::Completed),
        "cancelled" => Some(TodoStatusDto::Cancelled),
        _ => None,
    }
}

fn status_value(status: TodoStatusDto) -> &'static str {
    match status {
        TodoStatusDto::Pending => "pending",
        TodoStatusDto::InProgress => "in-progress",
        TodoStatusDto::Completed => "completed",
        TodoStatusDto::Cancelled => "cancelled",
    }
}

fn utf16_len(value: &str) -> usize {
    value.encode_utf16().count()
}

fn participant_validation_error() -> ServiceError {
    ServiceError::validation(
        "participant",
        "message participants must be enabled current agents",
    )
}

fn validation<T>(field: &'static str) -> Result<T> {
    Err(validation_error(field))
}

fn validation_error(field: &'static str) -> anyhow::Error {
    ServiceError::validation(field, "execution coordination input is invalid").into()
}

impl TodoMutationRequest {
    fn workspace_path(&self) -> &str {
        match self {
            Self::CreateTodo { workspace_path, .. }
            | Self::UpdateTodo { workspace_path, .. }
            | Self::SetStatus { workspace_path, .. }
            | Self::RemoveTodo { workspace_path, .. } => workspace_path,
        }
    }

    fn expected_revision(&self) -> i64 {
        match self {
            Self::CreateTodo {
                expected_revision, ..
            }
            | Self::UpdateTodo {
                expected_revision, ..
            }
            | Self::SetStatus {
                expected_revision, ..
            }
            | Self::RemoveTodo {
                expected_revision, ..
            } => *expected_revision,
        }
    }
}

#[cfg(test)]
mod tests {
    use anyhow::{Context as _, Error, Result};
    use serde_json::json;
    use tempfile::TempDir;

    use super::{load_messages, load_todos, mutate_todo, send_message, ExecutionCoordinationStore};
    use crate::{
        db::AppDatabase,
        services::{
            error::ServiceError,
            execution_coordination::{
                LoadMessageBusRequest, LoadTodosRequest, MessageBusSnapshotDto, SendMessageRequest,
                TodoMutationRequest, TodoSnapshotDto, TodoStatusDto,
            },
        },
    };

    struct Fixture {
        _root: TempDir,
        db: AppDatabase,
        _store: ExecutionCoordinationStore,
        workspace_path: String,
        second_workspace_path: String,
    }

    impl Fixture {
        fn new() -> Result<Self> {
            let root = tempfile::tempdir()?;
            let db = AppDatabase::open_at(root.path().join("data"))?;
            let workspace_path = root.path().join("workspace");
            std::fs::create_dir_all(&workspace_path)?;
            let second_workspace_path = root.path().join("workspace-2");
            std::fs::create_dir_all(&second_workspace_path)?;
            Ok(Self {
                _root: root,
                db,
                _store: ExecutionCoordinationStore::new(),
                workspace_path: workspace_path.to_string_lossy().to_string(),
                second_workspace_path: second_workspace_path.to_string_lossy().to_string(),
            })
        }

        fn load_messages(&self) -> Result<MessageBusSnapshotDto> {
            load_messages(&self.db, &self.workspace_path)
        }

        fn send(&self, expected_revision: i64, body: &str) -> Result<MessageBusSnapshotDto> {
            send_message(
                &self.db,
                SendMessageRequest {
                    workspace_path: self.workspace_path.clone(),
                    expected_revision,
                    expected_agent_catalog_revision: 1,
                    source_agent_id: "orchestrator-main".to_owned(),
                    target_agent_id: "research-specialist".to_owned(),
                    body: body.to_owned(),
                },
                format!("message-{}", uuid::Uuid::new_v4()),
                "2026-07-18T00:00:00.000Z".to_owned(),
            )
        }

        fn load_todos(&self) -> Result<TodoSnapshotDto> {
            load_todos(&self.db, &self.workspace_path)
        }

        fn mutate(&self, input: TodoMutationRequest) -> Result<TodoSnapshotDto> {
            mutate_todo(
                &self.db,
                input,
                Some(format!("todo-{}", uuid::Uuid::new_v4())),
                "2026-07-18T00:00:05.000Z".to_owned(),
            )
        }
    }

    fn create_todo(
        workspace_path: &str,
        expected_revision: i64,
        title: &str,
        description: &str,
    ) -> TodoMutationRequest {
        TodoMutationRequest::CreateTodo {
            workspace_path: workspace_path.to_owned(),
            expected_revision,
            title: title.to_owned(),
            description: description.to_owned(),
        }
    }

    fn set_status(
        workspace_path: &str,
        expected_revision: i64,
        todo_id: &str,
        status: TodoStatusDto,
    ) -> TodoMutationRequest {
        TodoMutationRequest::SetStatus {
            workspace_path: workspace_path.to_owned(),
            expected_revision,
            todo_id: todo_id.to_owned(),
            status,
        }
    }

    fn assert_validation(error: &Error, expected_field: &str) {
        assert!(
            matches!(
                error.downcast_ref::<ServiceError>(),
                Some(ServiceError::Validation { field, .. }) if *field == expected_field
            ),
            "expected validation error on {expected_field}, got {error:?}"
        );
    }

    fn assert_not_found(error: &Error, expected_resource: &str) {
        assert!(
            matches!(
                error.downcast_ref::<ServiceError>(),
                Some(ServiceError::NotFound { resource, .. }) if *resource == expected_resource
            ),
            "expected not-found on {expected_resource}, got {error:?}"
        );
    }

    #[test]
    fn load_messages_seeds_fixture_history_on_first_access() -> Result<()> {
        let fixture = Fixture::new()?;
        let snapshot = fixture.load_messages()?;
        assert_eq!(snapshot.revision, 1);
        assert_eq!(snapshot.agent_catalog_revision, 1);
        assert_eq!(snapshot.workspace_path, fixture.workspace_path);
        assert_eq!(snapshot.capabilities.delivery, "simulated");
        assert_eq!(snapshot.capabilities.execution, "unavailable");
        assert_eq!(snapshot.capabilities.persistence, "config");
        assert_eq!(snapshot.capabilities.scope, "workspace");
        assert_eq!(snapshot.messages.len(), 2);
        assert_eq!(snapshot.messages[0].id, "message-fixture-1");
        assert_eq!(snapshot.messages[0].outcome, "simulated");
        assert_eq!(snapshot.messages[0].source.id, "orchestrator-main");
        assert_eq!(snapshot.messages[1].target.id, "orchestrator-main");
        assert!(snapshot
            .participants
            .iter()
            .any(|participant| participant.id == "orchestrator-main"));
        assert!(snapshot
            .participants
            .iter()
            .any(|participant| participant.id == "research-specialist"));
        Ok(())
    }

    #[test]
    fn send_message_appends_and_bumps_revision() -> Result<()> {
        let fixture = Fixture::new()?;
        let initial = fixture.load_messages()?;
        let sent = fixture.send(initial.revision, "Inspect the policy boundary.")?;
        assert_eq!(sent.revision, 2);
        assert_eq!(sent.messages.len(), 3);
        let last = sent.messages.last().expect("appended message");
        assert_eq!(last.body, "Inspect the policy boundary.");
        assert_eq!(last.outcome, "simulated");
        assert_eq!(last.sent_at, "2026-07-18T00:00:00.000Z");
        assert_eq!(last.source.id, "orchestrator-main");
        assert_eq!(last.target.id, "research-specialist");
        assert_eq!(last.target.display_name, "Research Specialist");

        let reloaded = fixture.load_messages()?;
        assert_eq!(reloaded.revision, 2);
        assert_eq!(reloaded.messages.len(), 3);
        Ok(())
    }

    #[test]
    fn send_message_rejects_stale_revisions_without_writes() -> Result<()> {
        let fixture = Fixture::new()?;
        let initial = fixture.load_messages()?;
        let stale_message = fixture
            .send(initial.revision + 10, "Body")
            .expect_err("stale message revision must fail");
        assert_validation(&stale_message, "expectedRevision");

        let stale_catalog = send_message(
            &fixture.db,
            SendMessageRequest {
                workspace_path: fixture.workspace_path.clone(),
                expected_revision: initial.revision,
                expected_agent_catalog_revision: 99,
                source_agent_id: "orchestrator-main".to_owned(),
                target_agent_id: "research-specialist".to_owned(),
                body: "Body".to_owned(),
            },
            "message-stale".to_owned(),
            "2026-07-18T00:00:00.000Z".to_owned(),
        )
        .expect_err("stale agent catalog revision must fail");
        assert_validation(&stale_catalog, "expectedAgentCatalogRevision");

        let after = fixture.load_messages()?;
        assert_eq!(after.revision, 1);
        assert_eq!(after.messages.len(), 2);
        Ok(())
    }

    #[test]
    fn send_message_rejects_missing_or_disabled_participants() -> Result<()> {
        let fixture = Fixture::new()?;
        let initial = fixture.load_messages()?;
        let missing = send_message(
            &fixture.db,
            SendMessageRequest {
                workspace_path: fixture.workspace_path.clone(),
                expected_revision: initial.revision,
                expected_agent_catalog_revision: 1,
                source_agent_id: "orchestrator-main".to_owned(),
                target_agent_id: "ghost-agent".to_owned(),
                body: "Body".to_owned(),
            },
            "message-missing".to_owned(),
            "2026-07-18T00:00:00.000Z".to_owned(),
        )
        .expect_err("missing participant must fail");
        assert_validation(&missing, "participant");

        let same = send_message(
            &fixture.db,
            SendMessageRequest {
                workspace_path: fixture.workspace_path.clone(),
                expected_revision: initial.revision,
                expected_agent_catalog_revision: 1,
                source_agent_id: "orchestrator-main".to_owned(),
                target_agent_id: "orchestrator-main".to_owned(),
                body: "Body".to_owned(),
            },
            "message-same".to_owned(),
            "2026-07-18T00:00:00.000Z".to_owned(),
        )
        .expect_err("same source and target must fail");
        assert_validation(&same, "participant");

        // Disable the research specialist, then sending to it must fail.
        fixture.db.with_config_mut(|connection| {
            connection
                .execute(
                    "UPDATE agent_settings_template SET enabled = 0 WHERE id = 'research-specialist'",
                    [],
                )
                .context("disable research specialist")
        })?;
        let disabled = fixture
            .send(initial.revision, "This must not send.")
            .expect_err("disabled participant must fail");
        assert_validation(&disabled, "participant");

        let after = fixture.load_messages()?;
        assert_eq!(after.revision, 1);
        assert_eq!(after.messages.len(), 2);
        Ok(())
    }

    #[test]
    fn message_history_stays_frozen_across_agent_catalog_changes() -> Result<()> {
        let fixture = Fixture::new()?;
        let initial = fixture.load_messages()?;
        let sent = fixture.send(initial.revision, "Record one simulated handoff.")?;
        assert_eq!(sent.revision, 2);

        fixture.db.with_config_mut(|connection| {
            connection
                .execute(
                    "UPDATE agent_settings_template
                     SET display_name = 'Research Lead', role = 'Collects source-backed technical evidence'
                     WHERE id = 'research-specialist'",
                    [],
                )
                .context("rename research specialist")
        })?;

        let renamed = fixture.load_messages()?;
        assert_eq!(renamed.revision, 2);
        // The raw SQL rename does not bump the agent settings revision; the
        // projection still picks up the new identity from the live catalog.
        assert_eq!(renamed.agent_catalog_revision, 1);
        assert_eq!(
            renamed
                .participants
                .iter()
                .find(|participant| participant.id == "research-specialist")
                .expect("research participant")
                .display_name,
            "Research Lead"
        );
        assert_eq!(
            renamed
                .messages
                .last()
                .expect("sent message")
                .target
                .display_name,
            "Research Specialist",
            "message identities are frozen at send time"
        );
        Ok(())
    }

    #[test]
    fn participants_exclude_disabled_agents_without_rewriting_history() -> Result<()> {
        let fixture = Fixture::new()?;
        let initial = fixture.load_messages()?;
        fixture.db.with_config_mut(|connection| {
            connection
                .execute(
                    "UPDATE agent_settings_template SET enabled = 0
                     WHERE id IN ('research-specialist', 'implementation-specialist', 'release-notes-specialist')",
                    [],
                )
                .context("disable subagents")
        })?;
        let snapshot = load_messages(&fixture.db, &fixture.second_workspace_path)?;
        assert_eq!(snapshot.revision, 1);
        assert_eq!(snapshot.messages.len(), 2);
        assert_eq!(
            snapshot
                .participants
                .iter()
                .map(|participant| participant.id.as_str())
                .collect::<Vec<_>>(),
            vec!["orchestrator-main"]
        );
        assert_eq!(initial.messages.len(), 2);
        Ok(())
    }

    #[test]
    fn message_bus_is_isolated_per_workspace() -> Result<()> {
        let fixture = Fixture::new()?;
        let first = fixture.load_messages()?;
        let second = load_messages(&fixture.db, &fixture.second_workspace_path)?;
        assert_eq!(second.revision, 1);

        send_message(
            &fixture.db,
            SendMessageRequest {
                workspace_path: fixture.second_workspace_path.clone(),
                expected_revision: 1,
                expected_agent_catalog_revision: 1,
                source_agent_id: "orchestrator-main".to_owned(),
                target_agent_id: "research-specialist".to_owned(),
                body: "Only in workspace two.".to_owned(),
            },
            "message-second".to_owned(),
            "2026-07-18T00:00:00.000Z".to_owned(),
        )?;

        let first_after = fixture.load_messages()?;
        assert_eq!(first_after.revision, first.revision);
        assert_eq!(first_after.messages.len(), 2);
        let second_after = load_messages(&fixture.db, &fixture.second_workspace_path)?;
        assert_eq!(second_after.revision, 2);
        assert_eq!(second_after.messages.len(), 3);
        Ok(())
    }

    #[test]
    fn message_bus_state_survives_db_reopen() -> Result<()> {
        let root = tempfile::tempdir()?;
        let data_dir = root.path().join("data");
        let workspace_dir = root.path().join("workspace");
        std::fs::create_dir_all(&workspace_dir)?;
        let workspace_path = workspace_dir.to_string_lossy().to_string();
        {
            let db = AppDatabase::open_at(data_dir.clone())?;
            let initial = load_messages(&db, &workspace_path)?;
            send_message(
                &db,
                SendMessageRequest {
                    workspace_path: workspace_path.clone(),
                    expected_revision: initial.revision,
                    expected_agent_catalog_revision: 1,
                    source_agent_id: "orchestrator-main".to_owned(),
                    target_agent_id: "research-specialist".to_owned(),
                    body: "Persisted handoff.".to_owned(),
                },
                "message-persisted".to_owned(),
                "2026-07-18T00:00:00.000Z".to_owned(),
            )?;
        }
        let reopened = AppDatabase::open_at(data_dir)?;
        let snapshot = load_messages(&reopened, &workspace_path)?;
        assert_eq!(snapshot.revision, 2);
        assert_eq!(snapshot.messages.len(), 3);
        assert_eq!(
            snapshot.messages.last().expect("persisted message").body,
            "Persisted handoff."
        );
        Ok(())
    }

    #[test]
    fn send_request_validation_rejects_bad_input() -> Result<()> {
        let fixture = Fixture::new()?;
        let empty_body = send_message(
            &fixture.db,
            SendMessageRequest {
                workspace_path: fixture.workspace_path.clone(),
                expected_revision: 1,
                expected_agent_catalog_revision: 1,
                source_agent_id: "orchestrator-main".to_owned(),
                target_agent_id: "research-specialist".to_owned(),
                body: "  ".to_owned(),
            },
            "message-empty".to_owned(),
            "2026-07-18T00:00:00.000Z".to_owned(),
        )
        .expect_err("untriimmed body must fail");
        assert_validation(&empty_body, "body");

        let bad_id = send_message(
            &fixture.db,
            SendMessageRequest {
                workspace_path: fixture.workspace_path.clone(),
                expected_revision: 1,
                expected_agent_catalog_revision: 1,
                source_agent_id: "UPPER-CASE".to_owned(),
                target_agent_id: "research-specialist".to_owned(),
                body: "Body".to_owned(),
            },
            "message-bad-id".to_owned(),
            "2026-07-18T00:00:00.000Z".to_owned(),
        )
        .expect_err("invalid agent id must fail");
        assert_validation(&bad_id, "agentId");

        let relative = send_message(
            &fixture.db,
            SendMessageRequest {
                workspace_path: "relative/workspace".to_owned(),
                expected_revision: 1,
                expected_agent_catalog_revision: 1,
                source_agent_id: "orchestrator-main".to_owned(),
                target_agent_id: "research-specialist".to_owned(),
                body: "Body".to_owned(),
            },
            "message-relative".to_owned(),
            "2026-07-18T00:00:00.000Z".to_owned(),
        )
        .expect_err("relative workspace must fail");
        assert_validation(&relative, "path");

        let after = fixture.load_messages()?;
        assert_eq!(after.revision, 1);
        assert_eq!(after.messages.len(), 2);
        Ok(())
    }

    #[test]
    fn load_todos_seeds_fixture_items_on_first_access() -> Result<()> {
        let fixture = Fixture::new()?;
        let snapshot = fixture.load_todos()?;
        assert_eq!(snapshot.revision, 1);
        assert_eq!(snapshot.workspace_path, fixture.workspace_path);
        assert_eq!(snapshot.capabilities.mutations, "simulated");
        assert_eq!(snapshot.capabilities.execution, "unavailable");
        assert_eq!(snapshot.capabilities.persistence, "config");
        assert_eq!(snapshot.capabilities.scope, "workspace");
        assert_eq!(snapshot.items.len(), 2);
        assert_eq!(snapshot.items[0].id, "todo-fixture-1");
        assert_eq!(snapshot.items[0].status, TodoStatusDto::Pending);
        assert_eq!(snapshot.items[1].status, TodoStatusDto::InProgress);
        Ok(())
    }

    #[test]
    fn mutate_todo_runs_full_crud_with_revision_bumps() -> Result<()> {
        let fixture = Fixture::new()?;
        let mut snapshot = fixture.load_todos()?;

        snapshot = fixture.mutate(set_status(
            &fixture.workspace_path,
            snapshot.revision,
            "todo-fixture-1",
            TodoStatusDto::InProgress,
        ))?;
        assert_eq!(snapshot.revision, 2);
        assert_eq!(
            snapshot
                .items
                .iter()
                .find(|item| item.id == "todo-fixture-1")
                .expect("fixture todo")
                .status,
            TodoStatusDto::InProgress
        );

        snapshot = fixture.mutate(set_status(
            &fixture.workspace_path,
            snapshot.revision,
            "todo-fixture-1",
            TodoStatusDto::Completed,
        ))?;
        assert_eq!(snapshot.revision, 3);

        snapshot = fixture.mutate(TodoMutationRequest::UpdateTodo {
            workspace_path: fixture.workspace_path.clone(),
            expected_revision: snapshot.revision,
            todo_id: "todo-fixture-2".to_owned(),
            title: "Updated Todo".to_owned(),
            description: "New description".to_owned(),
        })?;
        assert_eq!(snapshot.revision, 4);
        let updated = snapshot
            .items
            .iter()
            .find(|item| item.id == "todo-fixture-2")
            .expect("fixture todo two");
        assert_eq!(updated.title, "Updated Todo");
        assert_eq!(
            updated.status,
            TodoStatusDto::InProgress,
            "update keeps status"
        );

        snapshot = fixture.mutate(create_todo(
            &fixture.workspace_path,
            snapshot.revision,
            "Verify isolation",
            "",
        ))?;
        assert_eq!(snapshot.revision, 5);
        let created = snapshot.items.last().expect("created todo");
        assert_eq!(created.status, TodoStatusDto::Pending);
        assert_eq!(created.created_at, "2026-07-18T00:00:05.000Z");
        assert_eq!(created.updated_at, "2026-07-18T00:00:05.000Z");

        snapshot = fixture.mutate(TodoMutationRequest::RemoveTodo {
            workspace_path: fixture.workspace_path.clone(),
            expected_revision: snapshot.revision,
            todo_id: "todo-fixture-1".to_owned(),
        })?;
        assert_eq!(snapshot.revision, 6);
        assert!(!snapshot
            .items
            .iter()
            .any(|item| item.id == "todo-fixture-1"));
        Ok(())
    }

    #[test]
    fn mutate_todo_no_op_does_not_bump_revision() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.load_todos()?;
        let same_status = fixture.mutate(set_status(
            &fixture.workspace_path,
            1,
            "todo-fixture-1",
            TodoStatusDto::Pending,
        ))?;
        assert_eq!(same_status.revision, 1);

        let same_content = fixture.mutate(TodoMutationRequest::UpdateTodo {
            workspace_path: fixture.workspace_path.clone(),
            expected_revision: 1,
            todo_id: "todo-fixture-2".to_owned(),
            title: "Inspect simulated coordination state".to_owned(),
            description: "Verify Message Bus history and Todo state remain in session memory."
                .to_owned(),
        })?;
        assert_eq!(same_content.revision, 1);
        Ok(())
    }

    #[test]
    fn mutate_todo_rejects_invalid_transitions_and_stale_revision() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.load_todos()?;
        // pending -> in-progress -> completed is legal.
        let in_progress = fixture.mutate(set_status(
            &fixture.workspace_path,
            1,
            "todo-fixture-1",
            TodoStatusDto::InProgress,
        ))?;
        assert_eq!(in_progress.revision, 2);
        let completed = fixture.mutate(set_status(
            &fixture.workspace_path,
            in_progress.revision,
            "todo-fixture-1",
            TodoStatusDto::Completed,
        ))?;
        assert_eq!(completed.revision, 3);

        // completed -> cancelled is not a legal transition.
        let cancelled_from_completed = fixture.mutate(set_status(
            &fixture.workspace_path,
            completed.revision,
            "todo-fixture-1",
            TodoStatusDto::Cancelled,
        ));
        assert_validation(
            &cancelled_from_completed.expect_err("invalid transition must fail"),
            "status",
        );

        // A stale revision is rejected without touching the state.
        let stale = fixture.mutate(set_status(
            &fixture.workspace_path,
            99,
            "todo-fixture-1",
            TodoStatusDto::Pending,
        ));
        assert_validation(
            &stale.expect_err("stale revision must fail"),
            "expectedRevision",
        );

        let after = fixture.load_todos()?;
        assert_eq!(
            after.revision, 3,
            "failed mutations must not bump the revision"
        );
        Ok(())
    }

    #[test]
    fn mutate_todo_missing_item_is_not_found() -> Result<()> {
        let fixture = Fixture::new()?;
        fixture.load_todos()?;
        let missing = fixture.mutate(TodoMutationRequest::RemoveTodo {
            workspace_path: fixture.workspace_path.clone(),
            expected_revision: 1,
            todo_id: "todo-ghost".to_owned(),
        });
        assert_not_found(&missing.expect_err("missing todo must fail"), "todo_item");
        Ok(())
    }

    #[test]
    fn todo_state_is_isolated_per_workspace() -> Result<()> {
        let fixture = Fixture::new()?;
        let first = fixture.load_todos()?;
        let second = load_todos(&fixture.db, &fixture.second_workspace_path)?;
        assert_eq!(second.revision, 1);

        mutate_todo(
            &fixture.db,
            create_todo(&fixture.second_workspace_path, 1, "Second workspace", ""),
            Some("todo-second".to_owned()),
            "2026-07-18T00:00:05.000Z".to_owned(),
        )?;
        let first_after = fixture.load_todos()?;
        assert_eq!(first_after.revision, first.revision);
        assert_eq!(first_after.items.len(), 2);
        Ok(())
    }

    #[test]
    fn todo_state_survives_db_reopen() -> Result<()> {
        let root = tempfile::tempdir()?;
        let data_dir = root.path().join("data");
        let workspace_dir = root.path().join("workspace");
        std::fs::create_dir_all(&workspace_dir)?;
        let workspace_path = workspace_dir.to_string_lossy().to_string();
        {
            let db = AppDatabase::open_at(data_dir.clone())?;
            mutate_todo(
                &db,
                create_todo(&workspace_path, 1, "Persisted todo", "Still here"),
                Some("todo-persisted".to_owned()),
                "2026-07-18T00:00:05.000Z".to_owned(),
            )?;
        }
        let reopened = AppDatabase::open_at(data_dir)?;
        let snapshot = load_todos(&reopened, &workspace_path)?;
        assert_eq!(snapshot.revision, 2);
        assert_eq!(snapshot.items.len(), 3);
        assert_eq!(
            snapshot.items.last().expect("persisted todo").id,
            "todo-persisted"
        );
        Ok(())
    }

    #[test]
    fn todo_mutation_validation_rejects_bad_input() -> Result<()> {
        let fixture = Fixture::new()?;
        let blank_title = mutate_todo(
            &fixture.db,
            create_todo(&fixture.workspace_path, 1, "  ", ""),
            Some("todo-blank".to_owned()),
            "2026-07-18T00:00:05.000Z".to_owned(),
        );
        assert_validation(&blank_title.expect_err("blank title must fail"), "title");

        let untrimmed_description = mutate_todo(
            &fixture.db,
            create_todo(&fixture.workspace_path, 1, "Title", "  not trimmed  "),
            Some("todo-untrimmed".to_owned()),
            "2026-07-18T00:00:05.000Z".to_owned(),
        );
        assert_validation(
            &untrimmed_description.expect_err("untrimmed description must fail"),
            "description",
        );

        let bad_id = mutate_todo(
            &fixture.db,
            create_todo(&fixture.workspace_path, 1, "Title", ""),
            Some("UPPER-ID".to_owned()),
            "2026-07-18T00:00:05.000Z".to_owned(),
        );
        assert_validation(&bad_id.expect_err("invalid new id must fail"), "todoId");

        let zero_revision = mutate_todo(
            &fixture.db,
            create_todo(&fixture.workspace_path, 0, "Title", ""),
            Some("todo-zero".to_owned()),
            "2026-07-18T00:00:05.000Z".to_owned(),
        );
        assert_validation(
            &zero_revision.expect_err("zero revision must fail"),
            "expectedRevision",
        );
        Ok(())
    }

    #[test]
    fn snapshot_uses_camel_case_wire_shape() -> Result<()> {
        let fixture = Fixture::new()?;
        let messages = fixture.load_messages()?;
        let message_wire = serde_json::to_value(&messages)?;
        assert_eq!(message_wire["revision"], 1);
        assert_eq!(message_wire["agentCatalogRevision"], 1);
        assert_eq!(message_wire["capabilities"]["persistence"], "config");
        assert_eq!(
            message_wire["participants"][0]["displayName"],
            "Nona Orchestrator"
        );
        assert_eq!(
            message_wire["messages"][0]["sentAt"],
            "2026-07-17T23:58:00.000Z"
        );
        assert_eq!(
            message_wire["messages"][0]["source"]["displayName"],
            "Nona Orchestrator"
        );
        assert_eq!(message_wire["messages"][0]["outcome"], "simulated");
        assert!(message_wire.get("agent_catalog_revision").is_none());
        assert!(message_wire.get("sent_at").is_none());

        let todos = fixture.load_todos()?;
        let todo_wire = serde_json::to_value(&todos)?;
        assert_eq!(todo_wire["revision"], 1);
        assert_eq!(todo_wire["capabilities"]["mutations"], "simulated");
        assert_eq!(
            todo_wire["items"][0]["createdAt"],
            "2026-07-17T23:56:00.000Z"
        );
        assert_eq!(todo_wire["items"][1]["status"], "in-progress");
        assert!(todo_wire.get("created_at").is_none());
        Ok(())
    }

    #[test]
    fn requests_decode_camel_case() -> Result<()> {
        let send: SendMessageRequest = serde_json::from_value(json!({
            "workspacePath": "E:/repo",
            "expectedRevision": 3,
            "expectedAgentCatalogRevision": 2,
            "sourceAgentId": "orchestrator-main",
            "targetAgentId": "research-specialist",
            "body": "Hello"
        }))?;
        assert_eq!(send.workspace_path, "E:/repo");
        assert_eq!(send.expected_revision, 3);
        assert_eq!(send.expected_agent_catalog_revision, 2);
        assert_eq!(send.target_agent_id, "research-specialist");

        let create: TodoMutationRequest = serde_json::from_value(json!({
            "action": "create-todo",
            "workspacePath": "E:/repo",
            "expectedRevision": 1,
            "title": "Title",
            "description": ""
        }))?;
        assert!(matches!(
            create,
            TodoMutationRequest::CreateTodo {
                expected_revision: 1,
                ..
            }
        ));

        let set: TodoMutationRequest = serde_json::from_value(json!({
            "action": "set-status",
            "workspacePath": "E:/repo",
            "expectedRevision": 2,
            "todoId": "todo-fixture-1",
            "status": "in-progress"
        }))?;
        assert!(matches!(
            set,
            TodoMutationRequest::SetStatus {
                todo_id,
                status: TodoStatusDto::InProgress,
                ..
            } if todo_id == "todo-fixture-1"
        ));

        let remove: TodoMutationRequest = serde_json::from_value(json!({
            "action": "remove-todo",
            "workspacePath": "E:/repo",
            "expectedRevision": 3,
            "todoId": "todo-fixture-1"
        }))?;
        assert!(matches!(remove, TodoMutationRequest::RemoveTodo { .. }));

        let update: TodoMutationRequest = serde_json::from_value(json!({
            "action": "update-todo",
            "workspacePath": "E:/repo",
            "expectedRevision": 4,
            "todoId": "todo-fixture-1",
            "title": "New",
            "description": "Desc"
        }))?;
        assert!(matches!(
            update,
            TodoMutationRequest::UpdateTodo { title, .. } if title == "New"
        ));

        let load_messages_request = LoadMessageBusRequest {
            workspace_path: "E:/repo".to_owned(),
        };
        assert_eq!(load_messages_request.workspace_path, "E:/repo");
        let load_todos_request = LoadTodosRequest {
            workspace_path: "E:/repo".to_owned(),
        };
        assert_eq!(load_todos_request.workspace_path, "E:/repo");
        Ok(())
    }
}
