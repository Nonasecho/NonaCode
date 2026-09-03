import type { ChatComposerModeId } from './chatComposer';
import type { ChatMessage } from './chatTranscript';
import { cloneChatToolCalls, type ChatToolCallSnapshot } from './chatTools';
import type { AcceptedTaskConstraint, TaskConstraint, WorkPath } from './autoWork';

export type ChatAssistantResponseStatus =
  | 'pending'
  | 'thinking'
  | 'streaming'
  | 'awaitingApproval'
  | 'toolRunning'
  | 'completed'
  | 'stopped'
  | 'failed';

export interface ChatAssistantUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  elapsedMs: number;
}

/** One tool as it appeared in the request surface sent to the provider (item 7a). */
export interface ChatRequestTool {
  name: string;
  description: string;
  hasSchema: boolean;
}

/** One message as it appeared in the request surface sent to the provider (item 7a). */
export interface ChatRequestMessage {
  role: string;
  contentExcerpt: string;
  toolCallCount: number;
}

/**
 * A read-only description of the actual request surface sent to the provider
 * for one assistant run (item 7a). Produced at the request-assembly seam and
 * persisted on the assistant snapshot, so both the dev inspector (7b) and the
 * user-facing summary (7c) read the same source of truth.
 */
export interface ChatRequestPayload {
  attempt?: number;
  turnIndex?: number;
  phase?: string;
  providerId?: string;
  modelId?: string;
  system: string | null;
  mode: string;
  tools: ChatRequestTool[];
  messages: ChatRequestMessage[];
  triggerExcerpt: string;
}

export interface ChatPhaseEntry {
  attempt: number;
  turnIndex: number;
  phase: string;
  providerId: string;
  modelId: string;
  routeSource: string;
  startedAt: string;
  endedAt: string | null;
  status: string;
  usage: ChatAssistantUsage | null;
  workPath: string | null;
  reviewDepth: string | null;
  decisionSource: string | null;
  warningCode: string | null;
}

export interface ChatAssistantResponseSnapshot {
  triggerMessageId: string;
  runId: string;
  attempt: number;
  status: ChatAssistantResponseStatus;
  thinking: string;
  modelId: string;
  /** Deprecated audit field on legacy assistant attempts. */
  modeId?: ChatComposerModeId;
  taskPolicy?: 'auto-work';
  taskConstraint?: AcceptedTaskConstraint;
  startModelId?: string;
  workPath?: WorkPath;
  phaseLog?: ChatPhaseEntry[];
  usage: ChatAssistantUsage | null;
  startedAt: string;
  updatedAt: string;
  endedAt: string | null;
  error: string | null;
  toolCalls?: ChatToolCallSnapshot[];
  requestPayload?: ChatRequestPayload;
  /**
   * The provider's termination reason for the final turn (item 2): e.g.
   * `max_tokens` / `length` / `max_output_tokens` when truncated, `stop` /
   * `tool_calls` on a normal end, or absent when never reported.
   */
  stopReason?: string;
}

export interface StartChatResponseInput {
  workspacePath: string;
  conversationId: string;
  triggerMessageId: string;
  modelId: string;
  /** Auto Work constraint for this attempt; omitted means Auto + Auto review. */
  taskConstraint?: TaskConstraint;
  /** @deprecated legacy start requests only. */
  modeId?: ChatComposerModeId;
}

export interface ChatResponseActionInput {
  workspacePath: string;
  conversationId: string;
  assistantMessageId: string;
}

export type ChatStreamingUpdateKind =
  | 'started'
  | 'retryStarted'
  | 'thinkingDelta'
  | 'contentDelta'
  | 'usage'
  | 'toolRequested'
  | 'toolApproved'
  | 'toolRejected'
  | 'toolStarted'
  | 'toolSucceeded'
  | 'toolFailed'
  | 'toolCancelled'
  | 'completed'
  | 'stopped'
  | 'failed';

export interface ChatStreamingUpdate {
  kind: ChatStreamingUpdateKind;
  message: ChatMessage;
}

export interface ChatStreamingResult {
  workspacePath: string;
  conversationId: string;
  message: ChatMessage;
}

export type ChatStreamingListener = (update: ChatStreamingUpdate) => void;

