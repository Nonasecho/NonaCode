export type ChatMessageRoleIpc = 'user' | 'assistant';

export interface ChatAssistantUsageIpcDto {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  elapsedMs: number;
}

export interface ChatToolDefinitionIpcDto {
  id: string;
  label: string;
  description: string;
}

export interface ChatToolInputFieldIpcDto {
  name: string;
  label: string;
  value: string;
  sensitive: boolean;
}

export interface ChatToolResultIpcDto {
  kind: string;
  summary: string;
  output: string | null;
  error: string | null;
  durationMs: number;
}

export interface ChatToolCallIpcDto {
  id: string;
  assistantMessageId: string;
  runId: string;
  attempt: number;
  tool: ChatToolDefinitionIpcDto;
  inputFields: ChatToolInputFieldIpcDto[];
  approvalReason: string;
  status: string;
  requestedAt: string;
  decidedAt: string | null;
  startedAt: string | null;
  endedAt: string | null;
  result: ChatToolResultIpcDto | null;
}

export interface ChatAssistantSnapshotIpcDto {
  triggerMessageId: string;
  runId: string;
  attempt: number;
  status: string;
  thinking: string;
  modelId: string;
  modeId: string;
  usage: ChatAssistantUsageIpcDto | null;
  startedAt: string;
  updatedAt: string;
  endedAt: string | null;
  error: string | null;
  toolCalls?: ChatToolCallIpcDto[];
}

export interface ChatMessageIpcDto {
  id: string;
  workspacePath: string;
  conversationId: string;
  role: ChatMessageRoleIpc;
  content: string;
  createdAt: string;
  sequence: number;
  assistant?: ChatAssistantSnapshotIpcDto;
}

export interface ChatTranscriptPageIpcDto {
  workspacePath: string;
  conversationId: string;
  items: ChatMessageIpcDto[];
  olderCursor: string | null;
  total: number;
}

export interface ChatTranscriptListIpcArgs extends Record<string, unknown> {
  workspacePath: string;
  conversationId: string;
  cursor: string | null;
  limit: number | null;
}
