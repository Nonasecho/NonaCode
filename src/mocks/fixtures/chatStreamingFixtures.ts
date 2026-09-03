import type {
  ChatAssistantUsage,
  ChatStreamingResult,
  ChatStreamingUpdate,
  ChatStreamingUpdateKind,
} from '../../domain/chatStreaming';
import { cloneChatMessage, type ChatMessage } from '../../domain/chatTranscript';
import type { ChatComposerModeId } from '../../domain/chatComposer';
import type { TaskConstraint } from '../../domain/autoWork';
import type {
  ChatToolDefinition,
  ChatToolInputField,
  ChatToolResult,
} from '../../domain/chatTools';

export const CHAT_TOOL_APPROVAL_PROMPT_FIXTURE = '演示 tool approval 与结果';
export const CHAT_TOOL_FAILURE_PROMPT_FIXTURE = '演示 tool execution 失败';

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
  toolPlan?: ChatStreamingToolPlanFixture;
}

export interface ChatStreamingRunStepFixture {
  message: ChatMessage;
  terminal: ChatStreamingResult | null;
}

export interface ChatStreamingToolPlanFixture {
  requestDelayMs: number;
  requestUsage: ChatAssistantUsage;
  tool: ChatToolDefinition;
  inputFields: ChatToolInputField[];
  approvalReason: string;
  approved: {
    startDelayMs: number;
    resultDelayMs: number;
    usage: ChatAssistantUsage;
    result: ChatToolResult;
    events: ChatStreamingFixtureEvent[];
  };
  rejected: {
    usage: ChatAssistantUsage;
    result: ChatToolResult;
    events: ChatStreamingFixtureEvent[];
  };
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

const toolPreludePlanFixture: ChatStreamingPlanFixture = {
  events: [
    thinkingEvent('我需要先确认这个 Mock 工具调用的输入与授权范围。', 84, 0, 45, 45),
  ],
};

const toolSuccessPlanFixture: ChatStreamingToolPlanFixture = {
  requestDelayMs: 30,
  requestUsage: usage(84, 0, 75),
  tool: {
    id: 'workspace.inspect',
    label: '检查工作区状态',
    description: '读取确定性 Mock 工作区摘要，不访问真实文件系统。',
  },
  inputFields: [
    { name: 'cwd', label: '工作目录', value: '/mock/workspace', sensitive: false },
    { name: 'scope', label: '检查范围', value: 'tracked files and tests', sensitive: false },
    { name: 'token', label: '访问令牌', value: 'mock-secret', sensitive: true },
  ],
  approvalReason: '该调用会演示一次只读工具审批与结果返回。',
  approved: {
    startDelayMs: 20,
    resultDelayMs: 45,
    usage: usage(84, 8, 140),
    result: {
      kind: 'success',
      summary: 'Mock 工作区检查完成',
      output: '12 files inspected\n0 blocking issues\n2 suggested follow-ups',
      error: null,
      durationMs: 65,
    },
    events: [
      contentEvent('工具已返回确定性结果：当前工作区没有阻塞问题。', 84, 18, 175, 35),
      usageEvent(84, 18, 195, 20),
      completedEvent(84, 18, 215, 20),
    ],
  },
  rejected: {
    usage: usage(84, 4, 95),
    result: {
      kind: 'denied',
      summary: '用户拒绝了 Mock 工具调用',
      output: null,
      error: null,
      durationMs: 0,
    },
    events: [
      contentEvent('已尊重你的决定，本次没有执行工具。', 84, 13, 125, 30),
      completedEvent(84, 13, 150, 25),
    ],
  },
};

const toolFailurePlanFixture: ChatStreamingToolPlanFixture = {
  ...toolSuccessPlanFixture,
  tool: {
    id: 'workspace.verify',
    label: '验证工作区状态',
    description: '演示确定性 Mock 工具失败，不访问真实文件系统。',
  },
  approvalReason: '该调用会演示批准后的工具失败结果。',
  approved: {
    ...toolSuccessPlanFixture.approved,
    result: {
      kind: 'error',
      summary: 'Mock 工作区验证失败',
      output: 'validation stopped before producing a report',
      error: 'Mock tool execution failed',
      durationMs: 65,
    },
    events: [
      contentEvent('工具返回了失败结果；我已保留错误详情，本次 assistant response 仍正常结束。', 84, 22, 180, 40),
      usageEvent(84, 22, 205, 25),
      completedEvent(84, 22, 230, 25),
    ],
  },
};

export function createChatStreamingPlanFixture(
  triggerContent: string,
  attempt: number,
): ChatStreamingPlanFixture {
  const failureDemo = triggerContent.trim() === CHAT_STREAM_FAILURE_PROMPT_FIXTURE;
  const toolDemo = triggerContent.trim() === CHAT_TOOL_APPROVAL_PROMPT_FIXTURE ||
    triggerContent.trim() === CHAT_TOOL_FAILURE_PROMPT_FIXTURE;
  const source = toolDemo
    ? toolPreludePlanFixture
    : failureDemo
    ? attempt === 1 ? failurePlanFixture : retryPlanFixture
    : defaultPlanFixture;
  const plan = clonePlan(source);
  if (toolDemo) {
    plan.toolPlan = cloneToolPlan(
      triggerContent.trim() === CHAT_TOOL_FAILURE_PROMPT_FIXTURE
        ? toolFailurePlanFixture
        : toolSuccessPlanFixture,
    );
  }
  return plan;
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
  taskConstraintOrLegacyMode: TaskConstraint | ChatComposerModeId,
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
      ...(typeof taskConstraintOrLegacyMode === 'string'
        ? { modeId: taskConstraintOrLegacyMode }
        : { taskConstraint: { requestedAction: taskConstraintOrLegacyMode.requestedAction, reviewPolicy: taskConstraintOrLegacyMode.reviewPolicy, writeAuthorization: 'notGranted' } }),
      usage: null,
      startedAt: createdAt,
      updatedAt: createdAt,
      endedAt: null,
      error: null,
      toolCalls: [],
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
      toolCalls: [],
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
      toolCalls: (assistant.toolCalls ?? []).map((call) => {
        if (call.status !== 'awaitingApproval' && call.status !== 'approved' && call.status !== 'running') {
          return call;
        }
        return {
          ...call,
          status: 'cancelled' as const,
          endedAt: updatedAt,
          result: {
            kind: 'cancelled' as const,
            summary: 'Assistant response stopped before the Mock tool completed',
            output: null,
            error: null,
            durationMs: 0,
          },
        };
      }),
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
      toolCalls: (assistant.toolCalls ?? []).map((call) => {
        if (call.status !== 'awaitingApproval' && call.status !== 'approved' && call.status !== 'running') {
          return call;
        }
        return {
          ...call,
          status: 'failed' as const,
          decidedAt: call.decidedAt ?? updatedAt,
          startedAt: call.startedAt ?? updatedAt,
          endedAt: updatedAt,
          result: {
            kind: 'error' as const,
            summary: 'Mock tool interrupted by assistant failure',
            output: null,
            error,
            durationMs: 0,
          },
        };
      }),
    },
  };
}

