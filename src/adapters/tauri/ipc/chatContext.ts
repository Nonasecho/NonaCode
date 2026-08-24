import type { Channel } from '@tauri-apps/api/core';
import type {
  ChatContextCompactionTrigger,
  ChatContextCompactionUpdateKind,
  ChatContextCheckpointStatus,
  ChatContextInjectionStatus,
  ChatContextSourceKind,
  ChatContextStatus,
} from '../../../domain/chatContext';
import type { ChatComposerScopeInput } from '../../../domain/chatComposer';

/**
 * Token budget envelope over the wire, mirroring the Rust
 * `ChatContextBudgetDto` (`services::chat_context`, serde camelCase). The
 * domain invariant `usedTokens === sum(sources.tokens)` is enforced by the
 * backend by construction; the mapper only decodes shapes.
 */
export interface ChatContextBudgetIpcDto {
  maxTokens: number;
  usedTokens: number;
  remainingTokens: number;
  reservedTokens: number;
  warningAtTokens: number;
  criticalAtTokens: number;
  projectedQueuedTokens: number;
}

/**
 * A single context source snapshot. Mirrors the Rust
 * `ChatContextSourceSnapshotDto`.
 */
export interface ChatContextSourceSnapshotIpcDto {
  kind: ChatContextSourceKind;
  label: string;
  description: string;
  tokens: number;
  injectionStatus: ChatContextInjectionStatus;
}

/**
 * One persisted compaction checkpoint. Mirrors the Rust
 * `ChatContextCheckpointDto`. `afterTokens`, `endedAt`, and `error` are null
 * until the checkpoint reaches a terminal state.
 */
export interface ChatContextCheckpointIpcDto {
  id: string;
  generation: number;
  trigger: ChatContextCompactionTrigger;
  status: ChatContextCheckpointStatus;
  compactedThroughSequence: number;
  beforeTokens: number;
  afterTokens: number | null;
  summary: string;
  retainedFacts: string[];
  sources: ChatContextSourceSnapshotIpcDto[];
  startedAt: string;
  endedAt: string | null;
  error: string | null;
}

/**
 * Full scope projection. Mirrors the Rust `ChatContextScopeStateDto`.
 */
export interface ChatContextScopeStateIpcDto {
  workspacePath: string;
  conversationId: string;
  generation: number;
  status: ChatContextStatus;
  automaticCompactionPending: boolean;
  budget: ChatContextBudgetIpcDto;
  sources: ChatContextSourceSnapshotIpcDto[];
  activeCheckpoint: ChatContextCheckpointIpcDto | null;
  checkpoints: ChatContextCheckpointIpcDto[];
  /** Older desktop builds omitted this field; the mapper treats it as known. */
  contextWindowKnown?: boolean;
}

/**
 * A compaction progress update pushed over the Tauri Channel. Mirrors the Rust
 * `ChatContextCompactionUpdateDto`.
 */
export interface ChatContextCompactionUpdateIpcDto {
  kind: ChatContextCompactionUpdateKind;
  state: ChatContextScopeStateIpcDto;
  checkpoint: ChatContextCheckpointIpcDto;
}

/**
 * Final result of a compaction operation. Mirrors the Rust
 * `ChatContextCompactionResultDto`.
 */
export interface ChatContextCompactionResultIpcDto {
  workspacePath: string;
  conversationId: string;
  state: ChatContextScopeStateIpcDto;
  checkpoint: ChatContextCheckpointIpcDto;
}

/**
 * Args for `chat_context_get_scope_state` and `chat_context_follow_scope`.
 * The Rust command parameter is `input` (a `ChatContextScopeRequest`); its
 * inner fields are camelCase via serde.
 */
export interface ChatContextScopeIpcArgs extends Record<string, unknown> {
  input: ChatComposerScopeInput;
}

/**
 * Args for `chat_context_compact`. Carries `on_event` (serde camelCase ->
 * `onEvent`), whose value is a Tauri Channel object, not a plain serializable
 * field, so the `Channel` type is carried verbatim.
 */
export interface ChatContextCompactionIpcArgs extends Record<string, unknown> {
  input: ChatContextCompactionRequestIpcDto;
  onEvent: Channel<ChatContextCompactionUpdateIpcDto>;
}

/**
 * The compaction request payload carried inside `ChatContextCompactionIpcArgs`.
 */
export interface ChatContextCompactionRequestIpcDto extends ChatComposerScopeInput {
  trigger: ChatContextCompactionTrigger;
}
