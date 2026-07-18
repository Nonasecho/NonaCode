import type { ChatComposerModeId } from './chatComposer';
import type { ChatMessage } from './chatTranscript';
import { cloneChatToolCalls, type ChatToolCallSnapshot } from './chatTools';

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

export interface ChatAssistantResponseSnapshot {
  triggerMessageId: string;
  runId: string;
  attempt: number;
  status: ChatAssistantResponseStatus;
  thinking: string;
  modelId: string;
  modeId: ChatComposerModeId;
  usage: ChatAssistantUsage | null;
  startedAt: string;
  updatedAt: string;
  endedAt: string | null;
  error: string | null;
  toolCalls?: ChatToolCallSnapshot[];
}

export interface StartChatResponseInput {
  workspacePath: string;
  conversationId: string;
  triggerMessageId: string;
  modelId: string;
  modeId: ChatComposerModeId;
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
  modeId: ChatComposerModeId,
): StartChatResponseInput {
  return { workspacePath, conversationId, triggerMessageId, modelId, modeId };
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

export function chatAssistantStatusLabel(status: ChatAssistantResponseStatus): string {
  if (status === 'pending') return '等待响应';
  if (status === 'thinking') return '正在思考';
  if (status === 'streaming') return '正在生成';
  if (status === 'awaitingApproval') return '等待工具批准';
  if (status === 'toolRunning') return '工具执行中';
  if (status === 'completed') return '响应完成';
  if (status === 'stopped') return '已停止';
  return '响应失败';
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

export function cloneChatAssistantResponse(
  response: ChatAssistantResponseSnapshot | undefined,
): ChatAssistantResponseSnapshot | undefined {
  return response ? {
    ...response,
    usage: cloneChatAssistantUsage(response.usage),
    toolCalls: cloneChatToolCalls(response.toolCalls),
  } : undefined;
}