export function createRequestedChatToolMessageFixture(
  message: ChatMessage,
  callId: string,
  plan: ChatStreamingToolPlanFixture,
  updatedAt: string,
): ChatMessage {
  const assistant = requireAssistant(message);
  return {
    ...message,
    assistant: {
      ...assistant,
      status: 'awaitingApproval',
      usage: { ...plan.requestUsage },
      updatedAt,
      toolCalls: [
        ...(assistant.toolCalls ?? []),
        {
          id: callId,
          assistantMessageId: message.id,
          runId: assistant.runId,
          attempt: assistant.attempt,
          tool: { ...plan.tool },
          inputFields: plan.inputFields.map((field) => ({ ...field })),
          approvalReason: plan.approvalReason,
          status: 'awaitingApproval',
          requestedAt: updatedAt,
          decidedAt: null,
          startedAt: null,
          endedAt: null,
          result: null,
        },
      ],
    },
  };
}

export function createDecidedChatToolMessageFixture(
  message: ChatMessage,
  decision: 'approve' | 'reject',
  plan: ChatStreamingToolPlanFixture,
  updatedAt: string,
): ChatMessage {
  const assistant = requireAssistant(message);
  const call = requireLatestToolCall(message);
  const rejected = decision === 'reject';
  return replaceLatestToolCall(message, {
    ...call,
    status: rejected ? 'rejected' : 'approved',
    decidedAt: updatedAt,
    endedAt: rejected ? updatedAt : null,
    result: rejected ? { ...plan.rejected.result } : null,
  }, {
    ...assistant,
    status: rejected ? 'streaming' : 'toolRunning',
    usage: { ...(rejected ? plan.rejected.usage : plan.requestUsage) },
    updatedAt,
  });
}

