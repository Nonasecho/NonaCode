import type { MemoryEditableDraft } from '../../domain/memory';
import {
  cloneMemoryOrganizerRunDetail,
  cloneMemoryOrganizerSettings,
  emptyMemoryOrganizerActionCounts,
  memoryOrganizerRunDetailValidationError,
  memoryOrganizerSettingsValidationError,
  type MemoryOrganizerActionCounts,
  type MemoryOrganizerDecision,
  type MemoryOrganizerRunDetail,
  type MemoryOrganizerSettings,
  type MemoryQuotaScopeKey,
} from '../../domain/memoryOrganizer';

export interface MemoryOrganizerArchivedCount extends MemoryQuotaScopeKey {
  count: number;
}

export interface MemoryOrganizerFixtureState {
  settings: MemoryOrganizerSettings;
  historyRevision: number;
  runs: MemoryOrganizerRunDetail[];
  archivedCounts: MemoryOrganizerArchivedCount[];
}

const defaultSettings: MemoryOrganizerSettings = {
  revision: 3,
  enabled: true,
  model: {
    id: 'claude-sonnet',
    providerId: 'anthropic',
    label: 'Claude Sonnet',
  },
  frequency: 'weekly',
  localTime: '09:30',
  weekday: 1,
  targetScope: 'all',
  mode: 'standard',
  nextRunAt: '2026-07-27T09:30:00.000Z',
};

const historicalSettings: MemoryOrganizerSettings = {
  ...defaultSettings,
  revision: 2,
  nextRunAt: '2026-07-20T09:30:00.000Z',
};

const mergeTargetDraft: MemoryEditableDraft = {
  description: 'Keep the Memory browser and Organizer behind independent typed frontend services.',
  body: 'Browse, ordinary mutations, and organization share canonical Mock state while remaining separate replaceable ports.',
  confidence: 'high',
  sourceQuote: 'Feature UI -> Feature Hook/Controller -> API Interface -> Mock/Tauri Adapter.',
  reasoning: 'The merged entry preserves the durable boundary and removes the historical component-state draft.',
  aliases: ['y01 memory browser', 'typed memory surface', 'organizer boundary'],
  relations: [],
};

const scheduledDecisions: MemoryOrganizerDecision[] = [
  {
    id: 'decision:scheduled:keep-response-style',
    action: 'keep',
    risk: 'protected',
    reason: 'Stable global preference with current evidence.',
    affectedSlugs: ['response-style-preference'],
    sources: [{
      id: 'memory:response-style-preference',
      slug: 'response-style-preference',
      expectedRevision: 1,
    }],
    target: null,
    targetDraft: null,
    eligible: false,
    defaultSelected: false,
    requiresAcknowledgement: false,
    acknowledgementText: null,
    applyState: 'not-applicable',
  },
  {
    id: 'decision:scheduled:merge-browser-draft',
    action: 'merge-into',
    risk: 'low',
    reason: 'The historical draft is fully represented by the typed browser boundary.',
    affectedSlugs: ['untyped-memory-draft', 'mock-first-memory-browser'],
    sources: [{
      id: 'memory:untyped-memory-draft',
      slug: 'untyped-memory-draft',
      expectedRevision: 1,
    }],
    target: {
      id: 'memory:mock-first-memory-browser',
      slug: 'mock-first-memory-browser',
      expectedRevision: 1,
    },
    targetDraft: mergeTargetDraft,
    eligible: true,
    defaultSelected: true,
    requiresAcknowledgement: false,
    acknowledgementText: null,
    applyState: 'applied',
  },
  {
    id: 'decision:scheduled:delete-search-parity',
    action: 'delete',
    risk: 'high',
    reason: 'The rejected production parity assumption conflicts with the deterministic Mock contract.',
    affectedSlugs: ['production-search-parity'],
    sources: [{
      id: 'memory:production-search-parity',
      slug: 'production-search-parity',
      expectedRevision: 1,
    }],
    target: null,
    targetDraft: null,
    eligible: true,
    defaultSelected: false,
    requiresAcknowledgement: true,
    acknowledgementText: 'Delete the rejected production-search-parity entry.',
    applyState: 'pending',
  },
  {
    id: 'decision:scheduled:review-chinese-search',
    action: 'mark-review',
    risk: 'medium',
    reason: 'The multilingual guidance should be reviewed before consolidation.',
    affectedSlugs: ['chinese-search-notes'],
    sources: [{
      id: 'memory:chinese-search-notes',
      slug: 'chinese-search-notes',
      expectedRevision: 1,
    }],
    target: null,
    targetDraft: null,
    eligible: true,
    defaultSelected: false,
    requiresAcknowledgement: false,
    acknowledgementText: null,
    applyState: 'pending',
  },
  {
    id: 'decision:scheduled:rewrite-content-source',
    action: 'rewrite-hint',
    risk: 'protected',
    reason: 'Preserve the decision but tighten its evidence wording in a future authored edit.',
    affectedSlugs: ['content-truth-source'],
    sources: [{
      id: 'memory:content-truth-source',
      slug: 'content-truth-source',
      expectedRevision: 1,
    }],
    target: null,
    targetDraft: null,
    eligible: false,
    defaultSelected: false,
    requiresAcknowledgement: false,
    acknowledgementText: null,
    applyState: 'not-applicable',
  },
];

