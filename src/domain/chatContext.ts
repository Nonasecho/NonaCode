import type { ChatComposerScopeInput } from './chatComposer';
import type { ChatMessage } from './chatTranscript';

export type ChatContextStatus = 'healthy' | 'warning' | 'critical' | 'compacting' | 'failed';
export type ChatContextSourceKind =
  | 'system'
  | 'history'
  | 'checkpoint'
  | 'attachments'
  | 'memory'
  | 'skills';
export type ChatContextInjectionStatus = 'included' | 'deferred' | 'excluded';
export type ChatContextCompactionTrigger = 'manual' | 'automatic';
export type ChatContextCheckpointStatus = 'compacting' | 'completed' | 'failed';
export type ChatContextCompactionUpdateKind = 'started' | 'completed' | 'failed';

export const CHAT_CONTEXT_SOURCE_ORDER: readonly ChatContextSourceKind[] = [
  'system',
  'history',
  'checkpoint',
  'attachments',
  'memory',
  'skills',
];

export interface ChatContextBudget {
  maxTokens: number;
  usedTokens: number;
  remainingTokens: number;
  reservedTokens: number;
  warningAtTokens: number;
  criticalAtTokens: number;
  projectedQueuedTokens: number;
}

export interface ChatContextSourceSnapshot {
  kind: ChatContextSourceKind;
  label: string;
  description: string;
  tokens: number;
  injectionStatus: ChatContextInjectionStatus;
}

export interface ChatContextCheckpoint {
  id: string;
  generation: number;
  trigger: ChatContextCompactionTrigger;
  status: ChatContextCheckpointStatus;
  compactedThroughSequence: number;
  beforeTokens: number;
  afterTokens: number | null;
  summary: string;
  retainedFacts: string[];
  sources: ChatContextSourceSnapshot[];
  startedAt: string;
  endedAt: string | null;
  error: string | null;
}

export interface ChatContextScopeState extends ChatComposerScopeInput {
  generation: number;
  status: ChatContextStatus;
  automaticCompactionPending: boolean;
  budget: ChatContextBudget;
  sources: ChatContextSourceSnapshot[];
  activeCheckpoint: ChatContextCheckpoint | null;
  checkpoints: ChatContextCheckpoint[];
  /**
   * `budget.maxTokens` 是否来自模型配置的真实上下文窗口。`false` 表示
   * 模型未设置 contextWindow，上限是回退估算值（UI 需标注为约数）。
   * 缺省视为 true，兼容旧 payload。
   */
  contextWindowKnown?: boolean;
}

export interface ChatContextCompactionInput extends ChatComposerScopeInput {
  trigger: ChatContextCompactionTrigger;
}

export interface ChatContextCompactionUpdate {
  kind: ChatContextCompactionUpdateKind;
  state: ChatContextScopeState;
  checkpoint: ChatContextCheckpoint;
}

export interface ChatContextCompactionResult extends ChatComposerScopeInput {
  state: ChatContextScopeState;
  checkpoint: ChatContextCheckpoint;
}

export type ChatContextCompactionListener = (update: ChatContextCompactionUpdate) => void;

export type ChatContextTranscriptEntry =
  | { kind: 'message'; message: ChatMessage }
  | { kind: 'checkpoint'; checkpoint: ChatContextCheckpoint };

export function chatContextCompactionInput(
  workspacePath: string,
  conversationId: string,
  trigger: ChatContextCompactionTrigger,
): ChatContextCompactionInput {
  return { workspacePath, conversationId, trigger };
}

export function createChatContextBudget(input: Omit<ChatContextBudget, 'remainingTokens'>): ChatContextBudget {
  return {
    ...input,
    remainingTokens: Math.max(0, input.maxTokens - input.usedTokens - input.reservedTokens),
  };
}

export function deriveChatContextStatus(budget: ChatContextBudget): Exclude<ChatContextStatus, 'compacting' | 'failed'> {
  if (budget.usedTokens >= budget.criticalAtTokens) return 'critical';
  if (budget.usedTokens >= budget.warningAtTokens) return 'warning';
  return 'healthy';
}

export function cloneChatContextSource(source: ChatContextSourceSnapshot): ChatContextSourceSnapshot {
  return { ...source };
}

export function cloneChatContextBudget(budget: ChatContextBudget): ChatContextBudget {
  return { ...budget };
}

