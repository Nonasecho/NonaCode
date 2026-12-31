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
        attachment::{store::AttachmentStore, MAX_IMAGE_BYTES},
        chat_composer::{
            ChatComposerAttachmentDto, ChatComposerConfigurationDto, ChatComposerContextDto,
            ChatComposerModelCatalogDto, ChatComposerModelOptionDto, ChatComposerScopeRequest,
            ChatComposerWorkingDirectoryOptionDto, ChatMessageDto, CreateAndSendMessageRequest,
            CreateAndSendMessageResultDto, SendMessageRequest, SendMessageResultDto,
            StageClipboardImageRequest, MAX_CHAT_MESSAGE_LENGTH, MAX_COMPOSER_ATTACHMENTS,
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
            db.with_chat_history_read(|conn| {
                ensure_conversation_exists(conn, &workspace_key, conversation_id)
            })?;
        }

        // Provider catalog reads go to a pooled read-only connection so they do
        // not hold the config writer's mutex.
        let snapshot = db.with_config_read(load_provider_snapshot)?;
        let catalog = project_composer_catalog(&snapshot, db)?;

        let bound_worktree = if conversation_id != PENDING_CONVERSATION_ID {
            db.with_chat_history_read(|conn| {
                Ok(
                    crate::services::conversation::git_binding::resolve_effective_conversation_cwd(
                        conn,
                        authorized_workspace_path,
                        conversation_id,
                    ),
                )
            })?
        } else {
            None
        };

        let mut working_directories = Vec::new();
        let default_working_directory = if let Some((ref wt_path, ref branch)) = bound_worktree {
            let label = match branch.as_deref() {
                Some(b) if !b.is_empty() => format!("Worktree ({b})"),
                _ => "Worktree".to_string(),
            };
            working_directories.push(ChatComposerWorkingDirectoryOptionDto {
                path: wt_path.clone(),
                label,
            });
            wt_path.clone()
        } else {
            authorized_workspace_path.to_string()
        };
        working_directories.push(ChatComposerWorkingDirectoryOptionDto {
            path: authorized_workspace_path.to_string(),
            label: WORKSPACE_ROOT_LABEL.to_string(),
        });
        let attachment_candidates =
            scan_workspace_attachment_candidates(&default_working_directory);
        let default_context = ChatComposerContextDto {
            working_directory: default_working_directory,
            model_id: catalog.default_model_id.clone(),
            mode_id: String::new(),
            task_constraint: None,
            attachments: Vec::new(),
        };

        Ok(ChatComposerConfigurationDto {
            workspace_path: authorized_workspace_path.to_string(),
            conversation_id: conversation_id.to_string(),
            models: catalog.models,
            default_model_id: catalog.default_model_id,
            modes: Vec::new(),
            working_directories,
            attachment_candidates,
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

        // Provider catalog reads go to a pooled read-only connection so they do
        // not hold the config writer's mutex.
        let snapshot = db.with_config_read(load_provider_snapshot)?;
        let workspace_path = authorized_workspace_path;
        let bound_worktree_path = db.with_chat_history_read(|conn| {
            Ok(
                crate::services::conversation::git_binding::resolve_effective_conversation_cwd(
                    conn,
                    workspace_path,
                    conversation_id,
                )
                .map(|(p, _)| p),
            )
        })?;
        let mut configuration = build_validation_configuration(&snapshot, workspace_path)?;
        if let Some(wt_path) = bound_worktree_path {
            if !configuration.working_directories.contains(&wt_path) {
                configuration.working_directories.push(wt_path);
            }
        }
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
        // Provider catalog reads go to a pooled read-only connection so they do
        // not hold the config writer's mutex.
        let snapshot = db.with_config_read(load_provider_snapshot)?;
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

    /// Stages a clipboard-pasted screenshot (`Ctrl+V`) into the content-addressed
    /// attachment store and materializes a canonical `.png` / `.jpg` / `.webp` /
    /// `.gif` file path so both vision HTTP providers and external CLIs
    /// (`codex exec -i`, `claude --add-dir`) can read it.
    pub fn stage_clipboard_image(
        &self,
        db: &AppDatabase,
        authorized_workspace_path: &str,
        input: &StageClipboardImageRequest,
    ) -> Result<ChatComposerAttachmentDto> {
        use base64::Engine as _;

        let workspace_path =
            require_text(&input.workspace_path, "workspace_path", "workspace path")?;
        if !workspace_paths_match(workspace_path, authorized_workspace_path) {
            return Err(ServiceError::validation(
                "workspace_path",
                "Clipboard image scope does not match the authorized workspace",
            )
            .into());
        }

        let raw_b64 = input.data_base64.trim();
        if raw_b64.is_empty() {
            return Err(ServiceError::validation("dataBase64", "image payload is required").into());
        }
        let payload = match raw_b64.split_once(";base64,") {
            Some((prefix, rest)) if prefix.starts_with("data:") => rest.trim(),
            _ => raw_b64,
        };
        let max_b64_len = (MAX_IMAGE_BYTES as usize).saturating_mul(4) / 3 + 128;
        if payload.len() > max_b64_len {
            return Err(
                ServiceError::validation("dataBase64", "Clipboard image exceeds the 20 MiB limit")
                    .into(),
            );
        }

        let decoded = base64::engine::general_purpose::STANDARD
            .decode(payload)
            .map_err(|_| {
                ServiceError::validation("dataBase64", "Clipboard image base64 is invalid")
            })?;

        let attachment_store = AttachmentStore::new(&db.data_dir().join("attachments"));
        let reference = attachment_store.admit_bytes(decoded).map_err(|err| {
            ServiceError::validation("image", format!("Unsupported or oversized image: {err}"))
        })?;
        let cli_file = attachment_store
            .materialize_cli_file(&reference.sha256, Some(reference.media_type))
            .context("failed to materialize clipboard image")?;
        let size_bytes = std::fs::metadata(&cli_file)
            .map(|m| i64::try_from(m.len()).unwrap_or(i64::MAX))
            .unwrap_or(0);

        let ext = reference.media_type.file_extension();
        let short_hex = &reference.sha256[..8];
        let display_name = sanitize_clipboard_file_name(input.file_name.as_deref(), short_hex, ext);

        Ok(ChatComposerAttachmentDto {
            id: format!("clipboard-{}", &reference.sha256[..16]),
            name: display_name,
            path: cli_file.to_string_lossy().into_owned(),
            mime_type: reference.media_type.as_mime().to_string(),
            size_bytes,
        })
    }
}

fn sanitize_clipboard_file_name(raw_name: Option<&str>, short_hex: &str, ext: &str) -> String {
    let default_name = format!("clipboard-{short_hex}.{ext}");
    let Some(candidate) = raw_name.map(str::trim).filter(|s| !s.is_empty()) else {
        return default_name;
    };
    let base = Path::new(candidate)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .chars()
        .filter(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_'))
        .take(40)
        .collect::<String>();
    if base.is_empty() || base.eq_ignore_ascii_case("image") {
        default_name
    } else {
        format!("{base}-{short_hex}.{ext}")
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
    // Deprecated legacy field. A client that still supplies one must name a
    // seeded mode — the same catalog `chat_streaming` enforces through
    // `parse_mode_id`. An omitted (empty) value means the request carries an
    // Auto Work `taskConstraint` instead.
    if !context.mode_id.is_empty() {
        validate_legacy_mode_id(&context.mode_id)?;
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
    let row: Option<(String, String)> = tx
        .query_row(
            "SELECT cwd_key, title FROM chatHistory WHERE id = ?1",
            params![conversation_id],
            |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
        )
        .optional()
        .context("failed to query conversation scope")?;
    let (stored_cwd_key, conversation_title) = match row {
        Some(values) => values,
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
    let mut message_index: i64 = 0;
    let messages_json = serialize_segment_messages(tx, conversation_id, |messages| {
        message_index = messages.len() as i64;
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

    // 5b. Keep chatHistoryMessageFts in sync for user messages so history search
    //     finds newly sent messages immediately.
    tx.execute(
        "INSERT INTO chatHistoryMessageFts (
                conversation_id, segment_index, segment_id, message_index,
                message_id, role, title, cwd, cwd_key, body, created_at, updated_at
             ) VALUES (?1, 0, ?2, ?3, ?4, 'user', ?5, ?6, ?7, ?8, ?9, ?10)",
        params![
            conversation_id,
            segment_id,
            message_index,
            message_id,
            conversation_title,
            workspace_path,
            workspace_key,
            content,
            created_at,
            now
        ],
    )
    .context("failed to index user message into chatHistoryMessageFts")?;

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
        let has_keystore_credential = Keystore::load_credential(db, &provider.id)?.is_some();
        for model in &provider.models {
            if model.enabled {
                let credential_ready = model.protocol.is_cli() || has_keystore_credential;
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

/// Deprecated legacy composer modes. New Auto Work requests omit `modeId`, but a
/// supplied value must still resolve to one of these — the same catalog the
/// run-start path enforces through `chat_streaming::store::parse_mode_id`.
const LEGACY_COMPOSER_MODE_IDS: [&str; 3] = ["agent", "plan", "ask"];

fn validate_legacy_mode_id(value: &str) -> Result<()> {
    if LEGACY_COMPOSER_MODE_IDS.contains(&value) {
        return Ok(());
    }
    Err(ServiceError::validation("modeId", "Composer mode is not available").into())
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

const MAX_COMPOSER_SCAN_DEPTH: usize = 6;
const MAX_COMPOSER_CANDIDATES: usize = 240;
const COMPOSER_SKIPPED_DIRS: &[&str] = &[
    "node_modules",
    ".git",
    ".hg",
    ".svn",
    "target",
    "dist",
    "build",
    "out",
    "coverage",
    ".next",
    ".vite",
    ".turbo",
    "__pycache__",
    ".venv",
    "venv",
    ".idea",
    ".vs",
    ".nonacode-worktrees",
];

fn scan_workspace_attachment_candidates(root_dir: &str) -> Vec<ChatComposerAttachmentDto> {
    let root = Path::new(root_dir);
    if !root.is_dir() {
        return Vec::new();
    }

    let mut out = Vec::new();
    let mut queue = std::collections::VecDeque::new();
    queue.push_back((root.to_path_buf(), String::new(), 0usize));

    while let Some((dir, rel_prefix, depth)) = queue.pop_front() {
        if out.len() >= MAX_COMPOSER_CANDIDATES || depth > MAX_COMPOSER_SCAN_DEPTH {
            break;
        }
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        let mut files = Vec::new();
        let mut subdirs = Vec::new();

        for entry in entries.flatten() {
            let Ok(name) = entry.file_name().into_string() else {
                continue;
            };
            if name.starts_with(".nonacode-tmp-") {
                continue;
            }
            let Ok(file_type) = entry.file_type() else {
                continue;
            };
            if file_type.is_symlink() {
                continue;
            }
            if file_type.is_dir() {
                if depth < MAX_COMPOSER_SCAN_DEPTH
                    && !COMPOSER_SKIPPED_DIRS
                        .iter()
                        .any(|skip| skip.eq_ignore_ascii_case(&name))
                {
                    subdirs.push((name, entry.path()));
                }
            } else if file_type.is_file() {
                files.push((name, entry.path()));
            }
        }

        files.sort_by(|a, b| a.0.cmp(&b.0));
        subdirs.sort_by(|a, b| a.0.cmp(&b.0));

        for (name, full_path) in files {
            if out.len() >= MAX_COMPOSER_CANDIDATES {
                break;
            }
            let Ok(meta) = std::fs::symlink_metadata(&full_path) else {
                continue;
            };
            let len = meta.len();
            if len > MAX_COMPOSER_ATTACHMENT_BYTES {
                continue;
            }
            let rel_path = if rel_prefix.is_empty() {
                name.clone()
            } else {
                format!("{rel_prefix}/{name}")
            };
            let mime_type = classify_candidate_mime(&name).to_string();
            out.push(ChatComposerAttachmentDto {
                id: format!("ws-file:{rel_path}"),
                name: rel_path,
                path: full_path.to_string_lossy().into_owned(),
                mime_type,
                size_bytes: i64::try_from(len).unwrap_or(i64::MAX),
            });
        }

        for (name, sub_path) in subdirs {
            let next_rel = if rel_prefix.is_empty() {
                name
            } else {
                format!("{rel_prefix}/{name}")
            };
            queue.push_back((sub_path, next_rel, depth + 1));
        }
    }

    out
}

fn classify_candidate_mime(file_name: &str) -> &'static str {
    let ext = Path::new(file_name)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        "md" | "mdx" => "text/markdown",
        "json" => "application/json",
        "ts" | "tsx" => "text/typescript",
        "js" | "jsx" | "mjs" | "cjs" => "text/javascript",
        "rs" => "text/x-rust",
        "py" => "text/x-python",
        "go" => "text/x-go",
        "toml" | "yaml" | "yml" | "css" | "html" | "sql" | "sh" => "text/plain",
        _ => "text/plain",
    }
}

#[cfg(test)]
#[path = "store_tests.rs"] mod tests;