export function startChatResponseInput(
  workspacePath: string,
  conversationId: string,
  triggerMessageId: string,
  modelId: string,
  taskConstraintOrLegacyMode?: TaskConstraint | ChatComposerModeId,
): StartChatResponseInput {
  if (typeof taskConstraintOrLegacyMode === 'string') {
    const legacy = taskConstraintOrLegacyMode;
    const taskConstraint: TaskConstraint = legacy === 'plan'
      ? { requestedAction: 'plan', reviewPolicy: 'auto' }
      : legacy === 'ask'
        ? { requestedAction: 'answer', reviewPolicy: 'auto' }
        : { requestedAction: 'auto', reviewPolicy: 'auto' };
    return { workspacePath, conversationId, triggerMessageId, modelId, taskConstraint, modeId: legacy };
  }
  return { workspacePath, conversationId, triggerMessageId, modelId, taskConstraint: taskConstraintOrLegacyMode };
}

export function chatResponseActionInput(
  workspacePath: string,
  conversationId: string,
  assistantMessageId: string,
): ChatResponseActionInput {
  return { workspacePath, conversationId, assistantMessageId };
}

export function isActiveChatAssistantStatus(status: ChatAssistantResponseStatus): boolean {
  return status === 'pending' ||
    status === 'thinking' ||
    status === 'streaming' ||
    status === 'awaitingApproval' ||
    status === 'toolRunning';
}

export function isTerminalChatAssistantStatus(status: ChatAssistantResponseStatus): boolean {
  return status === 'completed' || status === 'stopped' || status === 'failed';
}

export function isStoppedChatAssistantStatus(status: ChatAssistantResponseStatus): boolean {
  return status === 'stopped';
}

export function isRetryableChatAssistantStatus(status: ChatAssistantResponseStatus): boolean {
  return status === 'stopped' || status === 'failed';
}

export function chatAssistantStatusKey(status: ChatAssistantResponseStatus): string {
  return `chat.assistant.status.${status}`;
}

export function chatStreamingUpdateMatchesStatus(
  kind: ChatStreamingUpdateKind,
  status: ChatAssistantResponseStatus,
): boolean {
  if (kind === 'started' || kind === 'retryStarted') return status === 'pending';
  if (kind === 'thinkingDelta') return status === 'thinking';
  if (kind === 'contentDelta' || kind === 'usage') return status === 'streaming';
  if (kind === 'toolRequested') return status === 'awaitingApproval';
  if (kind === 'toolApproved' || kind === 'toolStarted') return status === 'toolRunning';
  if (kind === 'toolRejected' || kind === 'toolSucceeded' || kind === 'toolFailed') return status === 'streaming';
  if (kind === 'toolCancelled') return status === 'stopped';
  if (kind === 'completed') return status === 'completed';
  if (kind === 'stopped') return status === 'stopped';
  return status === 'failed';
}

export function chatAssistantErrorMatchesStatus(
  status: ChatAssistantResponseStatus,
  error: string | null,
): boolean {
  return status === 'failed' ? Boolean(error) : error === null;
}

export function cloneChatAssistantUsage(usage: ChatAssistantUsage | null): ChatAssistantUsage | null {
  return usage ? { ...usage } : null;
}

export function cloneChatRequestPayload(
  payload: ChatRequestPayload | undefined,
): ChatRequestPayload | undefined {
  return payload ? {
    ...(payload.attempt === undefined ? {} : { attempt: payload.attempt }),
    ...(payload.turnIndex === undefined ? {} : { turnIndex: payload.turnIndex }),
    ...(payload.phase === undefined ? {} : { phase: payload.phase }),
    ...(payload.providerId === undefined ? {} : { providerId: payload.providerId }),
    ...(payload.modelId === undefined ? {} : { modelId: payload.modelId }),
    system: payload.system,
    mode: payload.mode,
    tools: payload.tools.map((tool) => ({ ...tool })),
    messages: payload.messages.map((message) => ({ ...message })),
    triggerExcerpt: payload.triggerExcerpt,
  } : undefined;
}

export function cloneChatAssistantResponse(
  response: ChatAssistantResponseSnapshot | undefined,
): ChatAssistantResponseSnapshot | undefined {
  return response ? {
    ...response,
    usage: cloneChatAssistantUsage(response.usage),
    toolCalls: cloneChatToolCalls(response.toolCalls),
    requestPayload: cloneChatRequestPayload(response.requestPayload),
    ...(response.taskConstraint === undefined
      ? {}
      : { taskConstraint: { ...response.taskConstraint } }),
    ...(response.phaseLog === undefined
      ? {}
      : {
          phaseLog: response.phaseLog.map((entry) => ({
            ...entry,
            usage: cloneChatAssistantUsage(entry.usage),
          })),
        }),
  } : undefined;
}
