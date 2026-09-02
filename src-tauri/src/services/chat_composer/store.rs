//! Chat Composer persistence store (Task 5.1.1).
//!
//! Stateless store over `chat-history.sqlite3`. All database access goes
//! through the provided `AppDatabase`; the store holds no mutable state
//! (same shape as `ScmStore` / `WorkspaceFileStore`).

use anyhow::{Context, Result};
use chrono::Utc;
use rusqlite::{params, OptionalExtension};
use std::path::Path;
use uuid::Uuid;

use crate::{
    db::AppDatabase,
    services::{
        attachment::store::AttachmentStore,
        chat_composer::{
            ChatComposerAttachmentDto, ChatComposerConfigurationDto, ChatComposerContextDto,
            ChatComposerModeOptionDto, ChatComposerModelCatalogDto, ChatComposerModelOptionDto,
            ChatComposerScopeRequest, ChatComposerWorkingDirectoryOptionDto, ChatMessageDto,
            CreateAndSendMessageRequest, CreateAndSendMessageResultDto, SendMessageRequest,
            SendMessageResultDto, MAX_CHAT_MESSAGE_LENGTH, MAX_COMPOSER_ATTACHMENTS,
            MAX_COMPOSER_ATTACHMENT_BYTES,
        },
        conversation::store::{
            conversation_title_from_first_message, create_conversation_in_transaction,
            ensure_conversation_exists, load_projected_conversation_summary,
        },
        error::ServiceError,
        keystore::Keystore,
        provider_model_settings::store::{
            ProviderDefinition, ProviderModelDefinition, ProviderModelSettingsSnapshot,
        },
        transcript::store::{PersistedChatAttachment, PersistedChatMessage, PersistedChatRole},
        workspace::path::workspace_path_key,
    },
};

const WORKSPACE_ROOT_LABEL: &str = "Workspace root";
const DEFAULT_MODE_ID: &str = "agent";

/// Stateless Chat Composer store. Equivalent in shape to `ScmStore` and
/// `WorkspaceFileStore`: the database connection is threaded in per call.
#[derive(Debug, Default)]
pub struct ChatComposerStore;

/// Synthetic conversation id the composer uses before the first message has
/// created a real conversation. Mirrors `PENDING_CONVERSATION_ID` in the TS
/// domain (`src/domain/chatComposer.ts`); the two must stay in step.
pub(crate) const PENDING_CONVERSATION_ID: &str = "__pending__";

impl ChatComposerStore {
    pub fn new() -> Self {
        Self
    }

    /// Loads the composer configuration for a workspace + conversation scope.
    ///
    /// The model catalog is projected from `provider_model_settings` exactly
    /// like the TS `projectProviderModelComposerCatalog` helper: only models
    /// owned by an enabled provider and themselves enabled are exposed, and the
    /// seeded default model id is echoed back.
    pub fn load_configuration(
        &self,
        db: &AppDatabase,
        authorized_workspace_path: &str,
        input: &ChatComposerScopeRequest,
    ) -> Result<ChatComposerConfigurationDto> {
        let workspace_path =
            require_text(&input.workspace_path, "workspace_path", "workspace path")?;
        let conversation_id =
            require_text(&input.conversation_id, "conversation_id", "conversation ID")?;
        if !workspace_paths_match(workspace_path, authorized_workspace_path) {
            return Err(ServiceError::validation(
                "workspace_path",
                "Composer configuration does not match the authorized workspace",
            )
            .into());
        }

        let workspace_key = workspace_path_key(authorized_workspace_path)?;
        // The configuration is conversation-independent (catalog, modes, working
        // directories), so the pending scope — used while the workspace still has
        // no conversation — is served without demanding a row that cannot exist
        // yet. Real ids stay strict so a stale scope is still rejected. Write
        // paths are unaffected: `create_and_send_message` creates the
        // conversation, and `send_message` still requires an existing one.
        if conversation_id != PENDING_CONVERSATION_ID {
            db.with_chat_history(|conn| {
                ensure_conversation_exists(conn, &workspace_key, conversation_id)
            })?;
        }

        let snapshot = db.with_config(load_provider_snapshot)?;
        let catalog = project_composer_catalog(&snapshot, db)?;

        let working_directories = vec![ChatComposerWorkingDirectoryOptionDto {
            path: authorized_workspace_path.to_string(),
            label: WORKSPACE_ROOT_LABEL.to_string(),
        }];
        let modes = composer_modes();
        let default_context = ChatComposerContextDto {
            working_directory: authorized_workspace_path.to_string(),
            model_id: catalog.default_model_id.clone(),
            mode_id: DEFAULT_MODE_ID.to_string(),
            task_constraint: None,
            attachments: Vec::new(),
        };

        Ok(ChatComposerConfigurationDto {
            workspace_path: authorized_workspace_path.to_string(),
            conversation_id: conversation_id.to_string(),
            models: catalog.models,
            default_model_id: catalog.default_model_id,
            modes,
            working_directories,
            attachment_candidates: Vec::new(),
            default_context,
        })
    }

    /// Validates and persists a user message, returning the persisted message
    /// plus the accepted (canonicalized) context.
    pub fn send_message(
        &self,
        db: &AppDatabase,
        authorized_workspace_path: &str,
        input: &SendMessageRequest,
    ) -> Result<SendMessageResultDto> {
        let workspace_path =
            require_text(&input.workspace_path, "workspace_path", "workspace path")?;
        let conversation_id =
            require_text(&input.conversation_id, "conversation_id", "conversation ID")?;
        if !workspace_paths_match(workspace_path, authorized_workspace_path) {
            return Err(ServiceError::validation(
                "workspace_path",
                "Composer configuration does not match the authorized workspace",
            )
            .into());
        }

        let content = validate_content(&input.content)?;

        let snapshot = db.with_config(load_provider_snapshot)?;
        let workspace_path = authorized_workspace_path;
        let configuration = build_validation_configuration(&snapshot, workspace_path)?;
        let accepted_context = validate_context(&input.context, &configuration)?;

        let workspace_key = workspace_path_key(workspace_path)?;
        let message = append_user_message(
            db,
            &workspace_key,
            workspace_path,
            conversation_id,
            content,
            &accepted_context,
            &snapshot,
        )?;

        Ok(SendMessageResultDto {
            workspace_path: workspace_path.to_string(),
            conversation_id: conversation_id.to_string(),
            message,
            accepted_context,
        })
    }

