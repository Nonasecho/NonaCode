import type { ChatMessage } from './chatTranscript';

export type ChatToolCallStatus =
  | 'awaitingApproval'
  | 'approved'
  | 'rejected'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'cancelled';

export type ChatToolDecision = 'approve' | 'reject';
export type ChatToolResultKind = 'success' | 'error' | 'denied' | 'cancelled';

export interface ChatToolDefinition {
  id: string;
  label: string;
  description: string;
}

export interface ChatToolInputField {
  name: string;
  label: string;
  value: string;
  sensitive: boolean;
}

export interface ChatToolResult {
  kind: ChatToolResultKind;
  summary: string;
  output: string | null;
  error: string | null;
  durationMs: number;
}

export interface ChatToolCallSnapshot {
  id: string;
  assistantMessageId: string;
  runId: string;
  attempt: number;
  tool: ChatToolDefinition;
  inputFields: ChatToolInputField[];
  approvalReason: string;
  status: ChatToolCallStatus;
  requestedAt: string;
  decidedAt: string | null;
  startedAt: string | null;
  endedAt: string | null;
  result: ChatToolResult | null;
}

export interface ChatToolScopeInput {
  workspacePath: string;
  conversationId: string;
}

export interface ChatToolDecisionInput extends ChatToolScopeInput {
  assistantMessageId: string;
  runId: string;
  attempt: number;
  callId: string;
  decision: ChatToolDecision;
}

export interface ChatToolFollowInput extends ChatToolScopeInput {
  assistantMessageId: string;
}

export interface ChatToolScopeState extends ChatToolScopeInput {
  message: ChatMessage | null;
}

export interface ChatToolDecisionResult extends ChatToolScopeInput {
  message: ChatMessage;
}

export function chatToolScopeInput(
  workspacePath: string,
  conversationId: string,
): ChatToolScopeInput {
  return { workspacePath, conversationId };
}

export function chatToolDecisionInput(
  workspacePath: string,
  conversationId: string,
  assistantMessageId: string,
  runId: string,
  attempt: number,
  callId: string,
  decision: ChatToolDecision,
): ChatToolDecisionInput {
  return {
    workspacePath,
    conversationId,
    assistantMessageId,
    runId,
    attempt,
    callId,
    decision,
  };
}

export function chatToolFollowInput(
  workspacePath: string,
  conversationId: string,
  assistantMessageId: string,
): ChatToolFollowInput {
  return { workspacePath, conversationId, assistantMessageId };
}

export function cloneChatToolResult(result: ChatToolResult | null): ChatToolResult | null {
  return result ? { ...result } : null;
}

export function cloneChatToolCall(call: ChatToolCallSnapshot): ChatToolCallSnapshot {
  return {
    ...call,
    tool: { ...call.tool },
    inputFields: call.inputFields.map((field) => ({ ...field })),
    result: cloneChatToolResult(call.result),
  };
}

export function cloneChatToolCalls(
  calls: readonly ChatToolCallSnapshot[] | undefined,
): ChatToolCallSnapshot[] {
  return calls?.map(cloneChatToolCall) ?? [];
}

export function isActiveChatToolCallStatus(status: ChatToolCallStatus): boolean {
  return status === 'awaitingApproval' || status === 'approved' || status === 'running';
}

export function isTerminalChatToolCallStatus(status: ChatToolCallStatus): boolean {
  return status === 'rejected' || status === 'succeeded' || status === 'failed' || status === 'cancelled';
}

export function chatToolCallStatusLabel(status: ChatToolCallStatus): string {
  if (status === 'awaitingApproval') return '等待批准';
  if (status === 'approved') return '已批准';
  if (status === 'rejected') return '已拒绝';
  if (status === 'running') return '正在执行';
  if (status === 'succeeded') return '执行成功';
  if (status === 'failed') return '执行失败';
  return '已取消';
}

export type ChatToolCallTone = 'approval' | 'running' | 'danger' | 'neutral' | 'success';
export type ChatToolResultTone = 'danger' | 'neutral' | 'success';

export function chatToolCallPresentation(status: ChatToolCallStatus): {
  awaitingApproval: boolean;
  tone: ChatToolCallTone;
} {
  if (status === 'awaitingApproval') return { awaitingApproval: true, tone: 'approval' };
  if (status === 'approved' || status === 'running') return { awaitingApproval: false, tone: 'running' };
  if (status === 'failed') return { awaitingApproval: false, tone: 'danger' };
  if (status === 'rejected' || status === 'cancelled') return { awaitingApproval: false, tone: 'neutral' };
  return { awaitingApproval: false, tone: 'success' };
}

export function chatToolResultTone(kind: ChatToolResultKind): ChatToolResultTone {
  if (kind === 'error') return 'danger';
  if (kind === 'denied' || kind === 'cancelled') return 'neutral';
  return 'success';
}