const scheduledRun = createRun({
  id: 'organizer-run:scheduled:001',
  revision: 2,
  trigger: 'scheduled',
  status: 'completed',
  phase: 'completed',
  targetScope: 'all',
  workspacePath: '/mock/workspace',
  mode: 'standard',
  model: historicalSettings.model!,
  startedAt: '2026-07-20T09:30:00.000Z',
  completedAt: '2026-07-20T09:30:04.000Z',
  catalogRevision: 1,
  inputCount: 8,
  finalCount: 7,
  clusterCount: 3,
  compressionRatio: 0.875,
  tokenUsage: { input: 1_600, output: 420, total: 2_020 },
  quotaHeadroomAtStart: 493,
  settings: historicalSettings,
  reviewNotes: [
    'One protected preference was retained without mutation.',
    'Destructive suggestions remain reviewable after the scheduled report.',
  ],
  rejectionBuckets: [{
    code: 'protected-entry',
    label: 'Protected Memory',
    count: 1,
    details: ['response-style-preference was retained by policy.'],
  }],
  decisions: scheduledDecisions,
});

const failedRun = createRun({
  id: 'organizer-run:manual:failed-001',
  revision: 1,
  trigger: 'manual',
  status: 'failed',
  phase: 'failed',
  targetScope: 'current-project',
  workspacePath: '/mock/workspace',
  mode: 'conservative',
  model: {
    id: 'gpt-5-codex',
    providerId: 'openai',
    label: 'GPT-5 Codex',
  },
  startedAt: '2026-07-21T14:00:00.000Z',
  completedAt: '2026-07-21T14:00:01.000Z',
  catalogRevision: 1,
  inputCount: 0,
  finalCount: 0,
  clusterCount: 0,
  compressionRatio: 0,
  tokenUsage: { input: 0, output: 0, total: 0 },
  quotaHeadroomAtStart: 494,
  failureMessage: 'The deterministic Mock run was interrupted before scan completion.',
  settings: {
    ...historicalSettings,
    enabled: false,
    model: {
      id: 'gpt-5-codex',
      providerId: 'openai',
      label: 'GPT-5 Codex',
    },
    frequency: 'none',
    weekday: null,
    targetScope: 'current-project',
    mode: 'conservative',
    nextRunAt: null,
  },
  reviewNotes: [],
  rejectionBuckets: [],
  decisions: [],
});

const organizerFixture: MemoryOrganizerFixtureState = {
  settings: defaultSettings,
  historyRevision: 3,
  runs: [failedRun, scheduledRun],
  archivedCounts: [
    { scope: 'global', workspacePath: null, count: 2 },
    { scope: 'project', workspacePath: '/mock/workspace', count: 1 },
  ],
};

export function createMemoryOrganizerFixtures(): MemoryOrganizerFixtureState {
  return {
    settings: cloneMemoryOrganizerSettings(organizerFixture.settings),
    historyRevision: organizerFixture.historyRevision,
    runs: organizerFixture.runs.map(cloneMemoryOrganizerRunDetail),
    archivedCounts: organizerFixture.archivedCounts.map((entry) => ({ ...entry })),
  };
}

function createRun(
  input: Omit<MemoryOrganizerRunDetail,
    | 'actionCounts'
    | 'reviewNoteCount'
    | 'rejectionCount'
    | 'appliedDecisionCount'
    | 'totalDecisionCount'
    | 'failureMessage'>
    & Partial<Pick<MemoryOrganizerRunDetail, 'failureMessage'>>,
): MemoryOrganizerRunDetail {
  const actionCounts: MemoryOrganizerActionCounts = emptyMemoryOrganizerActionCounts();
  input.decisions.forEach((decision) => { actionCounts[decision.action] += 1; });
  const run: MemoryOrganizerRunDetail = {
    ...input,
    failureMessage: input.failureMessage ?? null,
    actionCounts,
    reviewNoteCount: input.reviewNotes.length,
    rejectionCount: input.rejectionBuckets.reduce((total, bucket) => total + bucket.count, 0),
    appliedDecisionCount: input.decisions.filter((decision) => decision.applyState === 'applied').length,
    totalDecisionCount: input.decisions.length,
  };
  const settingsError = memoryOrganizerSettingsValidationError(run.settings);
  if (settingsError) throw new Error(settingsError);
  const runError = memoryOrganizerRunDetailValidationError(run);
  if (runError) throw new Error(runError);
  return run;
}