    /// Atomically creates the default conversation, makes it active, and
    /// persists its first user message. No catalog row becomes visible unless
    /// the segment write and final commit both succeed.
    pub fn create_and_send_message(
        &self,
        db: &AppDatabase,
        authorized_workspace_path: &str,
        input: &CreateAndSendMessageRequest,
    ) -> Result<CreateAndSendMessageResultDto> {
        let workspace_path =
            require_text(&input.workspace_path, "workspace_path", "workspace path")?;
        if !workspace_paths_match(workspace_path, authorized_workspace_path) {
            return Err(ServiceError::validation(
                "workspace_path",
                "Composer configuration does not match the authorized workspace",
            )
            .into());
        }
        let workspace_path = authorized_workspace_path;
        let content = validate_content(&input.content)?;
        let snapshot = db.with_config(load_provider_snapshot)?;
        let configuration = build_validation_configuration(&snapshot, workspace_path)?;
        let accepted_context = validate_context(&input.context, &configuration)?;
        let workspace_key = workspace_path_key(workspace_path)?;

        let attachment_store = AttachmentStore::new(&db.data_dir().join("attachments"));
        let persisted_attachments =
            admit_attachments(&attachment_store, &accepted_context.attachments);

        db.with_chat_history_mut(|conn| {
            let tx = conn
                .transaction()
                .context("failed to start atomic first-message transaction")?;
            let title = conversation_title_from_first_message(content);
            let created = create_conversation_in_transaction(&tx, workspace_path, Some(&title))?;
            tx.execute(
                "UPDATE chatHistory SET preview = ?2 WHERE id = ?1",
                params![created.id, content],
            )
            .context("failed to persist first-message preview")?;
            let message = append_user_message_in_transaction(
                &tx,
                &workspace_key,
                workspace_path,
                &created.id,
                content,
                &accepted_context,
                &snapshot,
                persisted_attachments,
            )?;
            let conversation =
                load_projected_conversation_summary(&tx, &created.id, workspace_path)?;
            let send_result = SendMessageResultDto {
                workspace_path: workspace_path.to_string(),
                conversation_id: created.id,
                message,
                accepted_context,
            };
            tx.commit()
                .context("failed to commit atomic first-message transaction")?;
            Ok(CreateAndSendMessageResultDto {
                conversation,
                send_result,
            })
        })
    }
}

fn validate_content(content: &str) -> Result<&str> {
    let content = content.trim();
    if content.is_empty() {
        return Err(ServiceError::validation("content", "message content is required").into());
    }
    if content.chars().count() > MAX_CHAT_MESSAGE_LENGTH {
        return Err(ServiceError::validation(
            "content",
            format!("Message content cannot exceed {MAX_CHAT_MESSAGE_LENGTH} characters"),
        )
        .into());
    }
    Ok(content)
}

fn workspace_paths_match(requested: &str, authorized: &str) -> bool {
    match (
        workspace_path_key(requested),
        workspace_path_key(authorized),
    ) {
        (Ok(requested_key), Ok(authorized_key)) => requested_key == authorized_key,
        _ => false,
    }
}

/// Internal projection of the bits of the configuration that `validate_context`
/// needs; kept separate from the wire DTO so the validator does not depend on
/// serialization.
struct ValidationConfiguration {
    working_directories: Vec<String>,
    model_ids: Vec<String>,
    mode_ids: Vec<String>,
}

fn build_validation_configuration(
    snapshot: &ProviderModelSettingsSnapshot,
    workspace_path: &str,
) -> Result<ValidationConfiguration> {
    let mut model_ids: Vec<String> = Vec::new();
    for provider in &snapshot.providers {
        for model in &provider.models {
            if model.enabled {
                model_ids.push(model.id.clone());
            }
        }
    }
    // The configuration only constrains which Models a context may name, so
    // there is nothing to check about the aggregate default here. An empty
    // catalog is a legal state (nothing configured yet); `validate_context`
    // then rejects every send because no model id can match.
    Ok(ValidationConfiguration {
        working_directories: vec![workspace_path.to_string()],
        model_ids,
        mode_ids: composer_modes().into_iter().map(|mode| mode.id).collect(),
    })
}