export function createRunningChatToolMessageFixture(
  message: ChatMessage,
  updatedAt: string,
): ChatMessage {
  const assistant = requireAssistant(message);
  const call = requireLatestToolCall(message);
  return replaceLatestToolCall(message, {
    ...call,
    status: 'running',
    startedAt: updatedAt,
  }, {
    ...assistant,
    status: 'toolRunning',
    updatedAt,
  });
}

export function createFinishedChatToolMessageFixture(
  message: ChatMessage,
  plan: ChatStreamingToolPlanFixture,
  updatedAt: string,
): ChatMessage {
  const assistant = requireAssistant(message);
  const call = requireLatestToolCall(message);
  const result = plan.approved.result;
  return replaceLatestToolCall(message, {
    ...call,
    status: result.kind === 'success' ? 'succeeded' : 'failed',
    endedAt: updatedAt,
    result: { ...result },
  }, {
    ...assistant,
    status: 'streaming',
    usage: { ...plan.approved.usage },
    updatedAt,
  });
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
    toolPlan: plan.toolPlan ? cloneToolPlan(plan.toolPlan) : undefined,
  };
}

export function createChatStreamingRunStepFixture(
  message: ChatMessage,
  terminal: ChatStreamingResult | null,
): ChatStreamingRunStepFixture {
  return { message: cloneChatMessage(message), terminal };
}

function cloneToolPlan(plan: ChatStreamingToolPlanFixture): ChatStreamingToolPlanFixture {
  return {
    ...plan,
    requestUsage: { ...plan.requestUsage },
    tool: { ...plan.tool },
    inputFields: plan.inputFields.map((field) => ({ ...field })),
    approved: {
      ...plan.approved,
      usage: { ...plan.approved.usage },
      result: { ...plan.approved.result },
      events: plan.approved.events.map((event) => ({ ...event, usage: { ...event.usage } })),
    },
    rejected: {
      ...plan.rejected,
      usage: { ...plan.rejected.usage },
      result: { ...plan.rejected.result },
      events: plan.rejected.events.map((event) => ({ ...event, usage: { ...event.usage } })),
    },
  };
}

function requireLatestToolCall(message: ChatMessage) {
  const call = message.assistant?.toolCalls?.at(-1);
  if (!call) throw new Error('Assistant tool call is required');
  return call;
}

function replaceLatestToolCall(
  message: ChatMessage,
  call: NonNullable<ChatMessage['assistant']>['toolCalls'] extends infer _
    ? import('../../domain/chatTools').ChatToolCallSnapshot
    : never,
  assistant: NonNullable<ChatMessage['assistant']>,
): ChatMessage {
  const toolCalls = [...(assistant.toolCalls ?? [])];
  toolCalls[toolCalls.length - 1] = call;
  return {
    ...message,
    assistant: {
      ...assistant,
      toolCalls,
    },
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
