import type { Channel } from '@tauri-apps/api/core';
import type { ChatMessageIpcDto } from './chatTranscript';
import type {
  ChatResponseActionInput,
  ChatStreamingUpdateKind,
  StartChatResponseInput,
} from '../../../domain/chatStreaming';
import type {
  ChatToolDecisionInput,
  ChatToolFollowInput,
  ChatToolScopeInput,
} from '../../../domain/chatTools';

/**
 * Stream event kind over the wire, mirroring the Rust
 * `ChatStreamingUpdateKindDto` enum (serde camelCase). Validated against the
 * TS domain union before reaching the application.
 */
export type StreamEventKindIpcDto = ChatStreamingUpdateKind;

/**
 * A single event pushed to the frontend over the Tauri Channel. Mirrors the
 * Rust `StreamEventDto` (`services::chat_streaming`).
 */
export interface StreamEventIpcDto {
  kind: StreamEventKindIpcDto;
  message: ChatMessageIpcDto;
}

/**
 * Final result of a streaming operation. Mirrors the Rust
 * `ChatStreamingResultDto`.
 */
export interface ChatStreamingResultIpcDto {
  workspacePath: string;
  conversationId: string;
  message: ChatMessageIpcDto;
}

/**
 * Result DTO mirroring the Rust `ChatToolScopeStateDto` (`message` is null when
 * the scope is idle).
 */
export interface ChatToolScopeStateIpcDto {
  workspacePath: string;
  conversationId: string;
  message: ChatMessageIpcDto | null;
}

/**
 * Result DTO mirroring the Rust `ChatToolDecisionResultDto`.
 */
export interface ChatToolDecisionResultIpcDto {
  workspacePath: string;
  conversationId: string;
  message: ChatMessageIpcDto;
}

/**
 * Args for `chat_streaming_start`. The Rust command parameter is `on_event`
 * (serde camelCase -> `onEvent`); its value is a Tauri Channel object, not a
 * plain serializable field, so the `Channel` type is carried verbatim.
 */
export interface StartChatResponseIpcArgs extends Record<string, unknown> {
  input: StartChatResponseInput;
  onEvent: Channel<StreamEventIpcDto>;
}

/**
 * Args for `chat_streaming_stop`.
 */
export interface ChatResponseActionIpcArgs extends Record<string, unknown> {
  input: ChatResponseActionInput;
}

/**
 * Args for `chat_streaming_retry`. Like start, it carries a Channel so the
 * backend can stream the retry lifecycle back to the frontend.
 */
export interface RetryChatResponseIpcArgs extends Record<string, unknown> {
  input: ChatResponseActionInput;
  onEvent: Channel<StreamEventIpcDto>;
}

/**
 * Args for `chat_tool_approval_get_scope_state`.
 */
export interface ChatToolScopeIpcArgs extends Record<string, unknown> {
  input: ChatToolScopeInput;
}

/**
 * Args for `chat_tool_approval_decide`.
 */
export interface ChatToolDecisionIpcArgs extends Record<string, unknown> {
  input: ChatToolDecisionInput;
}

/**
 * Args for `chat_tool_approval_follow`. The result is streamed over the
 * Channel and the command itself returns the terminal `ChatStreamingResult`
 * (or null when the scope is not active).
 */
export interface ChatToolFollowIpcArgs extends Record<string, unknown> {
  input: ChatToolFollowInput;
  onEvent: Channel<StreamEventIpcDto>;
}