export function chatToolCallsMatchOwner(
  calls: readonly ChatToolCallSnapshot[] | undefined,
  assistantMessageId: string,
  runId: string,
  attempt: number,
): boolean {
  const normalized = calls ?? [];
  const ids = new Set<string>();
  let activeCount = 0;
  for (const call of normalized) {
    if (
      ids.has(call.id) ||
      call.assistantMessageId !== assistantMessageId ||
      call.runId !== runId ||
      call.attempt !== attempt ||
      !chatToolCallIsValid(call)
    ) {
      return false;
    }
    ids.add(call.id);
    if (isActiveChatToolCallStatus(call.status)) activeCount += 1;
  }
  return activeCount <= 1;
}

export function chatToolCallsFollow(
  previousCalls: readonly ChatToolCallSnapshot[] | undefined,
  nextCalls: readonly ChatToolCallSnapshot[] | undefined,
): boolean {
  const previous = previousCalls ?? [];
  const next = nextCalls ?? [];
  if (next.length < previous.length) return false;
  for (let index = 0; index < previous.length; index += 1) {
    if (!chatToolCallFollows(previous[index], next[index])) return false;
  }
  return next.slice(previous.length).every((call) => call.status === 'awaitingApproval');
}

export function chatToolCallIsValid(call: ChatToolCallSnapshot): boolean {
  if (
    !call.id.trim() ||
    !call.assistantMessageId.trim() ||
    !call.runId.trim() ||
    !Number.isInteger(call.attempt) ||
    call.attempt < 1 ||
    !call.tool.id.trim() ||
    !call.tool.label.trim() ||
    !call.tool.description.trim() ||
    !call.approvalReason.trim() ||
    !call.requestedAt.trim() ||
    !call.inputFields.every((field) => field.name.trim() && field.label.trim())
  ) {
    return false;
  }

  const resultValid = call.result === null || (
    Number.isFinite(call.result.durationMs) &&
    call.result.durationMs >= 0 &&
    Boolean(call.result.summary.trim()) &&
    (call.result.kind === 'success'
      ? call.result.error === null
      : call.result.kind === 'error'
        ? Boolean(call.result.error)
        : call.result.error === null)
  );
  if (!resultValid) return false;

  if (call.status === 'awaitingApproval') {
    return call.decidedAt === null && call.startedAt === null && call.endedAt === null && call.result === null;
  }
  if (call.status === 'approved') {
    return call.decidedAt !== null && call.startedAt === null && call.endedAt === null && call.result === null;
  }
  if (call.status === 'rejected') {
    return call.decidedAt !== null && call.startedAt === null && call.endedAt !== null && call.result?.kind === 'denied';
  }
  if (call.status === 'running') {
    return call.decidedAt !== null && call.startedAt !== null && call.endedAt === null && call.result === null;
  }
  if (call.status === 'succeeded') {
    return call.decidedAt !== null && call.startedAt !== null && call.endedAt !== null && call.result?.kind === 'success';
  }
  if (call.status === 'failed') {
    return call.decidedAt !== null && call.startedAt !== null && call.endedAt !== null && call.result?.kind === 'error';
  }
  return call.endedAt !== null && call.result?.kind === 'cancelled';
}

function chatToolCallFollows(previous: ChatToolCallSnapshot, next: ChatToolCallSnapshot): boolean {
  if (!sameImmutableCallFields(previous, next) || !chatToolCallIsValid(next)) return false;
  if (previous.status === next.status) {
    return sameMutableCallFields(previous, next);
  }
  const allowed = previous.status === 'awaitingApproval'
    ? next.status === 'approved' || next.status === 'rejected' || next.status === 'cancelled'
    : previous.status === 'approved'
      ? next.status === 'running' || next.status === 'cancelled'
      : previous.status === 'running'
        ? next.status === 'succeeded' || next.status === 'failed' || next.status === 'cancelled'
        : false;
  return allowed;
}

function sameImmutableCallFields(previous: ChatToolCallSnapshot, next: ChatToolCallSnapshot): boolean {
  return previous.id === next.id &&
    previous.assistantMessageId === next.assistantMessageId &&
    previous.runId === next.runId &&
    previous.attempt === next.attempt &&
    previous.tool.id === next.tool.id &&
    previous.tool.label === next.tool.label &&
    previous.tool.description === next.tool.description &&
    previous.approvalReason === next.approvalReason &&
    previous.requestedAt === next.requestedAt &&
    previous.inputFields.length === next.inputFields.length &&
    previous.inputFields.every((field, index) => {
      const candidate = next.inputFields[index];
      return field.name === candidate.name &&
        field.label === candidate.label &&
        field.value === candidate.value &&
        field.sensitive === candidate.sensitive;
    });
}

function sameMutableCallFields(previous: ChatToolCallSnapshot, next: ChatToolCallSnapshot): boolean {
  return previous.decidedAt === next.decidedAt &&
    previous.startedAt === next.startedAt &&
    previous.endedAt === next.endedAt &&
    sameResult(previous.result, next.result);
}

function sameResult(previous: ChatToolResult | null, next: ChatToolResult | null): boolean {
  if (previous === null || next === null) return previous === next;
  return previous.kind === next.kind &&
    previous.summary === next.summary &&
    previous.output === next.output &&
    previous.error === next.error &&
    previous.durationMs === next.durationMs;
}