/// Mirrors the TS `validateChatComposerContext` helper.
fn validate_context(
    context: &ChatComposerContextDto,
    configuration: &ValidationConfiguration,
) -> Result<ChatComposerContextDto> {
    if !configuration
        .working_directories
        .iter()
        .any(|path| path == &context.working_directory)
    {
        return Err(ServiceError::validation(
            "workingDirectory",
            "Working directory is outside the current composer configuration",
        )
        .into());
    }
    if !configuration
        .model_ids
        .iter()
        .any(|id| id == &context.model_id)
    {
        return Err(ServiceError::validation("modelId", "Composer model is not available").into());
    }
    if !configuration
        .mode_ids
        .iter()
        .any(|id| id == &context.mode_id)
    {
        return Err(ServiceError::validation("modeId", "Composer mode is not available").into());
    }
    if context.attachments.len() > MAX_COMPOSER_ATTACHMENTS {
        return Err(ServiceError::validation(
            "attachments",
            format!("Composer supports at most {MAX_COMPOSER_ATTACHMENTS} attachments"),
        )
        .into());
    }

    let mut total_bytes: u64 = 0;
    let mut seen_ids = std::collections::HashSet::new();
    for attachment in &context.attachments {
        if !seen_ids.insert(attachment.id.as_str()) {
            return Err(ServiceError::validation(
                "attachments",
                format!("Duplicate composer attachment: {}", attachment.id),
            )
            .into());
        }
        let size = attachment.size_bytes.max(0) as u64;
        total_bytes = total_bytes.saturating_add(size);
    }
    if total_bytes > MAX_COMPOSER_ATTACHMENT_BYTES {
        return Err(ServiceError::validation(
            "attachments",
            "Composer attachments exceed the 25 MiB limit",
        )
        .into());
    }

    Ok(ChatComposerContextDto {
        working_directory: context.working_directory.clone(),
        model_id: context.model_id.clone(),
        mode_id: context.mode_id.clone(),
        task_constraint: context.task_constraint,
        attachments: context
            .attachments
            .iter()
            .map(|attachment| ChatComposerAttachmentDto {
                id: attachment.id.clone(),
                name: attachment.name.clone(),
                path: attachment.path.clone(),
                mime_type: attachment.mime_type.clone(),
                size_bytes: attachment.size_bytes,
            })
            .collect(),
    })
}

/// Core write path: appends a user message to segment 0 inside a single
/// transaction, back-filling provider/model on the conversation row only when
/// they are still empty placeholders.
fn append_user_message(
    db: &AppDatabase,
    workspace_key: &str,
    workspace_path: &str,
    conversation_id: &str,
    content: &str,
    context: &ChatComposerContextDto,
    snapshot: &ProviderModelSettingsSnapshot,
) -> Result<ChatMessageDto> {
    // Admit the image attachments before the transaction starts: writing the
    // content-addressed objects is filesystem work that must not run inside
    // the database transaction (and a failed admission quarantines that
    // attachment without failing the message).
    let attachment_store = AttachmentStore::new(&db.data_dir().join("attachments"));
    let persisted_attachments = admit_attachments(&attachment_store, &context.attachments);

    db.with_chat_history_mut(|conn| {
        let tx = conn
            .transaction()
            .context("failed to start chat composer append transaction")?;
        let message = append_user_message_in_transaction(
            &tx,
            workspace_key,
            workspace_path,
            conversation_id,
            content,
            context,
            snapshot,
            persisted_attachments,
        )?;
        tx.commit()
            .context("failed to commit chat composer append transaction")?;
        Ok(message)
    })
}

/// Admit each attachment candidate into the content-addressed store,
/// quarantining failures individually (never failing the whole message).
/// Only accepted images return refs; everything else is dropped silently.
fn admit_attachments(
    store: &AttachmentStore,
    candidates: &[ChatComposerAttachmentDto],
) -> Vec<PersistedChatAttachment> {
    candidates
        .iter()
        .filter_map(|candidate| {
            let path = Path::new(&candidate.path);
            match store.admit_file(path) {
                Ok(reference) => Some(PersistedChatAttachment {
                    sha256: format!("sha256:{}", reference.sha256),
                    name: candidate.name.clone(),
                    media_type: reference.media_type.as_mime().to_string(),
                }),
                Err(_error) => {
                    // Quarantined: logged at debug level, dropped from the
                    // message. The model will see the name in the text
                    // attachment path (5b) but no image block.
                    tracing::debug!(
                        path = %candidate.path,
                        "attachment admitted as image failed; quarantined"
                    );
                    None
                }
            }
        })
        .collect()
}

fn append_user_message_in_transaction(
    tx: &rusqlite::Transaction<'_>,
    workspace_key: &str,
    workspace_path: &str,
    conversation_id: &str,
    content: &str,
    context: &ChatComposerContextDto,
    snapshot: &ProviderModelSettingsSnapshot,
    persisted_attachments: Vec<PersistedChatAttachment>,
) -> Result<ChatMessageDto> {
    // 1. Conversation must exist and belong to the workspace.
    let row: Option<(String,)> = tx
        .query_row(
            "SELECT cwd_key FROM chatHistory WHERE id = ?1",
            params![conversation_id],
            |row| Ok((row.get::<_, String>(0)?,)),
        )
        .optional()
        .context("failed to query conversation scope")?;
    let stored_cwd_key = match row {
        Some((cwd_key,)) => cwd_key,
        None => {
            return Err(conversation_not_found(conversation_id).into());
        }
    };
    if stored_cwd_key != workspace_key {
        return Err(conversation_not_found(conversation_id).into());
    }

    // 2. Next sequence from segment 0 (single-segment-0 strategy).
    let next_sequence = next_sequence_for_segment_zero(tx, conversation_id)?;

    // 3. New message identity + timestamp.
    let message_id = Uuid::new_v4().to_string();
    let created_at = Utc::now().to_rfc3339();

    // 4. Build the persisted JSON array. Reuses the transcript store's
    //    PersistedChatMessage so the byte shape matches the read contract.
    let attachments_field = if persisted_attachments.is_empty() {
        None
    } else {
        Some(persisted_attachments)
    };
    let messages_json = serialize_segment_messages(tx, conversation_id, |messages| {
        messages.push(PersistedChatMessage {
            id: message_id.clone(),
            role: PersistedChatRole::User,
            content: content.to_string(),
            created_at: created_at.clone(),
            sequence: next_sequence,
            assistant: None,
            attachments: attachments_field.clone(),
        });
    })?;

    // 5. UPSERT segment 0.
    let now = Utc::now().to_rfc3339();
    let segment_id = format!("segment-0-{conversation_id}");
    tx.execute(
        "INSERT INTO chatHistorySegment (
                conversation_id, segment_index, segment_id, summary_json,
                messages_json, message_count, created_at, updated_at
             ) VALUES (?1, 0, ?2, '[]', ?3, ?4, ?5, ?5)
             ON CONFLICT(conversation_id, segment_index) DO UPDATE SET
                messages_json = excluded.messages_json,
                message_count = excluded.message_count,
                updated_at = excluded.updated_at",
        params![
            conversation_id,
            segment_id,
            messages_json,
            next_sequence,
            now
        ],
    )
    .context("failed to upsert chat history segment")?;

    // 6. Back-fill provider_id/model only when they are empty placeholders.
    let (provider_id, model_id) = provider_model_for_context(context, snapshot)?;
    let backfilled = tx
        .execute(
            "UPDATE chatHistory
                 SET provider_id = ?3, model = ?4, updated_at = ?5
                 WHERE id = ?1 AND (provider_id = '' OR provider_id IS NULL)",
            params![conversation_id, workspace_key, provider_id, model_id, now],
        )
        .context("failed to back-fill conversation provider and model")?;
    let _ = backfilled;

    Ok(ChatMessageDto {
        id: message_id,
        workspace_path: workspace_path.to_string(),
        conversation_id: conversation_id.to_string(),
        role: PersistedChatRole::User,
        content: content.to_string(),
        created_at,
        sequence: next_sequence,
        assistant: None,
        attachments: attachments_field,
    })
}