export function cloneChatContextCheckpoint(checkpoint: ChatContextCheckpoint): ChatContextCheckpoint {
  return {
    ...checkpoint,
    retainedFacts: [...checkpoint.retainedFacts],
    sources: checkpoint.sources.map(cloneChatContextSource),
  };
}

export function cloneChatContextScopeState(state: ChatContextScopeState): ChatContextScopeState {
  return {
    ...state,
    budget: cloneChatContextBudget(state.budget),
    sources: state.sources.map(cloneChatContextSource),
    activeCheckpoint: state.activeCheckpoint ? cloneChatContextCheckpoint(state.activeCheckpoint) : null,
    checkpoints: state.checkpoints.map(cloneChatContextCheckpoint),
  };
}

export function cloneChatContextCompactionResult(
  result: ChatContextCompactionResult,
): ChatContextCompactionResult {
  return {
    ...result,
    state: cloneChatContextScopeState(result.state),
    checkpoint: cloneChatContextCheckpoint(result.checkpoint),
  };
}

export function chatContextBudgetIsValid(budget: ChatContextBudget): boolean {
  return nonNegativeInteger(budget.maxTokens) && budget.maxTokens > 0 &&
    nonNegativeInteger(budget.usedTokens) &&
    nonNegativeInteger(budget.remainingTokens) &&
    nonNegativeInteger(budget.reservedTokens) &&
    nonNegativeInteger(budget.warningAtTokens) &&
    nonNegativeInteger(budget.criticalAtTokens) &&
    nonNegativeInteger(budget.projectedQueuedTokens) &&
    budget.warningAtTokens < budget.criticalAtTokens &&
    budget.criticalAtTokens <= budget.maxTokens &&
    budget.reservedTokens <= budget.maxTokens &&
    budget.remainingTokens === Math.max(0, budget.maxTokens - budget.usedTokens - budget.reservedTokens);
}

export function chatContextSourcesAreValid(sources: readonly ChatContextSourceSnapshot[]): boolean {
  return sources.length === CHAT_CONTEXT_SOURCE_ORDER.length && sources.every((source, index) => (
    source.kind === CHAT_CONTEXT_SOURCE_ORDER[index] &&
    Boolean(source.label.trim()) &&
    Boolean(source.description.trim()) &&
    nonNegativeInteger(source.tokens) &&
    (source.injectionStatus === 'included' || source.tokens === 0)
  ));
}

export function chatContextCheckpointIsValid(checkpoint: ChatContextCheckpoint): boolean {
  const terminal = checkpoint.status === 'completed' || checkpoint.status === 'failed';
  const completed = checkpoint.status === 'completed';
  return Boolean(checkpoint.id.trim()) &&
    Number.isInteger(checkpoint.generation) && checkpoint.generation > 1 &&
    nonNegativeInteger(checkpoint.compactedThroughSequence) &&
    nonNegativeInteger(checkpoint.beforeTokens) &&
    (completed ? nonNegativeInteger(checkpoint.afterTokens) : checkpoint.afterTokens === null) &&
    (completed ? Boolean(checkpoint.summary.trim()) : checkpoint.summary.length === 0) &&
    checkpoint.retainedFacts.every((fact) => Boolean(fact.trim())) &&
    chatContextSourcesAreValid(checkpoint.sources) &&
    Boolean(checkpoint.startedAt.trim()) &&
    (terminal ? Boolean(checkpoint.endedAt?.trim()) : checkpoint.endedAt === null) &&
    (checkpoint.status === 'failed' ? Boolean(checkpoint.error?.trim()) : checkpoint.error === null);
}

export function chatContextStateIsValid(state: ChatContextScopeState): boolean {
  if (
    !state.workspacePath.trim() ||
    !state.conversationId.trim() ||
    !Number.isInteger(state.generation) ||
    state.generation < 1 ||
    !chatContextBudgetIsValid(state.budget) ||
    !chatContextSourcesAreValid(state.sources) ||
    state.budget.usedTokens !== state.sources.reduce((total, source) => total + source.tokens, 0) ||
    !state.checkpoints.every(chatContextCheckpointIsValid)
  ) {
    return false;
  }
  const ids = new Set(state.checkpoints.map((checkpoint) => checkpoint.id));
  if (ids.size !== state.checkpoints.length) return false;
  let completedGeneration = 1;
  for (const checkpoint of state.checkpoints) {
    if (checkpoint.status === 'compacting') return false;
    if (checkpoint.status === 'completed') {
      if (checkpoint.generation !== completedGeneration + 1) return false;
      completedGeneration = checkpoint.generation;
    } else if (checkpoint.generation !== completedGeneration + 1) {
      return false;
    }
  }
  if (completedGeneration !== state.generation) return false;
  if (state.activeCheckpoint) {
    if (!chatContextCheckpointIsValid(state.activeCheckpoint)) return false;
    if (state.activeCheckpoint.status !== 'compacting') {
      const latest = state.checkpoints.at(-1);
      if (!latest || !sameChatContextCheckpoint(latest, state.activeCheckpoint)) return false;
    } else if (state.activeCheckpoint.generation !== state.generation + 1) {
      return false;
    }
  }
  if (state.status === 'compacting') return state.activeCheckpoint?.status === 'compacting';
  if (state.status === 'failed') return state.activeCheckpoint?.status === 'failed';
  return state.status === deriveChatContextStatus(state.budget);
}

