import type {
  ChatAssistantUsage,
  ChatStreamingResult,
  ChatStreamingUpdate,
  ChatStreamingUpdateKind,
} from '../../domain/chatStreaming';
import { cloneChatMessage, type ChatMessage } from '../../domain/chatTranscript';
import type { ChatComposerModeId } from '../../domain/chatComposer';

export const CHAT_STREAM_FAILURE_PROMPT_FIXTURE = '演示 assistant streaming 失败与重试';

export type ChatStreamingFixtureEvent =
  | ChatStreamingThinkingEvent
  | ChatStreamingContentEvent
  | ChatStreamingUsageEvent
  | ChatStreamingCompletedEvent
  | ChatStreamingFailedEvent;

interface ChatStreamingFixtureEventBase {
  delayMs: number;
  usage: ChatAssistantUsage;
}

export interface ChatStreamingThinkingEvent extends ChatStreamingFixtureEventBase {
  kind: 'thinkingDelta';
  delta: string;
}

export interface ChatStreamingContentEvent extends ChatStreamingFixtureEventBase {
  kind: 'contentDelta';
  delta: string;
}

export interface ChatStreamingUsageEvent extends ChatStreamingFixtureEventBase {
  kind: 'usage';
}

export interface ChatStreamingCompletedEvent extends ChatStreamingFixtureEventBase {
  kind: 'completed';
}

export interface ChatStreamingFailedEvent extends ChatStreamingFixtureEventBase {
  kind: 'failed';
  error: string;
}

export interface ChatStreamingPlanFixture {
  events: ChatStreamingFixtureEvent[];
}

export interface ActiveChatStreamingRunFixture {
  workspacePath: string;
  conversationId: string;
  assistantMessageId: string;
  generation: number;
  stopRequested: boolean;
  completion?: Promise<ChatStreamingResult>;
}

const defaultPlanFixture: ChatStreamingPlanFixture = {
  events: [
    thinkingEvent('我会先检查当前会话目标与约束。', 96, 0, 45, 45),
    thinkingEvent('\n已确认这是确定性 Mock 响应，不会调用真实 provider。', 96, 0, 90, 45),
    contentEvent('已收到你的消息。', 96, 6, 135, 45),
    contentEvent('\n\n当前响应由 typed Mock streaming 事件逐段生成。', 96, 18, 180, 45),
    usageEvent(96, 18, 205, 25),
    completedEvent(96, 18, 230, 25),
  ],
};

const failurePlanFixture: ChatStreamingPlanFixture = {
  events: [
    thinkingEvent('我会先验证失败路径是否保留 partial response。', 88, 0, 45, 45),
    contentEvent('响应已经开始，但本次 Mock attempt 将进入失败状态。', 88, 14, 90, 45),
    failedEvent('Mock assistant response failed', 88, 14, 125, 35),
  ],
};

const retryPlanFixture: ChatStreamingPlanFixture = {
  events: [
    thinkingEvent('正在重新检查上一次失败的响应。', 88, 0, 45, 45),
    contentEvent('重试已恢复同一个 assistant message 槽位。', 88, 12, 90, 45),
    contentEvent('\n\n本次 attempt 已完成。', 88, 19, 135, 45),
    usageEvent(88, 19, 160, 25),
    completedEvent(88, 19, 185, 25),
  ],
};

export function createChatStreamingPlanFixture(
  triggerContent: string,
  attempt: number,
): ChatStreamingPlanFixture {
  const failureDemo = triggerContent.trim() === CHAT_STREAM_FAILURE_PROMPT_FIXTURE;
  const source = failureDemo
    ? attempt === 1 ? failurePlanFixture : retryPlanFixture
    : defaultPlanFixture;
  return clonePlan(source);
}

export function createActiveChatStreamingRunFixture(
  message: ChatMessage,
  generation: number,
): ActiveChatStreamingRunFixture {
  return {
    workspacePath: message.workspacePath,
    conversationId: message.conversationId,
    assistantMessageId: message.id,
    generation,
    stopRequested: false,
  };
}

export function createChatAssistantMessageFixture(
  id: string,
  runId: string,
  workspacePath: string,
  conversationId: string,
  triggerMessageId: string,
  modelId: string,
  modeId: ChatComposerModeId,
  createdAt: string,
  sequence: number,
): ChatMessage {
  return {
    id,
    workspacePath,
    conversationId,
    role: 'assistant',
    content: '',
    createdAt,
    sequence,
    assistant: {
      triggerMessageId,
      runId,
      attempt: 1,
      status: 'pending',
      thinking: '',
      modelId,
      modeId,
      usage: null,
      startedAt: createdAt,
      updatedAt: createdAt,
      endedAt: null,
      error: null,
    },
  };
}

