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

const RATE_LIMIT_TEXT_RE = /(?:rate[_\s-]?limit|usage\s+limit|quota|too\s+many\s+requests|\b429\b)/i;

/**
 * Extract cooldown retry seconds from an assistant snapshot's `stopReason`
 * (`rate_limited:<secs>`) or terminal `error` message. Returns `null` when
 * the message did not stop due to rate limiting / quota exhaustion.
 */
export function parseRateLimitCooldownSeconds(
  stopReason: string | null | undefined,
  errorMessage?: string | null,
): number | null {
  if (stopReason && stopReason.startsWith('rate_limited')) {
    const [, rawSecs] = stopReason.split(':');
    const parsed = rawSecs ? Number.parseInt(rawSecs, 10) : Number.NaN;
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.min(7200, Math.max(1, parsed));
    }
    return 300;
  }

  if (errorMessage && RATE_LIMIT_TEXT_RE.test(errorMessage)) {
    const match = errorMessage.match(/(\d+)\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours)\b/i);
    if (match) {
      const val = Number.parseInt(match[1], 10);
      const unit = match[2].toLowerCase();
      if (Number.isFinite(val) && val > 0) {
        const mult = unit.startsWith('h') ? 3600 : unit.startsWith('m') ? 60 : 1;
        return Math.min(7200, Math.max(1, val * mult));
      }
    }
    return 300;
  }

  return null;
}

export function formatCooldownClock(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(clamped / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  const seconds = clamped % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

