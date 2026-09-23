//! Helpers split out of `store.rs` (#11).
//!
//! Child of `store`; pub(crate) keeps the parent glob re-export legal.

use super::*;
use rusqlite::params;

/// Loads one workspace's Todo state, seeding the fixture items on first access.
pub(crate) fn ensure_todo_state(transaction: &Transaction<'_>, workspace_key: &str) -> Result<TodoState> {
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

pub(crate) fn load_todo_state(connection: &Connection, workspace_key: &str) -> Result<Option<TodoState>> {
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
pub(crate) fn persist_todo_state(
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
pub(crate) fn apply_todo_mutation(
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

pub(crate) fn require_todo<'a>(state: &'a mut TodoState, todo_id: &str) -> Result<&'a mut StoredTodoItem> {
    state
        .items
        .iter_mut()
        .find(|item| item.id == todo_id)
        .ok_or_else(|| ServiceError::not_found("todo_item", "todo item was not found"))
        .map_err(Into::into)
}

pub(crate) fn project_todo_snapshot(workspace_path: &str, state: &TodoState) -> Result<TodoSnapshotDto> {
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
pub(crate) fn validate_message_state(state: &MessageBusState) -> Result<()> {
    if state.revision < 1 || state.messages.len() > MAX_MESSAGES {
        return validation("snapshot");
    }
    validate_message_sequence(&state.messages)
}

/// Validates the per-message invariants over one oldest-first sequence: unique
/// ids, canonical non-decreasing timestamps, and valid message shape. Shared by
/// the full state and by the bounded projection page, which is a suffix of it
/// and therefore inherits its ordering.
pub(crate) fn validate_message_sequence(messages: &[StoredMessage]) -> Result<()> {
    let mut ids = HashSet::new();
    let mut previous_sent_at: Option<i64> = None;
    for message in messages {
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

pub(crate) fn validate_message_shape(message: &StoredMessage) -> Result<()> {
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

pub(crate) fn validate_identity(identity: &AgentIdentityDto) -> Result<()> {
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
pub(crate) fn validate_todo_state(state: &TodoState) -> Result<()> {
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

pub(crate) fn validate_todo_item(item: &StoredTodoItem) -> Result<()> {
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

pub(crate) fn validate_workspace_path(value: &str) -> Result<()> {
    if !canonical_bounded_text(value, MAX_WORKSPACE_PATH_LENGTH) {
        return validation("workspacePath");
    }
    Ok(())
}

pub(crate) fn validate_send_request(input: &SendMessageRequest) -> Result<()> {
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

pub(crate) fn validate_message_metadata(message_id: &str, sent_at: &str) -> Result<()> {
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

pub(crate) fn validate_todo_mutation(input: &TodoMutationRequest) -> Result<()> {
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

pub(crate) fn validate_authored_todo(title: &str, description: &str) -> Result<()> {
    if !canonical_bounded_text(title, MAX_TODO_TITLE_LENGTH) {
        return validation("title");
    }
    if description.trim() != description || utf16_len(description) > MAX_TODO_DESCRIPTION_LENGTH {
        return validation("description");
    }
    Ok(())
}

pub(crate) fn validate_todo_timestamp(timestamp: &str) -> Result<()> {
    if !canonical_iso_timestamp(timestamp) {
        return validation("timestamp");
    }
    Ok(())
}

pub(crate) fn validate_todo_id(value: &str) -> Result<()> {
    if value.trim().is_empty()
        || value != value.trim()
        || utf16_len(value) > MAX_TODO_ID_LENGTH
        || !id_pattern(value)
    {
        return validation("todoId");
    }
    Ok(())
}

pub(crate) fn validate_agent_id(value: &str) -> Result<()> {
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
pub(crate) fn id_pattern(value: &str) -> bool {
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
pub(crate) fn canonical_bounded_text(value: &str, max_utf16_len: usize) -> bool {
    !value.is_empty() && value.trim() == value && utf16_len(value) <= max_utf16_len
}

/// Mirrors `canonicalIsoTimestamp`: the value must round-trip through
/// JavaScript's `Date#toISOString`, i.e. a UTC RFC3339 string with millisecond
/// precision and a `Z` suffix.
pub(crate) fn canonical_iso_timestamp(value: &str) -> bool {
    canonical_timestamp_millis(value).is_some()
}

pub(crate) fn canonical_timestamp_millis(value: &str) -> Option<i64> {
    let parsed = DateTime::parse_from_rfc3339(value).ok()?;
    let canonical = parsed
        .with_timezone(&Utc)
        .to_rfc3339_opts(SecondsFormat::Millis, true);
    (canonical == value).then(|| parsed.timestamp_millis())
}

pub(crate) fn parse_status(value: &str) -> Option<TodoStatusDto> {
    match value {
        "pending" => Some(TodoStatusDto::Pending),
        "in-progress" => Some(TodoStatusDto::InProgress),
        "completed" => Some(TodoStatusDto::Completed),
        "cancelled" => Some(TodoStatusDto::Cancelled),
        _ => None,
    }
}

pub(crate) fn status_value(status: TodoStatusDto) -> &'static str {
    match status {
        TodoStatusDto::Pending => "pending",
        TodoStatusDto::InProgress => "in-progress",
        TodoStatusDto::Completed => "completed",
        TodoStatusDto::Cancelled => "cancelled",
    }
}

pub(crate) fn utf16_len(value: &str) -> usize {
    value.encode_utf16().count()
}

pub(crate) fn participant_validation_error() -> ServiceError {
    ServiceError::validation(
        "participant",
        "message participants must be enabled current agents",
    )
}

pub(crate) fn validation<T>(field: &'static str) -> Result<T> {
    Err(validation_error(field))
}

pub(crate) fn validation_error(field: &'static str) -> anyhow::Error {
    ServiceError::validation(field, "execution coordination input is invalid").into()
}

impl TodoMutationRequest {
    pub(crate) fn workspace_path(&self) -> &str {
        match self {
            Self::CreateTodo { workspace_path, .. }
            | Self::UpdateTodo { workspace_path, .. }
            | Self::SetStatus { workspace_path, .. }
            | Self::RemoveTodo { workspace_path, .. } => workspace_path,
        }
    }

    pub(crate) fn expected_revision(&self) -> i64 {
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

