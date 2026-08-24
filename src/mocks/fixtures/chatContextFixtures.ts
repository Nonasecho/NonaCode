import type { ChatMessage } from '../../domain/chatTranscript';
import type {
  ChatContextBudget,
  ChatContextCheckpoint,
  ChatContextInjectionStatus,
  ChatContextScopeState,
  ChatContextSourceSnapshot,
  ChatContextStatus,
} from '../../domain/chatContext';
import { createChatContextBudget } from '../../domain/chatContext';

export const CHAT_CONTEXT_AUTOMATIC_PROMPT_FIXTURE = '演示 context 自动压缩与 checkpoint';
export const CHAT_CONTEXT_COMPACTION_DELAY_MS = 180;

export interface ChatContextFixtureProfile {
  maxTokens: number;
  reservedTokens: number;
  warningAtTokens: number;
  criticalAtTokens: number;
  systemTokens: number;
  checkpointTokens: number;
  attachmentTokens: number;
  memoryTokens: number;
  memoryStatus: ChatContextInjectionStatus;
  skillsTokens: number;
  skillsStatus: ChatContextInjectionStatus;
}

export interface ChatContextCheckpointContentFixture {
  summary: string;
  retainedFacts: string[];
}

export interface ChatContextCanonicalScopeFixture {
  workspacePath: string;
  conversationId: string;
  generation: number;
  automaticCompactionPending: boolean;
  activeCheckpoint: ChatContextCheckpoint | null;
  checkpoints: ChatContextCheckpoint[];
}

export function createChatContextProfileFixture(
  workspacePath: string,
  conversationId: string,
): ChatContextFixtureProfile {
  const primaryScope = workspacePath === '/mock/workspace' && conversationId === 'conversation-architecture';
  return {
    maxTokens: 8_192,
    reservedTokens: 1_024,
    warningAtTokens: 5_200,
    criticalAtTokens: 6_400,
    systemTokens: 720,
    checkpointTokens: 760,
    attachmentTokens: primaryScope ? 180 : 0,
    memoryTokens: primaryScope ? 360 : 0,
    memoryStatus: primaryScope ? 'included' : 'excluded',
    skillsTokens: 0,
    skillsStatus: primaryScope ? 'deferred' : 'excluded',
  };
}

export function createChatContextSourceFixture(
  profile: ChatContextFixtureProfile,
  historyTokens: number,
  checkpointActive: boolean,
): ChatContextSourceSnapshot[] {
  return [
    source('system', '系统指令', '当前 Agent 与安全约束', profile.systemTokens, 'included'),
    source('history', '可见历史', '当前 generation 使用的对话历史', historyTokens, 'included'),
    source(
      'checkpoint',
      'Checkpoint 摘要',
      '最近一次完成压缩后的摘要',
      checkpointActive ? profile.checkpointTokens : 0,
      checkpointActive ? 'included' : 'excluded',
    ),
    source(
      'attachments',
      '附件',
      'fixture-owned 附件上下文投影',
      profile.attachmentTokens,
      profile.attachmentTokens > 0 ? 'included' : 'excluded',
    ),
    source('memory', 'Memory', '当前会话的 Memory 注入投影', profile.memoryTokens, profile.memoryStatus),
    source('skills', 'Skills', '当前会话的 Skills 注入投影', profile.skillsTokens, profile.skillsStatus),
  ];
}

export function createChatContextBudgetFixture(
  profile: ChatContextFixtureProfile,
  sources: readonly ChatContextSourceSnapshot[],
  projectedQueuedTokens: number,
): ChatContextBudget {
  return createChatContextBudget({
    maxTokens: profile.maxTokens,
    usedTokens: sources.reduce((total, source) => total + source.tokens, 0),
    reservedTokens: profile.reservedTokens,
    warningAtTokens: profile.warningAtTokens,
    criticalAtTokens: profile.criticalAtTokens,
    projectedQueuedTokens,
  });
}

export function createChatContextScopeStateFixture(
  canonical: ChatContextCanonicalScopeFixture,
  status: ChatContextStatus,
  budget: ChatContextBudget,
  sources: readonly ChatContextSourceSnapshot[],
): ChatContextScopeState {
  return {
    workspacePath: canonical.workspacePath,
    conversationId: canonical.conversationId,
    generation: canonical.generation,
    status,
    automaticCompactionPending: canonical.automaticCompactionPending,
    budget: { ...budget },
    sources: sources.map((source) => ({ ...source })),
    activeCheckpoint: canonical.activeCheckpoint ? cloneCheckpoint(canonical.activeCheckpoint) : null,
    checkpoints: canonical.checkpoints.map(cloneCheckpoint),
    contextWindowKnown: true,
  };
}

export function createChatContextCanonicalScopeFixture(
  workspacePath: string,
  conversationId: string,
): ChatContextCanonicalScopeFixture {
  return {
    workspacePath,
    conversationId,
    generation: 1,
    automaticCompactionPending: false,
    activeCheckpoint: null,
    checkpoints: [],
  };
}

export function chatContextMessageTokensFixture(
  message: ChatMessage,
  triggerContent: string | null,
): number {
  if (message.role === 'user') {
    return message.content.trim() === CHAT_CONTEXT_AUTOMATIC_PROMPT_FIXTURE ? 360 : 240;
  }
  const exactAutomaticTerminal = triggerContent?.trim() === CHAT_CONTEXT_AUTOMATIC_PROMPT_FIXTURE &&
    message.assistant &&
    message.assistant.status !== 'stopped' &&
    (message.assistant.status === 'completed' || message.assistant.status === 'failed');
  const responseTokens = exactAutomaticTerminal ? 1_600 : 320;
  const toolTokens = (message.assistant?.toolCalls?.length ?? 0) > 0 ? 160 : 0;
  return responseTokens + toolTokens;
}

export function createChatContextCheckpointContentFixture(
  compactedThroughSequence: number,
): ChatContextCheckpointContentFixture {
  return {
    summary: `已将 generation 历史压缩到消息序列 ${compactedThroughSequence}，完整 transcript 保持不变。`,
    retainedFacts: [
      'Typed Mock contracts remain the UI boundary.',
      'Canonical messages stay searchable and keep their original sequence.',
      'Queue items remain FIFO and are not counted as used context before acceptance.',
    ],
  };
}

function source(
  kind: ChatContextSourceSnapshot['kind'],
  label: string,
  description: string,
  tokens: number,
  injectionStatus: ChatContextInjectionStatus,
): ChatContextSourceSnapshot {
  return { kind, label, description, tokens, injectionStatus };
}

function cloneCheckpoint(checkpoint: ChatContextCheckpoint): ChatContextCheckpoint {
  return {
    ...checkpoint,
    retainedFacts: [...checkpoint.retainedFacts],
    sources: checkpoint.sources.map((sourceValue) => ({ ...sourceValue })),
  };
}