export function createRetryChatAssistantMessageFixture(
  message: ChatMessage,
  runId: string,
  updatedAt: string,
): ChatMessage {
  const assistant = requireAssistant(message);
  return {
    ...message,
    content: '',
    assistant: {
      ...assistant,
      runId,
      attempt: assistant.attempt + 1,
      status: 'pending',
      thinking: '',
      usage: null,
      startedAt: updatedAt,
      updatedAt,
      endedAt: null,
      error: null,
    },
  };
}

export function applyChatStreamingEventFixture(
  message: ChatMessage,
  event: ChatStreamingFixtureEvent,
  updatedAt: string,
): ChatMessage {
  const assistant = requireAssistant(message);
  const terminal = event.kind === 'completed' || event.kind === 'failed';
  return {
    ...message,
    content: event.kind === 'contentDelta' ? `${message.content}${event.delta}` : message.content,
    assistant: {
      ...assistant,
      status: eventStatus(event, assistant.status),
      thinking: event.kind === 'thinkingDelta'
        ? `${assistant.thinking}${event.delta}`
        : assistant.thinking,
      usage: { ...event.usage },
      updatedAt,
      endedAt: terminal ? updatedAt : null,
      error: event.kind === 'failed' ? event.error : null,
    },
  };
}

export function createStoppedChatAssistantMessageFixture(
  message: ChatMessage,
  updatedAt: string,
): ChatMessage {
  const assistant = requireAssistant(message);
  return {
    ...message,
    assistant: {
      ...assistant,
      status: 'stopped',
      updatedAt,
      endedAt: updatedAt,
      error: null,
    },
  };
}

export function createFailedChatAssistantMessageFixture(
  message: ChatMessage,
  error: string,
  updatedAt: string,
): ChatMessage {
  const assistant = requireAssistant(message);
  return {
    ...message,
    assistant: {
      ...assistant,
      status: 'failed',
      updatedAt,
      endedAt: updatedAt,
      error,
    },
  };
}

export function createChatStreamingUpdateFixture(
  kind: ChatStreamingUpdateKind,
  message: ChatMessage,
): ChatStreamingUpdate {
  return { kind, message: cloneChatMessage(message) };
}

export function createChatStreamingResultFixture(message: ChatMessage): ChatStreamingResult {
  return {
    workspacePath: message.workspacePath,
    conversationId: message.conversationId,
    message: cloneChatMessage(message),
  };
}

function eventStatus(
  event: ChatStreamingFixtureEvent,
  currentStatus: ChatMessage['assistant'] extends infer _ ? NonNullable<ChatMessage['assistant']>['status'] : never,
) {
  if (event.kind === 'thinkingDelta') return 'thinking' as const;
  if (event.kind === 'contentDelta' || event.kind === 'usage') return 'streaming' as const;
  if (event.kind === 'completed') return 'completed' as const;
  if (event.kind === 'failed') return 'failed' as const;
  return currentStatus;
}

function requireAssistant(message: ChatMessage) {
  if (!message.assistant || message.role !== 'assistant') {
    throw new Error('Assistant response metadata is required');
  }
  return message.assistant;
}

function clonePlan(plan: ChatStreamingPlanFixture): ChatStreamingPlanFixture {
  return {
    events: plan.events.map((event) => ({ ...event, usage: { ...event.usage } })),
  };
}

function usage(inputTokens: number, outputTokens: number, elapsedMs: number): ChatAssistantUsage {
  return {
    inputTokens,
    outputTokens,
    totalTokens: inputTokens + outputTokens,
    elapsedMs,
  };
}

function thinkingEvent(
  delta: string,
  inputTokens: number,
  outputTokens: number,
  elapsedMs: number,
  delayMs: number,
): ChatStreamingThinkingEvent {
  return { kind: 'thinkingDelta', delta, usage: usage(inputTokens, outputTokens, elapsedMs), delayMs };
}

function contentEvent(
  delta: string,
  inputTokens: number,
  outputTokens: number,
  elapsedMs: number,
  delayMs: number,
): ChatStreamingContentEvent {
  return { kind: 'contentDelta', delta, usage: usage(inputTokens, outputTokens, elapsedMs), delayMs };
}

function usageEvent(
  inputTokens: number,
  outputTokens: number,
  elapsedMs: number,
  delayMs: number,
): ChatStreamingUsageEvent {
  return { kind: 'usage', usage: usage(inputTokens, outputTokens, elapsedMs), delayMs };
}

function completedEvent(
  inputTokens: number,
  outputTokens: number,
  elapsedMs: number,
  delayMs: number,
): ChatStreamingCompletedEvent {
  return { kind: 'completed', usage: usage(inputTokens, outputTokens, elapsedMs), delayMs };
}

function failedEvent(
  error: string,
  inputTokens: number,
  outputTokens: number,
  elapsedMs: number,
  delayMs: number,
): ChatStreamingFailedEvent {
  return { kind: 'failed', error, usage: usage(inputTokens, outputTokens, elapsedMs), delayMs };
}
