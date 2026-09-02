export type ChatMessageRoleIpc = 'user' | 'assistant';

export interface ChatAssistantUsageIpcDto {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  elapsedMs: number;
}

export interface ChatRequestPayloadIpcDto {
  attempt?: number;
  turnIndex?: number;
  phase?: string;
  providerId?: string;
  modelId?: string;
  system: string | null;
  mode: string;
  tools: Array<{ name: string; description: string; hasSchema: boolean }>;
  messages: Array<{ role: string; contentExcerpt: string; toolCallCount: number }>;
  triggerExcerpt: string;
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
  modeId?: string;
  taskPolicy?: string;
  taskConstraint?: {
    requestedAction: string;
    reviewPolicy: string;
    writeAuthorization: string;
  };
  startModelId?: string;
  workPath?: string;
  phaseLog?: Array<{
    attempt: number;
    turnIndex: number;
    phase: string;
    providerId: string;
    modelId: string;
    routeSource: string;
    startedAt: string;
    endedAt: string | null;
    status: string;
    usage: ChatAssistantUsageIpcDto | null;
    workPath: string | null;
    reviewDepth: string | null;
    decisionSource: string | null;
    warningCode: string | null;
  }>;
  requestPayload?: ChatRequestPayloadIpcDto;
  stopReason?: string;
  usage: ChatAssistantUsageIpcDto | null;
  startedAt: string;
  updatedAt: string;
  endedAt: string | null;
  error: string | null;
  toolCalls?: ChatToolCallIpcDto[];
}

export interface ChatAttachmentIpcDto {
  sha256: string;
  name: string;
  mediaType: string;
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
  /** Image attachments carried by this user message (item 5b). */
  attachments?: ChatAttachmentIpcDto[];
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