/// Loads the existing segment-0 message array, runs `mutate` to append the new
/// message, and returns the serialized JSON string. Returns `'[]'`-prefixed
/// arrays when segment 0 does not yet exist.
fn serialize_segment_messages(
    tx: &rusqlite::Transaction<'_>,
    conversation_id: &str,
    mutate: impl FnOnce(&mut Vec<PersistedChatMessage>),
) -> Result<String> {
    let existing_json: Option<String> = tx
        .query_row(
            "SELECT messages_json FROM chatHistorySegment
             WHERE conversation_id = ?1 AND segment_index = 0",
            params![conversation_id],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .context("failed to query existing chat history segment")?;
    let mut messages: Vec<PersistedChatMessage> = match existing_json {
        Some(json) if !json.trim().is_empty() => serde_json::from_str(&json)
            .context("failed to parse existing chat history segment messages for conversation")?,
        _ => Vec::new(),
    };
    mutate(&mut messages);
    serde_json::to_string(&messages).context("failed to serialize chat history segment messages")
}

fn next_sequence_for_segment_zero(
    tx: &rusqlite::Transaction<'_>,
    conversation_id: &str,
) -> Result<i64> {
    let existing_json: Option<String> = tx
        .query_row(
            "SELECT messages_json FROM chatHistorySegment
             WHERE conversation_id = ?1 AND segment_index = 0",
            params![conversation_id],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .context("failed to query chat history segment for sequence")?;
    let max_sequence = match existing_json {
        Some(json) if !json.trim().is_empty() => {
            let messages: Vec<PersistedChatMessage> = serde_json::from_str(&json)
                .context("failed to parse existing chat history segment messages for sequence")?;
            messages.iter().map(|message| message.sequence).max()
        }
        _ => None,
    };
    Ok(max_sequence.map(|value| value + 1).unwrap_or(1))
}

/// Resolves the provider id + model id to back-fill from the accepted context.
/// `send_message` already validated that the model is enabled in the catalog,
/// so this is a trusted lookup.
fn provider_model_for_context(
    context: &ChatComposerContextDto,
    snapshot: &ProviderModelSettingsSnapshot,
) -> Result<(String, String)> {
    for provider in &snapshot.providers {
        if let Some(model) = provider.models.iter().find(|m| m.id == context.model_id) {
            return Ok((provider.id.clone(), model.id.clone()));
        }
    }
    // Defensive: should be unreachable because validate_context already
    // confirmed the model is in the catalog.
    Err(ServiceError::validation("modelId", "Composer model is not available").into())
}

fn load_provider_snapshot(
    connection: &rusqlite::Connection,
) -> Result<ProviderModelSettingsSnapshot> {
    crate::services::provider_model_settings::store::load_snapshot(connection)
}

/// Mirrors TS `projectProviderModelComposerCatalog`: enabled providers only,
/// their enabled models only, default model id echoed back. Errors if the
/// default is not in the projected set (parity with the TS helper).
/// Load-path catalog projection: enabled models of enabled providers, each
/// flagged with keystore credential availability. The default prefers the
/// configured default when it is usable and falls back to the first ready
/// model; when no model has a credential the aggregate default is echoed so
/// downstream senders (e.g. cron handoff) keep working — readiness is
/// surfaced only through the per-model flag.
fn project_composer_catalog(
    snapshot: &ProviderModelSettingsSnapshot,
    db: &AppDatabase,
) -> Result<ChatComposerModelCatalogDto> {
    let mut models: Vec<ChatComposerModelOptionDto> = Vec::new();
    for provider in &snapshot.providers {
        let credential_ready = Keystore::load_credential(db, &provider.id)?.is_some();
        for model in &provider.models {
            if model.enabled {
                models.push(model_option(provider, model, credential_ready));
            }
        }
    }
    let default_model_id = models
        .iter()
        .find(|model| model.credential_ready && model.id == snapshot.default_model_id)
        .or_else(|| models.iter().find(|model| model.credential_ready))
        .map(|model| model.id.clone())
        .unwrap_or_else(|| snapshot.default_model_id.clone());
    Ok(ChatComposerModelCatalogDto {
        models,
        default_model_id,
    })
}

fn model_option(
    provider: &ProviderDefinition,
    model: &ProviderModelDefinition,
    credential_ready: bool,
) -> ChatComposerModelOptionDto {
    ChatComposerModelOptionDto {
        id: model.id.clone(),
        provider_id: provider.id.clone(),
        label: model.label.clone(),
        description: model.description.clone(),
        credential_ready,
    }
}

/// The fixed composer mode catalog, matching `chatComposerModeFixture`.
fn composer_modes() -> Vec<ChatComposerModeOptionDto> {
    vec![
        ChatComposerModeOptionDto {
            id: "agent".to_string(),
            label: "Agent".to_string(),
            description: "Plan and execute changes".to_string(),
        },
        ChatComposerModeOptionDto {
            id: "plan".to_string(),
            label: "Plan".to_string(),
            description: "Produce an implementation plan".to_string(),
        },
        ChatComposerModeOptionDto {
            id: "ask".to_string(),
            label: "Ask".to_string(),
            description: "Answer without changing files".to_string(),
        },
    ]
}

fn require_text<'a>(value: &'a str, field: &'static str, label: &str) -> Result<&'a str> {
    let value = value.trim();
    if value.is_empty() {
        return Err(ServiceError::validation(field, format!("{label} is required")).into());
    }
    Ok(value)
}

fn conversation_not_found(conversation_id: &str) -> ServiceError {
    ServiceError::not_found(
        "conversation",
        format!("Conversation not found: {conversation_id}"),
    )
}

#[cfg(test)]
mod tests {
    use anyhow::Result;
    use tempfile::TempDir;

    use super::*;
    use crate::{
        db::AppDatabase,
        services::{
            chat_composer::{
                ChatComposerScopeRequest, CreateAndSendMessageRequest, SendMessageRequest,
            },
            conversation::store::ConversationCatalogStore,
            error::ServiceError,
        },
    };

    struct Fixture {
        _root: TempDir,
        db: AppDatabase,
        store: ChatComposerStore,
        conversation_store: ConversationCatalogStore,
    }

    impl Fixture {
        fn new() -> Result<Self> {
            let root = tempfile::tempdir()?;
            let db = AppDatabase::open_at(root.path().join("data"))?;
            crate::services::provider_model_settings::store::seed_provider_fixture(&db)?;
            let conversation_store = ConversationCatalogStore::new(db.chat_history_path());
            Ok(Self {
                _root: root,
                db,
                store: ChatComposerStore::new(),
                conversation_store,
            })
        }

        fn workspace(&self) -> String {
            self._root
                .path()
                .join("workspace")
                .to_string_lossy()
                .into_owned()
        }

        fn create_conversation(&self) -> Result<String> {
            let workspace = self.workspace();
            let conversation = self.db.with_chat_history_mut(|conn| {
                self.conversation_store.create(conn, &workspace, None)
            })?;
            Ok(conversation.id)
        }

        fn default_context(&self, workspace: &str) -> ChatComposerContextDto {
            ChatComposerContextDto {
                working_directory: workspace.to_string(),
                model_id: "claude-sonnet".to_string(),
                mode_id: "agent".to_string(),
                task_constraint: None,
                attachments: Vec::new(),
            }
        }

        fn send_request(
            &self,
            workspace: &str,
            conversation_id: &str,
            content: &str,
            context: ChatComposerContextDto,
        ) -> SendMessageRequest {
            SendMessageRequest {
                workspace_path: workspace.to_string(),
                conversation_id: conversation_id.to_string(),
                content: content.to_string(),
                context,
            }
        }

        fn atomic_request(
            &self,
            workspace: &str,
            content: &str,
            context: ChatComposerContextDto,
        ) -> CreateAndSendMessageRequest {
            CreateAndSendMessageRequest {
                workspace_path: workspace.to_string(),
                content: content.to_string(),
                context,
            }
        }
    }

    #[test]
    fn load_configuration_serves_the_pending_scope_before_any_conversation_exists() -> Result<()> {
        // The composer opens on a workspace with no conversation yet and asks
        // for the pending scope. Requiring the conversation row here is what
        // surfaced as "conversation context failed to load" on a fresh install.
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let input = ChatComposerScopeRequest {
            workspace_path: workspace.clone(),
            conversation_id: super::PENDING_CONVERSATION_ID.to_string(),
        };

        let configuration = fixture
            .store
            .load_configuration(&fixture.db, &workspace, &input)?;

        assert_eq!(
            configuration.conversation_id,
            super::PENDING_CONVERSATION_ID
        );
        // A real but unknown id is still rejected, so a stale scope cannot slip
        // through on the back of this allowance.
        let unknown = ChatComposerScopeRequest {
            workspace_path: workspace.clone(),
            conversation_id: "conversation-that-does-not-exist".to_string(),
        };
        assert!(fixture
            .store
            .load_configuration(&fixture.db, &workspace, &unknown)
            .is_err());
        Ok(())
    }

    #[test]
    fn load_configuration_succeeds_with_no_provider_configured() -> Result<()> {
        // Reproduces a fresh install after migration 024: zero Providers, zero
        // Models, and a NULL default. The read path must answer with an empty
        // catalog so the composer can guide the user to Provider settings; an
        // error here surfaces as "conversation context failed to load".
        let root = tempfile::tempdir()?;
        let db = AppDatabase::open_at(root.path().join("data"))?;
        let conversation_store = ConversationCatalogStore::new(db.chat_history_path());
        let store = ChatComposerStore::new();
        let workspace = root.path().join("workspace").to_string_lossy().into_owned();
        let conversation_id = db.with_chat_history_mut(|conn| {
            conversation_store
                .create(conn, &workspace, None)
                .map(|conversation| conversation.id)
        })?;
        let input = ChatComposerScopeRequest {
            workspace_path: workspace.clone(),
            conversation_id: conversation_id.clone(),
        };

        let configuration = store.load_configuration(&db, &workspace, &input)?;

        assert!(configuration.models.is_empty());
        assert_eq!(configuration.default_model_id, "");
        assert_eq!(configuration.default_context.model_id, "");
        Ok(())
    }

    #[test]
    fn load_configuration_projects_enabled_catalog_and_default_context() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let input = ChatComposerScopeRequest {
            workspace_path: workspace.clone(),
            conversation_id: conversation_id.clone(),
        };

        let configuration = fixture
            .store
            .load_configuration(&fixture.db, &workspace, &input)?;

        assert_eq!(configuration.workspace_path, workspace);
        assert_eq!(configuration.conversation_id, conversation_id);
        // Seeded enabled models: claude-sonnet (anthropic), gpt-5-codex (openai),
        // gemini-pro (google), local-code (local-gateway). claude-opus is the
        // only disabled Model in the fixture.
        let model_ids: Vec<&str> = configuration.models.iter().map(|m| m.id.as_str()).collect();
        assert_eq!(
            model_ids,
            ["claude-sonnet", "gpt-5-codex", "gemini-pro", "local-code"]
        );
        // No keystore credentials in a fresh fixture: every model is listed but
        // none is usable, so the aggregate default is echoed unchanged.
        assert!(configuration
            .models
            .iter()
            .all(|model| !model.credential_ready));
        assert_eq!(configuration.default_model_id, "claude-sonnet");
        assert_eq!(configuration.modes.len(), 3);
        assert_eq!(configuration.modes[0].id, "agent");
        assert_eq!(
            configuration.working_directories,
            vec![ChatComposerWorkingDirectoryOptionDto {
                path: workspace.clone(),
                label: "Workspace root".to_string(),
            }]
        );
        assert!(configuration.attachment_candidates.is_empty());
        assert_eq!(configuration.default_context.model_id, "claude-sonnet");
        assert_eq!(configuration.default_context.mode_id, "agent");
        assert_eq!(configuration.default_context.working_directory, workspace);
        assert!(configuration.default_context.attachments.is_empty());
        Ok(())
    }

    #[test]
    fn load_configuration_defaults_to_first_model_with_credential() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        // Credential for google only: the configured default (claude-sonnet,
        // anthropic) is not usable, so the projection falls back to gemini-pro.
        Keystore::store_credential(&fixture.db, "google", "gemini-key")?;
        let input = ChatComposerScopeRequest {
            workspace_path: workspace.clone(),
            conversation_id: conversation_id.clone(),
        };

        let configuration = fixture
            .store
            .load_configuration(&fixture.db, &workspace, &input)?;

        let ready: Vec<&str> = configuration
            .models
            .iter()
            .filter(|model| model.credential_ready)
            .map(|model| model.id.as_str())
            .collect();
        assert_eq!(ready, ["gemini-pro"]);
        assert_eq!(configuration.default_model_id, "gemini-pro");
        assert_eq!(configuration.default_context.model_id, "gemini-pro");
        Ok(())
    }

    #[test]
    fn load_configuration_prefers_default_model_when_credential_ready() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        Keystore::store_credential(&fixture.db, "anthropic", "anthropic-key")?;
        Keystore::store_credential(&fixture.db, "google", "gemini-key")?;
        let input = ChatComposerScopeRequest {
            workspace_path: workspace.clone(),
            conversation_id,
        };

        let configuration = fixture
            .store
            .load_configuration(&fixture.db, &workspace, &input)?;

        assert_eq!(configuration.default_model_id, "claude-sonnet");
        assert_eq!(configuration.default_context.model_id, "claude-sonnet");
        Ok(())
    }

    #[test]
    fn load_configuration_rejects_workspace_mismatch() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let input = ChatComposerScopeRequest {
            workspace_path: workspace.clone(),
            conversation_id,
        };
        let err = fixture
            .store
            .load_configuration(&fixture.db, "other-workspace", &input)
            .expect_err("workspace mismatch must fail");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "workspace_path"
        ));
        Ok(())
    }

    #[test]
    fn send_message_writes_user_message_with_sequence_one() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let context = fixture.default_context(&workspace);
        let request = fixture.send_request(&workspace, &conversation_id, "Hello", context);

        let result = fixture
            .store
            .send_message(&fixture.db, &workspace, &request)?;

        assert_eq!(result.workspace_path, workspace);
        assert_eq!(result.conversation_id, conversation_id);
        assert!(!result.message.id.is_empty());
        assert_eq!(result.message.role, PersistedChatRole::User);
        assert_eq!(result.message.content, "Hello");
        assert_eq!(result.message.sequence, 1);
        assert!(result.message.assistant.is_none());
        assert_eq!(result.accepted_context.model_id, "claude-sonnet");
        Ok(())
    }

    #[test]
    fn create_and_send_message_atomically_persists_conversation_and_first_message() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let request = fixture.atomic_request(
            &workspace,
            "  atomic first turn  ",
            fixture.default_context(&workspace),
        );

        let result = fixture
            .store
            .create_and_send_message(&fixture.db, &workspace, &request)?;

        assert_eq!(result.conversation.workspace_path, workspace);
        assert_eq!(result.conversation.title, "atomic first turn");
        assert_eq!(result.conversation.preview, "atomic first turn");
        assert_eq!(result.send_result.conversation_id, result.conversation.id);
        assert_eq!(
            result.send_result.message.conversation_id,
            result.conversation.id
        );
        assert_eq!(result.send_result.message.content, "atomic first turn");
        assert_eq!(result.send_result.message.sequence, 1);

        fixture.db.with_chat_history(|conn| {
            let conversation_count: i64 = conn.query_row(
                "SELECT COUNT(*) FROM chatHistory WHERE id = ?1",
                params![result.conversation.id],
                |row| row.get(0),
            )?;
            let segment_count: i64 = conn.query_row(
                "SELECT COUNT(*) FROM chatHistorySegment
                 WHERE conversation_id = ?1 AND segment_index = 0",
                params![result.conversation.id],
                |row| row.get(0),
            )?;
            let active: String = conn.query_row(
                "SELECT conversation_id FROM chatHistoryActiveConversation
                 WHERE cwd_key = ?1",
                params![workspace_path_key(&workspace)?],
                |row| row.get(0),
            )?;
            assert_eq!(conversation_count, 1);
            assert_eq!(segment_count, 1);
            assert_eq!(active, result.conversation.id);
            Ok::<_, anyhow::Error>(())
        })?;
        Ok(())
    }

    #[test]
    fn create_and_send_message_validation_failures_leave_catalog_empty() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let bad_model = ChatComposerContextDto {
            model_id: "missing-model".to_string(),
            ..fixture.default_context(&workspace)
        };
        let request = fixture.atomic_request(&workspace, "first turn", bad_model);

        fixture
            .store
            .create_and_send_message(&fixture.db, &workspace, &request)
            .expect_err("invalid model must fail before conversation creation");
        fixture
            .store
            .create_and_send_message(&fixture.db, "other-workspace", &request)
            .expect_err("unauthorized workspace must fail before conversation creation");

        fixture.db.with_chat_history(|conn| {
            let conversations: i64 =
                conn.query_row("SELECT COUNT(*) FROM chatHistory", [], |row| row.get(0))?;
            let segments: i64 =
                conn.query_row("SELECT COUNT(*) FROM chatHistorySegment", [], |row| {
                    row.get(0)
                })?;
            assert_eq!(conversations, 0);
            assert_eq!(segments, 0);
            Ok::<_, anyhow::Error>(())
        })?;
        Ok(())
    }

    #[test]
    fn create_and_send_message_rolls_back_conversation_when_segment_write_fails() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let previous_conversation_id = fixture.create_conversation()?;
        fixture.db.with_chat_history_mut(|conn| {
            conn.execute_batch(
                "CREATE TRIGGER fail_atomic_first_message
                 BEFORE INSERT ON chatHistorySegment
                 BEGIN
                   SELECT RAISE(ABORT, 'injected segment failure');
                 END;",
            )?;
            Ok::<_, anyhow::Error>(())
        })?;
        let request = fixture.atomic_request(
            &workspace,
            "first turn must roll back",
            fixture.default_context(&workspace),
        );

        let error = fixture
            .store
            .create_and_send_message(&fixture.db, &workspace, &request)
            .expect_err("injected segment write must fail");
        assert!(format!("{error:#}").contains("injected segment failure"));

        fixture.db.with_chat_history(|conn| {
            let conversations: i64 =
                conn.query_row("SELECT COUNT(*) FROM chatHistory", [], |row| row.get(0))?;
            let segments: i64 =
                conn.query_row("SELECT COUNT(*) FROM chatHistorySegment", [], |row| {
                    row.get(0)
                })?;
            let active: String = conn.query_row(
                "SELECT conversation_id FROM chatHistoryActiveConversation
                 WHERE cwd_key = ?1",
                params![workspace_path_key(&workspace)?],
                |row| row.get(0),
            )?;
            assert_eq!(conversations, 1);
            assert_eq!(segments, 0);
            assert_eq!(active, previous_conversation_id);
            Ok::<_, anyhow::Error>(())
        })?;
        Ok(())
    }

    #[test]
    fn send_message_increments_sequence_across_messages() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let first = fixture.store.send_message(
            &fixture.db,
            &workspace,
            &fixture.send_request(
                &workspace,
                &conversation_id,
                "first",
                fixture.default_context(&workspace),
            ),
        )?;
        let second = fixture.store.send_message(
            &fixture.db,
            &workspace,
            &fixture.send_request(
                &workspace,
                &conversation_id,
                "second",
                fixture.default_context(&workspace),
            ),
        )?;
        assert_eq!(first.message.sequence, 1);
        assert_eq!(second.message.sequence, 2);
        assert_ne!(first.message.id, second.message.id);
        Ok(())
    }

    #[test]
    fn send_message_back_fills_provider_and_model() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        fixture.store.send_message(
            &fixture.db,
            &workspace,
            &fixture.send_request(
                &workspace,
                &conversation_id,
                "Hello",
                fixture.default_context(&workspace),
            ),
        )?;

        let (provider_id, model): (String, String) = fixture.db.with_chat_history(|conn| {
            Ok(conn.query_row(
                "SELECT provider_id, model FROM chatHistory WHERE id = ?1",
                params![conversation_id],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
            )?)
        })?;
        assert_eq!(provider_id, "anthropic");
        assert_eq!(model, "claude-sonnet");
        Ok(())
    }

    #[test]
    fn send_message_does_not_overwrite_existing_provider_or_model() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        fixture.db.with_chat_history_mut(|conn| {
            conn.execute(
                "UPDATE chatHistory SET provider_id = ?2, model = ?3 WHERE id = ?1",
                params![conversation_id, "preset-provider", "preset-model"],
            )?;
            Ok::<_, anyhow::Error>(())
        })?;
        fixture.store.send_message(
            &fixture.db,
            &workspace,
            &fixture.send_request(
                &workspace,
                &conversation_id,
                "Hello",
                fixture.default_context(&workspace),
            ),
        )?;
        let (provider_id, model): (String, String) = fixture.db.with_chat_history(|conn| {
            Ok(conn.query_row(
                "SELECT provider_id, model FROM chatHistory WHERE id = ?1",
                params![conversation_id],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
            )?)
        })?;
        assert_eq!(provider_id, "preset-provider");
        assert_eq!(model, "preset-model");
        Ok(())
    }

    #[test]
    fn send_message_fails_when_conversation_is_missing() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let context = fixture.default_context(&workspace);
        let request = fixture.send_request(&workspace, "missing-conversation", "Hi", context);
        let err = fixture
            .store
            .send_message(&fixture.db, &workspace, &request)
            .expect_err("missing conversation must fail");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::NotFound { resource, .. }) if *resource == "conversation"
        ));
        Ok(())
    }

    #[test]
    fn send_message_fails_when_conversation_belongs_to_another_workspace() -> Result<()> {
        let fixture = Fixture::new()?;
        let conversation_id = fixture.create_conversation()?;
        let other = fixture
            ._root
            .path()
            .join("other-workspace")
            .to_string_lossy()
            .into_owned();
        let context = ChatComposerContextDto {
            working_directory: other.clone(),
            model_id: "claude-sonnet".to_string(),
            mode_id: "agent".to_string(),
            task_constraint: None,
            attachments: Vec::new(),
        };
        let request = fixture.send_request(&other, &conversation_id, "Hi", context);
        let err = fixture
            .store
            .send_message(&fixture.db, &other, &request)
            .expect_err("cross-workspace send must fail");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::NotFound { resource, .. }) if *resource == "conversation"
        ));
        Ok(())
    }

    #[test]
    fn send_message_rejects_empty_and_oversized_content() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let context = fixture.default_context(&workspace);

        for content in ["   ", ""] {
            let request =
                fixture.send_request(&workspace, &conversation_id, content, context.clone());
            let err = fixture
                .store
                .send_message(&fixture.db, &workspace, &request)
                .expect_err("empty content must fail");
            assert!(matches!(
                err.downcast_ref::<ServiceError>(),
                Some(ServiceError::Validation { field, .. }) if *field == "content"
            ));
        }

        let oversized = "a".repeat(MAX_CHAT_MESSAGE_LENGTH + 1);
        let request = fixture.send_request(&workspace, &conversation_id, &oversized, context);
        let err = fixture
            .store
            .send_message(&fixture.db, &workspace, &request)
            .expect_err("oversized content must fail");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "content"
        ));
        Ok(())
    }

    #[test]
    fn send_message_rejects_unavailable_model_and_mode_and_working_directory() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;

        let bad_model = ChatComposerContextDto {
            working_directory: workspace.clone(),
            model_id: "missing-model".to_string(),
            mode_id: "agent".to_string(),
            task_constraint: None,
            attachments: Vec::new(),
        };
        let err = fixture
            .store
            .send_message(
                &fixture.db,
                &workspace,
                &fixture.send_request(&workspace, &conversation_id, "Hi", bad_model),
            )
            .expect_err("unavailable model must fail");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "modelId"
        ));

        let bad_mode = ChatComposerContextDto {
            working_directory: workspace.clone(),
            model_id: "claude-sonnet".to_string(),
            mode_id: "missing-mode".to_string(),
            task_constraint: None,
            attachments: Vec::new(),
        };
        let err = fixture
            .store
            .send_message(
                &fixture.db,
                &workspace,
                &fixture.send_request(&workspace, &conversation_id, "Hi", bad_mode),
            )
            .expect_err("unavailable mode must fail");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "modeId"
        ));

        let bad_dir = ChatComposerContextDto {
            working_directory: format!("{workspace}/elsewhere"),
            model_id: "claude-sonnet".to_string(),
            mode_id: "agent".to_string(),
            task_constraint: None,
            attachments: Vec::new(),
        };
        let err = fixture
            .store
            .send_message(
                &fixture.db,
                &workspace,
                &fixture.send_request(&workspace, &conversation_id, "Hi", bad_dir),
            )
            .expect_err("unavailable working directory must fail");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "workingDirectory"
        ));
        Ok(())
    }

    #[test]
    fn send_message_rejects_too_many_or_oversized_attachments() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;

        let too_many = ChatComposerContextDto {
            working_directory: workspace.clone(),
            model_id: "claude-sonnet".to_string(),
            mode_id: "agent".to_string(),
            task_constraint: None,
            attachments: (0..(MAX_COMPOSER_ATTACHMENTS + 1))
                .map(|index| ChatComposerAttachmentDto {
                    id: format!("attachment-{index}"),
                    name: format!("file-{index}"),
                    path: format!("{workspace}/file-{index}"),
                    mime_type: "text/plain".to_string(),
                    size_bytes: 1,
                })
                .collect(),
        };
        let err = fixture
            .store
            .send_message(
                &fixture.db,
                &workspace,
                &fixture.send_request(&workspace, &conversation_id, "Hi", too_many),
            )
            .expect_err("too many attachments must fail");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "attachments"
        ));

        let oversized = ChatComposerContextDto {
            working_directory: workspace.clone(),
            model_id: "claude-sonnet".to_string(),
            mode_id: "agent".to_string(),
            task_constraint: None,
            attachments: vec![ChatComposerAttachmentDto {
                id: "attachment-big".to_string(),
                name: "big".to_string(),
                path: format!("{workspace}/big"),
                mime_type: "application/octet-stream".to_string(),
                size_bytes: (MAX_COMPOSER_ATTACHMENT_BYTES + 1) as i64,
            }],
        };
        let err = fixture
            .store
            .send_message(
                &fixture.db,
                &workspace,
                &fixture.send_request(&workspace, &conversation_id, "Hi", oversized),
            )
            .expect_err("oversized attachment must fail");
        assert!(matches!(
            err.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == "attachments"
        ));
        Ok(())
    }

    #[test]
    fn written_message_is_readable_by_the_transcript_store() -> Result<()> {
        let fixture = Fixture::new()?;
        let workspace = fixture.workspace();
        let conversation_id = fixture.create_conversation()?;
        let sent = fixture.store.send_message(
            &fixture.db,
            &workspace,
            &fixture.send_request(
                &workspace,
                &conversation_id,
                "round trip",
                fixture.default_context(&workspace),
            ),
        )?;

        let transcript_store = crate::services::transcript::store::ChatTranscriptStore::new(
            fixture.db.chat_history_path(),
        );
        let page = fixture.db.with_chat_history(|conn| {
            transcript_store.list_messages(conn, &workspace, &conversation_id, None, None)
        })?;
        assert_eq!(page.total, 1);
        assert_eq!(page.items[0].id, sent.message.id);
        assert_eq!(page.items[0].role, PersistedChatRole::User);
        assert_eq!(page.items[0].content, "round trip");
        assert_eq!(page.items[0].sequence, 1);
        Ok(())
    }
}