export function chatContextStateFollows(
  previous: ChatContextScopeState,
  next: ChatContextScopeState,
): boolean {
  if (
    previous.workspacePath !== next.workspacePath ||
    previous.conversationId !== next.conversationId ||
    next.generation < previous.generation ||
    next.generation > previous.generation + 1
  ) {
    return false;
  }
  const nextById = new Map(next.checkpoints.map((checkpoint) => [checkpoint.id, checkpoint]));
  for (const checkpoint of previous.checkpoints) {
    const candidate = nextById.get(checkpoint.id);
    if (!candidate || !sameChatContextCheckpoint(checkpoint, candidate)) return false;
  }
  if (next.generation === previous.generation + 1) {
    const completed = next.checkpoints.find((checkpoint) => checkpoint.generation === next.generation && checkpoint.status === 'completed');
    if (!completed) return false;
  }
  if (
    previous.activeCheckpoint?.status === 'completed' &&
    next.activeCheckpoint?.id === previous.activeCheckpoint.id &&
    !sameChatContextCheckpoint(previous.activeCheckpoint, next.activeCheckpoint)
  ) {
    return false;
  }
  return true;
}

export function chatContextStatusKey(status: ChatContextStatus): string {
  if (status === 'warning') return 'chat.context.status.nearLimit';
  if (status === 'critical') return 'chat.context.status.compactionRequired';
  return `chat.context.status.${status === 'healthy' ? 'healthy' : status}`;
}

export function chatContextInjectionStatusKey(status: ChatContextInjectionStatus): string {
  if (status === 'included') return 'chat.context.injection.included';
  if (status === 'deferred') return 'chat.context.injection.deferred';
  return 'chat.context.injection.excluded';
}

export function chatContextStateIsCompacting(state: ChatContextScopeState): boolean {
  return state.status === 'compacting';
}

export function chatContextStateHasFailed(state: ChatContextScopeState): boolean {
  return state.status === 'failed';
}

export function chatContextStateBlocksInteraction(state: ChatContextScopeState): boolean {
  return state.automaticCompactionPending || chatContextStateIsCompacting(state) || chatContextStateHasFailed(state);
}

export function chatContextStateIsReady(state: ChatContextScopeState): boolean {
  return !chatContextStateBlocksInteraction(state);
}

export function chatContextCheckpointIsCompleted(checkpoint: ChatContextCheckpoint): boolean {
  return checkpoint.status === 'completed';
}

export function projectChatContextTranscriptEntries(
  messages: readonly ChatMessage[],
  checkpoints: readonly ChatContextCheckpoint[],
): ChatContextTranscriptEntry[] {
  const completedByBoundary = new Map<number, ChatContextCheckpoint[]>();
  for (const checkpoint of checkpoints) {
    if (!chatContextCheckpointIsCompleted(checkpoint)) continue;
    const list = completedByBoundary.get(checkpoint.compactedThroughSequence) ?? [];
    list.push(checkpoint);
    completedByBoundary.set(checkpoint.compactedThroughSequence, list);
  }
  const entries: ChatContextTranscriptEntry[] = [];
  for (const message of messages) {
    entries.push({ kind: 'message', message });
    const markers = completedByBoundary.get(message.sequence) ?? [];
    for (const checkpoint of markers.sort((left, right) => left.generation - right.generation)) {
      entries.push({ kind: 'checkpoint', checkpoint });
    }
  }
  return entries;
}

function sameChatContextCheckpoint(left: ChatContextCheckpoint, right: ChatContextCheckpoint): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function nonNegativeInteger(value: number | null): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}
