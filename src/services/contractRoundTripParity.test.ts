import { invoke } from '@tauri-apps/api/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CronTaskActionIpcDto, CronTaskSnapshotIpcDto } from '../adapters/tauri/ipc/cronTask';
import type {
  ExecutionPolicySnapshotIpcDto,
  ExecutionPolicyStageIpcDto,
} from '../adapters/tauri/ipc/executionPolicy';
import type { McpHubBrowseResultIpcDto, McpHubCatalogEntryIpcDto } from '../adapters/tauri/ipc/mcpHub';
import type {
  MemoryEditableDraftIpcDto,
  MemoryOrganizerActionCountsIpcDto,
  MemoryOrganizerDecisionIpcDto,
  MemoryOrganizerEntryRefIpcDto,
  MemoryOrganizerHistorySnapshotIpcDto,
  MemoryOrganizerRunDetailIpcDto,
  MemoryOrganizerRunSummaryIpcDto,
  MemoryOrganizerSettingsIpcDto,
} from '../adapters/tauri/ipc/memoryOrganizer';
import type {
  SkillLibraryItemIpcDto,
  SkillLibraryPreviewIpcDto,
  SkillLibrarySnapshotIpcDto,
} from '../adapters/tauri/ipc/skillLibrary';
import { mapCronTaskSnapshotIpc } from '../adapters/tauri/mappers/cronTaskMapper';
import { mapExecutionPolicySnapshotIpc } from '../adapters/tauri/mappers/executionPolicyMapper';
import { mapMcpHubBrowseResultIpc, mapMcpHubInstallResultIpc } from '../adapters/tauri/mappers/mcpHubMapper';
import {
  mapMemoryOrganizerHistorySnapshotIpc,
  mapMemoryOrganizerRunDetailIpc,
  mapMemoryOrganizerSettingsIpc,
} from '../adapters/tauri/mappers/memoryOrganizerMapper';
import { mapSkillLibraryPreviewIpc, mapSkillLibrarySnapshotIpc } from '../adapters/tauri/mappers/skillLibraryMapper';
import type { CronTaskAction, CronTaskSnapshot } from '../domain/cronTask';
import type { MemoryEditableDraft } from '../domain/memory';
import type {
  MemoryOrganizerActionCounts,
  MemoryOrganizerDecision,
  MemoryOrganizerEntryRef,
  MemoryOrganizerHistorySnapshot,
  MemoryOrganizerRunDetail,
  MemoryOrganizerRunSummary,
  MemoryOrganizerSettings,
} from '../domain/memoryOrganizer';
import type { McpHubBrowseResult, McpHubCatalogEntry } from '../domain/mcpHub';
import type { ExecutionPolicySnapshot } from '../domain/executionPolicy';
import type { SkillLibraryItem, SkillLibraryPreview, SkillLibrarySnapshot } from '../domain/skillLibrary';
import { createCronTaskFixture } from '../mocks/fixtures/cronTaskFixtures';
import { createMcpHubFixture } from '../mocks/fixtures/mcpHubFixtures';
import { createMemoryOrganizerFixtures } from '../mocks/fixtures/memoryOrganizerFixtures';
import { createSkillLibraryFixture } from '../mocks/fixtures/skillLibraryFixtures';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { ScenarioRuntime } from '../mocks/scenarioRuntime';
import { MockAgentSettingsStore } from '../mocks/MockAgentSettingsStore';
import { MockExecutionCoordinationStore } from '../mocks/MockExecutionCoordinationStore';
import { MockProviderModelStore } from '../mocks/MockProviderModelStore';
import { MockStageWorkflowStore } from '../mocks/MockStageWorkflowStore';
import { MockCronTaskService } from './MockCronTaskService';
import { MockExecutionCoordinationService } from './MockExecutionCoordinationService';
import { MockMcpHubService } from './MockMcpHubService';
import { MockMemoryOrganizerService } from './MockMemoryOrganizerService';
import { MockSkillLibraryService } from './MockSkillLibraryService';
import { TauriCronTaskService } from './TauriCronTaskService';
import { TauriExecutionPolicyService } from './TauriExecutionPolicyService';
import { TauriMcpHubService } from './TauriMcpHubService';
import { TauriMemoryOrganizerService } from './TauriMemoryOrganizerService';
import { TauriSkillLibraryService } from './TauriSkillLibraryService';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);

type RuntimeStub = ScenarioRuntimeLike & {
  logEvent: ReturnType<typeof vi.fn>;
  maybeThrow: ReturnType<typeof vi.fn>;
  delay: ReturnType<typeof vi.fn>;
};

/**
 * The clock is pinned to the Cron task fixture reference date so the Mock's
 * derived next-run values equal the fixture literals instead of following the
 * wall clock; a moving clock would make the round trip flap for reasons that
 * have nothing to do with the IPC contract.
 */
const FIXTURE_NOW = new Date('2026-07-18T00:00:00.000Z');

function createRuntime(): RuntimeStub {
  const stub = {
    now: () => FIXTURE_NOW.getTime(),
    isoNow: () => FIXTURE_NOW.toISOString(),
    nextId: (prefix: string) => `${prefix}-1`,
    delay: vi.fn(async () => undefined),
    reset: vi.fn(),
    step: vi.fn(),
    injectError: vi.fn(),
    clearError: vi.fn(),
    maybeThrow: vi.fn(),
    logEvent: vi.fn(),
    getEvents: vi.fn(() => []),
  };
  return stub as unknown as RuntimeStub;
}

/*
 * The converters below are written locally on purpose, exactly like
 * `toHealthStatusIpcDto()` in healthServiceParity.test.ts: they are an
 * independent, hand-written statement of the wire field names each Rust command
 * serialises. Unlike `health_check` (snake_case), the four commands covered here
 * serialise camelCase, which is what the production mappers actually read.
 *
 * If the domain type or the mapper gains or renames a field, the payload built
 * here no longer satisfies the production mapper (or no longer deep-equals the
 * fixture) and the round trip fails — that drift is the whole point of this
 * guard, because the Mock fixture and the Tauri mapper are maintained
 * independently and would otherwise only disagree at runtime in the desktop
 * build.
 */

function toSkillLibraryItemIpc(item: SkillLibraryItem): SkillLibraryItemIpcDto {
  return {
    id: item.id,
    revision: item.revision,
    sortOrder: item.sortOrder,
    name: item.name,
    description: item.description,
    version: item.version,
    source: item.source,
    enablementPolicy: item.enablementPolicy,
    enabled: item.enabled,
    health: item.health,
    healthDetail: item.healthDetail,
    tags: [...item.tags],
    installedAt: item.installedAt,
    updatedAt: item.updatedAt,
    checkedAt: item.checkedAt,
  };
}

function toSkillLibrarySnapshotIpc(snapshot: SkillLibrarySnapshot): SkillLibrarySnapshotIpcDto {
  return {
    catalogRevision: snapshot.catalogRevision,
    capabilities: { ...snapshot.capabilities },
    skills: snapshot.skills.map(toSkillLibraryItemIpc),
  };
}

function toSkillLibraryPreviewIpc(preview: SkillLibraryPreview): SkillLibraryPreviewIpcDto {
  return {
    skillId: preview.skillId,
    skillRevision: preview.skillRevision,
    name: preview.name,
    description: preview.description,
    version: preview.version,
    markdown: preview.markdown,
  };
}

function toMemoryOrganizerSettingsIpc(
  settings: MemoryOrganizerSettings,
): MemoryOrganizerSettingsIpcDto {
  return {
    enabled: settings.enabled,
    model: settings.model === null ? null : { ...settings.model },
    frequency: settings.frequency,
    localTime: settings.localTime,
    weekday: settings.weekday,
    targetScope: settings.targetScope,
    mode: settings.mode,
    revision: settings.revision,
    nextRunAt: settings.nextRunAt,
  };
}

function toMemoryOrganizerEntryRefIpc(ref: MemoryOrganizerEntryRef): MemoryOrganizerEntryRefIpcDto {
  return {
    id: ref.id,
    slug: ref.slug,
    expectedRevision: ref.expectedRevision,
  };
}

function toMemoryEditableDraftIpc(draft: MemoryEditableDraft): MemoryEditableDraftIpcDto {
  return {
    description: draft.description,
    body: draft.body,
    confidence: draft.confidence,
    sourceQuote: draft.sourceQuote,
    reasoning: draft.reasoning,
    aliases: [...draft.aliases],
    relations: draft.relations.map((relation) => ({
      kind: relation.kind,
      targetSlug: relation.targetSlug,
    })),
  };
}

function toMemoryOrganizerActionCountsIpc(
  counts: MemoryOrganizerActionCounts,
): MemoryOrganizerActionCountsIpcDto {
  return {
    keep: counts.keep,
    'merge-into': counts['merge-into'],
    delete: counts.delete,
    'mark-review': counts['mark-review'],
    'rewrite-hint': counts['rewrite-hint'],
  };
}

function toMemoryOrganizerDecisionIpc(
  decision: MemoryOrganizerDecision,
): MemoryOrganizerDecisionIpcDto {
  return {
    id: decision.id,
    action: decision.action,
    risk: decision.risk,
    reason: decision.reason,
    affectedSlugs: [...decision.affectedSlugs],
    sources: decision.sources.map(toMemoryOrganizerEntryRefIpc),
    target: decision.target === null ? null : toMemoryOrganizerEntryRefIpc(decision.target),
    targetDraft:
      decision.targetDraft === null ? null : toMemoryEditableDraftIpc(decision.targetDraft),
    eligible: decision.eligible,
    defaultSelected: decision.defaultSelected,
    requiresAcknowledgement: decision.requiresAcknowledgement,
    acknowledgementText: decision.acknowledgementText,
    applyState: decision.applyState,
  };
}

function toMemoryOrganizerRunSummaryIpc(
  run: MemoryOrganizerRunSummary,
): MemoryOrganizerRunSummaryIpcDto {
  return {
    id: run.id,
    revision: run.revision,
    trigger: run.trigger,
    status: run.status,
    phase: run.phase,
    targetScope: run.targetScope,
    workspacePath: run.workspacePath,
    mode: run.mode,
    model: { ...run.model },
    startedAt: run.startedAt,
    completedAt: run.completedAt,
    catalogRevision: run.catalogRevision,
    inputCount: run.inputCount,
    finalCount: run.finalCount,
    clusterCount: run.clusterCount,
    compressionRatio: run.compressionRatio,
    tokenUsage: { ...run.tokenUsage },
    quotaHeadroomAtStart: run.quotaHeadroomAtStart,
    actionCounts: toMemoryOrganizerActionCountsIpc(run.actionCounts),
    reviewNoteCount: run.reviewNoteCount,
    rejectionCount: run.rejectionCount,
    appliedDecisionCount: run.appliedDecisionCount,
    totalDecisionCount: run.totalDecisionCount,
    failureMessage: run.failureMessage,
  };
}

function toMemoryOrganizerRunDetailIpc(run: MemoryOrganizerRunDetail): MemoryOrganizerRunDetailIpcDto {
  return {
    ...toMemoryOrganizerRunSummaryIpc(run),
    settings: toMemoryOrganizerSettingsIpc(run.settings),
    reviewNotes: [...run.reviewNotes],
    rejectionBuckets: run.rejectionBuckets.map((bucket) => ({
      code: bucket.code,
      label: bucket.label,
      count: bucket.count,
      details: [...bucket.details],
    })),
    decisions: run.decisions.map(toMemoryOrganizerDecisionIpc),
  };
}

function toMemoryOrganizerHistorySnapshotIpc(
  snapshot: MemoryOrganizerHistorySnapshot,
): MemoryOrganizerHistorySnapshotIpcDto {
  return {
    revision: snapshot.revision,
    statusFilter: snapshot.statusFilter,
    runs: snapshot.runs.map(toMemoryOrganizerRunSummaryIpc),
  };
}

function toCronTaskActionIpc(action: CronTaskAction): CronTaskActionIpcDto {
  switch (action.kind) {
    case 'bash':
      return {
        kind: 'bash',
        script: action.script,
        workingDirectory: action.workingDirectory,
      };
    case 'http':
      return {
        kind: 'http',
        method: action.method,
        url: action.url,
        headers: action.headers.map((header) => ({ name: header.name, value: header.value })),
        body: action.body,
      };
    case 'prompt':
      return {
        kind: 'prompt',
        prompt: action.prompt,
        workingDirectory: action.workingDirectory,
      };
  }
}

function toCronTaskSnapshotIpc(snapshot: CronTaskSnapshot): CronTaskSnapshotIpcDto {
  return {
    catalogRevision: snapshot.catalogRevision,
    capabilities: { ...snapshot.capabilities },
    tasks: snapshot.tasks.map((task) => ({
      id: task.id,
      revision: task.revision,
      enabled: task.enabled,
      name: task.name,
      description: task.description,
      cronExpression: task.cronExpression,
      remainingRuns: task.remainingRuns,
      nextRunAt: task.nextRunAt,
      createdAt: task.createdAt,
      updatedAt: task.updatedAt,
      action: toCronTaskActionIpc(task.action),
    })),
  };
}

function toMcpHubEntryIpc(entry: McpHubCatalogEntry): McpHubCatalogEntryIpcDto {
  return {
    id: entry.id,
    sortOrder: entry.sortOrder,
    name: entry.name,
    publisher: entry.publisher,
    summary: entry.summary,
    tags: [...entry.tags],
    categoryIds: [...entry.categoryIds],
    installationStatus: entry.installationStatus,
    installedAt: entry.installedAt,
  };
}

function toMcpHubBrowseResultIpc(result: McpHubBrowseResult): McpHubBrowseResultIpcDto {
  return {
    revision: result.revision,
    capabilities: { ...result.capabilities },
    categories: result.categories.map((category) => ({ ...category })),
    entries: result.entries.map(toMcpHubEntryIpc),
    normalizedQuery: result.normalizedQuery,
    categoryId: result.categoryId,
    total: result.total,
    hasMore: result.hasMore,
    nextCursor: result.nextCursor,
  };
}

function toExecutionPolicyStageIpc(
  stage: ExecutionPolicySnapshot['stages'][number],
): ExecutionPolicyStageIpcDto {
  return {
    stageId: stage.stageId,
    mode: stage.mode,
    applyPolicy: stage.applyPolicy,
    allowedOutputPaths: [...stage.allowedOutputPaths],
    stageLabel: stage.stageLabel,
    stageEnabled: stage.stageEnabled,
    stageRequired: stage.stageRequired,
  };
}

function toExecutionPolicySnapshotIpc(
  snapshot: ExecutionPolicySnapshot,
): ExecutionPolicySnapshotIpcDto {
  return {
    workspacePath: snapshot.workspacePath,
    revision: snapshot.revision,
    stageWorkflowRevision: snapshot.stageWorkflowRevision,
    capabilities: { ...snapshot.capabilities },
    stages: snapshot.stages.map(toExecutionPolicyStageIpc),
  };
}

function sortedKeys(value: object): string[] {
  return Object.keys(value).sort();
}

function organizerRunWithDecisions(): MemoryOrganizerRunDetail {
  const run = createMemoryOrganizerFixtures().runs.find(
    (candidate) => candidate.decisions.length > 0,
  );
  if (!run) throw new Error('the Memory Organizer fixture must include a run with decisions');
  return run;
}

const MCP_HUB_BROWSE_INPUT = { query: '', categoryId: null };

describe('SkillLibraryService: the mock and the Tauri adapter agree on the contract', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('the mock returns the fixture snapshot and reports its scenario event', async () => {
    const runtime = createRuntime();
    const snapshot = await new MockSkillLibraryService(runtime).load();

    expect(snapshot).toEqual(createSkillLibraryFixture().snapshot);
    expect(runtime.logEvent).toHaveBeenCalledWith('skillLibrary.load');
    expect(runtime.maybeThrow).toHaveBeenCalledWith('skillLibrary.load');
  });

  it('the mock fixture is a valid input for the real mapping contract (round trip)', () => {
    const fixture = createSkillLibraryFixture();

    expect(mapSkillLibrarySnapshotIpc(toSkillLibrarySnapshotIpc(fixture.snapshot)))
      .toEqual(fixture.snapshot);
    for (const preview of fixture.previews) {
      expect(mapSkillLibraryPreviewIpc(toSkillLibraryPreviewIpc(preview))).toEqual(preview);
    }
  });

  it('both implementations expose exactly the same snapshot and preview shape', async () => {
    const fixture = createSkillLibraryFixture();
    const previewInput = {
      skillId: fixture.previews[0].skillId,
      expectedSkillRevision: fixture.previews[0].skillRevision,
    };
    const fromMock = await new MockSkillLibraryService(createRuntime()).load();
    const mockPreview = await new MockSkillLibraryService(createRuntime()).loadPreview(previewInput);
    invokeMock.mockResolvedValue(toSkillLibrarySnapshotIpc(fixture.snapshot));
    const fromTauri = await new TauriSkillLibraryService().load();
    invokeMock.mockResolvedValue(toSkillLibraryPreviewIpc(fixture.previews[0]));
    const tauriPreview = await new TauriSkillLibraryService().loadPreview(previewInput);

    expect(fromTauri).toEqual(fromMock);
    expect(sortedKeys(fromTauri)).toEqual(sortedKeys(fromMock));
    expect(sortedKeys(fromTauri.capabilities)).toEqual(sortedKeys(fromMock.capabilities));
    expect(sortedKeys(fromTauri.skills[0])).toEqual(sortedKeys(fromMock.skills[0]));
    expect(tauriPreview).toEqual(mockPreview);
    expect(sortedKeys(tauriPreview)).toEqual(sortedKeys(mockPreview));
  });

  it('the Tauri adapter maps the raw snapshot payload onto the domain shape', async () => {
    const fixture = createSkillLibraryFixture();
    invokeMock.mockResolvedValue(toSkillLibrarySnapshotIpc(fixture.snapshot));

    await expect(new TauriSkillLibraryService().load()).resolves.toEqual(fixture.snapshot);
    expect(invokeMock).toHaveBeenCalledWith('skill_library_load');
  });

  it('a failed IPC call surfaces as an error from the adapter', async () => {
    invokeMock.mockRejectedValue(new Error('ipc down'));

    await expect(new TauriSkillLibraryService().load()).rejects.toThrow();
  });
});

describe('MemoryOrganizerService: the mock and the Tauri adapter agree on the contract', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('the mock returns the fixture settings and run detail', async () => {
    const fixture = createMemoryOrganizerFixtures();
    const service = new MockMemoryOrganizerService(createRuntime());

    await expect(service.readSettings()).resolves.toEqual(fixture.settings);
    await expect(service.readRun({ runId: fixture.runs[0].id })).resolves.toEqual(fixture.runs[0]);
  });

  it('the mock fixture is a valid input for the real mapping contract (round trip)', () => {
    const fixture = createMemoryOrganizerFixtures();

    expect(mapMemoryOrganizerSettingsIpc(toMemoryOrganizerSettingsIpc(fixture.settings)))
      .toEqual(fixture.settings);
    for (const run of fixture.runs) {
      expect(mapMemoryOrganizerRunDetailIpc(toMemoryOrganizerRunDetailIpc(run))).toEqual(run);
    }
  });

  it('the mock history projection is derived from the fixture runs', async () => {
    const fixture = createMemoryOrganizerFixtures();
    const history = await new MockMemoryOrganizerService(createRuntime())
      .listHistory({ statusFilter: 'all' });

    expect(history.revision).toBe(fixture.historyRevision);
    expect(history.runs.map((run) => run.id).sort())
      .toEqual(fixture.runs.map((run) => run.id).sort());
  });

  /*
   * This pair is why the guard exists: the round trip below is what exposed a real
   * Mock/Tauri divergence. `MockMemoryStore.listOrganizerHistory` cloned its run
   * details with `cloneMemoryOrganizerRunSummary`, which spreads the whole detail
   * object, so the Mock's history "summaries" carried the detail-only fields
   * `settings`, `reviewNotes`, `rejectionBuckets` and `decisions`, while the
   * production mapper returns exactly the 24 `MemoryOrganizerRunSummary` fields. A
   * consumer reading those keys worked in the browser build and got `undefined` on
   * the desktop build.
   *
   * The store now projects through `projectMemoryOrganizerRunSummary`, so both routes
   * agree. These two assertions stay as the regression guard: reverting the store to a
   * spread clone fails them again.
   */
  it('the mock history projection is a valid input for the real mapping contract (round trip)', async () => {
    const history = await new MockMemoryOrganizerService(createRuntime())
      .listHistory({ statusFilter: 'all' });

    expect(mapMemoryOrganizerHistorySnapshotIpc(toMemoryOrganizerHistorySnapshotIpc(history)))
      .toEqual(history);
  });

  it('the mock history projection exposes the same shape as the Tauri projection', async () => {
    const mockHistory = await new MockMemoryOrganizerService(createRuntime())
      .listHistory({ statusFilter: 'all' });
    invokeMock.mockResolvedValue(toMemoryOrganizerHistorySnapshotIpc(mockHistory));
    const tauriHistory = await new TauriMemoryOrganizerService()
      .listHistory({ statusFilter: 'all' });

    expect(sortedKeys(tauriHistory.runs[0])).toEqual(sortedKeys(mockHistory.runs[0]));
  });

  it('both implementations expose exactly the same settings and run shape', async () => {
    const fixture = createMemoryOrganizerFixtures();
    const run = organizerRunWithDecisions();
    const fromMock = new MockMemoryOrganizerService(createRuntime());
    const mockSettings = await fromMock.readSettings();
    const mockRun = await fromMock.readRun({ runId: run.id });
    invokeMock.mockResolvedValue(toMemoryOrganizerSettingsIpc(fixture.settings));
    const tauriSettings = await new TauriMemoryOrganizerService().readSettings();
    invokeMock.mockResolvedValue(toMemoryOrganizerRunDetailIpc(run));
    const tauriRun = await new TauriMemoryOrganizerService().readRun({ runId: run.id });

    expect(tauriSettings).toEqual(mockSettings);
    expect(sortedKeys(tauriSettings)).toEqual(sortedKeys(mockSettings));
    expect(tauriRun).toEqual(mockRun);
    expect(sortedKeys(tauriRun)).toEqual(sortedKeys(mockRun));
    expect(sortedKeys(tauriRun.settings)).toEqual(sortedKeys(mockRun.settings));
    expect(sortedKeys(tauriRun.tokenUsage)).toEqual(sortedKeys(mockRun.tokenUsage));
    expect(sortedKeys(tauriRun.actionCounts)).toEqual(sortedKeys(mockRun.actionCounts));
    expect(sortedKeys(tauriRun.decisions[0])).toEqual(sortedKeys(mockRun.decisions[0]));
    const mockDecision = mockRun.decisions.find((decision) => decision.targetDraft !== null);
    const tauriDecision = tauriRun.decisions.find((decision) => decision.targetDraft !== null);
    expect(mockDecision).toBeDefined();
    expect(tauriDecision).toBeDefined();
    expect(sortedKeys(tauriDecision!.sources[0])).toEqual(sortedKeys(mockDecision!.sources[0]));
    expect(sortedKeys(tauriDecision!.target!)).toEqual(sortedKeys(mockDecision!.target!));
    expect(sortedKeys(tauriDecision!.targetDraft!)).toEqual(sortedKeys(mockDecision!.targetDraft!));
  });

  it('the Tauri adapter maps the raw payloads onto the domain shape', async () => {
    const fixture = createMemoryOrganizerFixtures();
    const run = organizerRunWithDecisions();
    invokeMock.mockResolvedValue(toMemoryOrganizerSettingsIpc(fixture.settings));
    await expect(new TauriMemoryOrganizerService().readSettings()).resolves.toEqual(fixture.settings);

    invokeMock.mockResolvedValue(toMemoryOrganizerRunDetailIpc(run));
    await expect(new TauriMemoryOrganizerService().readRun({ runId: run.id })).resolves.toEqual(run);
    expect(invokeMock).toHaveBeenCalledWith('memory_organizer_read_run', { input: { runId: run.id } });
  });
});

describe('CronTaskService: the mock and the Tauri adapter agree on the contract', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('the mock returns the fixture snapshot and reports its scenario event', async () => {
    const runtime = createRuntime();
    const fixture = createCronTaskFixture();
    const snapshot = await new MockCronTaskService(runtime).load();

    // The Mock store orders tasks by update time while the fixture is authored in
    // command order, so the fixture is matched by task id rather than by position.
    expect(sortedKeys(snapshot)).toEqual(sortedKeys(fixture));
    expect(snapshot.catalogRevision).toBe(fixture.catalogRevision);
    expect(snapshot.capabilities).toEqual(fixture.capabilities);
    expect(snapshot.tasks.map((task) => task.id).sort())
      .toEqual(fixture.tasks.map((task) => task.id).sort());
    for (const task of snapshot.tasks) {
      expect(task).toEqual(fixture.tasks.find((candidate) => candidate.id === task.id));
    }
    expect(runtime.logEvent).toHaveBeenCalledWith('cronTask.load');
  });

  it('the mock fixture is a valid input for the real mapping contract (round trip)', () => {
    const fixture = createCronTaskFixture();

    expect(mapCronTaskSnapshotIpc(toCronTaskSnapshotIpc(fixture))).toEqual(fixture);
  });

  it('both implementations expose exactly the same shape for every action kind', async () => {
    const fixture = createCronTaskFixture();
    const fromMock = await new MockCronTaskService(createRuntime()).load();
    invokeMock.mockResolvedValue(toCronTaskSnapshotIpc(fixture));
    const fromTauri = await new TauriCronTaskService().load();

    // The Mock store sorts by update time while the fixture is authored in
    // command order, so parity is asserted per task id rather than by index.
    expect(sortedKeys(fromTauri)).toEqual(sortedKeys(fromMock));
    expect(sortedKeys(fromTauri.capabilities)).toEqual(sortedKeys(fromMock.capabilities));
    expect(fromTauri.catalogRevision).toBe(fromMock.catalogRevision);
    expect(fromTauri.tasks.map((task) => task.id).sort())
      .toEqual(fromMock.tasks.map((task) => task.id).sort());
    for (const task of fromTauri.tasks) {
      const mockTask = fromMock.tasks.find((candidate) => candidate.id === task.id);
      expect(mockTask).toBeDefined();
      expect(task).toEqual(mockTask);
      expect(sortedKeys(task)).toEqual(sortedKeys(mockTask!));
      expect(sortedKeys(task.action)).toEqual(sortedKeys(mockTask!.action));
    }
    expect(fromTauri.tasks.map((task) => task.action.kind).sort()).toEqual(['bash', 'http', 'prompt']);
    const httpAction = fromTauri.tasks.find((task) => task.action.kind === 'http')!.action;
    expect(httpAction).toHaveProperty('headers');
  });

  it('the Tauri adapter maps the raw snapshot payload onto the domain shape', async () => {
    const fixture = createCronTaskFixture();
    invokeMock.mockResolvedValue(toCronTaskSnapshotIpc(fixture));

    await expect(new TauriCronTaskService().load()).resolves.toEqual(fixture);
    expect(invokeMock).toHaveBeenCalledWith('cron_task_load');
  });
});

describe('McpHubService: the mock and the Tauri adapter agree on the contract', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('the mock browse result is the fixture catalog and reports its scenario event', async () => {
    const runtime = createRuntime();
    const fixture = createMcpHubFixture();
    const result = await new MockMcpHubService(runtime).browse(MCP_HUB_BROWSE_INPUT);

    expect(result.revision).toBe(fixture.revision);
    expect(result.categories).toEqual(fixture.categories);
    expect(result.entries).toEqual(fixture.entries);
    expect(runtime.logEvent).toHaveBeenCalledWith('mcpHub.browse');
  });

  it('the mock fixture is a valid input for the real mapping contract (round trip)', async () => {
    const result = await new MockMcpHubService(createRuntime()).browse(MCP_HUB_BROWSE_INPUT);
    expect(mapMcpHubBrowseResultIpc(toMcpHubBrowseResultIpc(result))).toEqual(result);

    // The install command returns one catalog entry; the fixture's installed
    // entry is exactly the shape the backend reports after a successful install.
    const fixture = createMcpHubFixture();
    const installed = { ...fixture.entries[1], installationStatus: 'installed' as const };
    expect(mapMcpHubInstallResultIpc({ revision: 2, entry: toMcpHubEntryIpc(installed) }))
      .toEqual({ revision: 2, entry: installed });
  });

  it('both implementations expose exactly the same browse shape', async () => {
    const fromMock = await new MockMcpHubService(createRuntime()).browse(MCP_HUB_BROWSE_INPUT);
    invokeMock.mockResolvedValue(toMcpHubBrowseResultIpc(fromMock));
    const fromTauri = await new TauriMcpHubService().browse(MCP_HUB_BROWSE_INPUT);

    expect(fromTauri).toEqual(fromMock);
    expect(sortedKeys(fromTauri)).toEqual(sortedKeys(fromMock));
    expect(sortedKeys(fromTauri.capabilities)).toEqual(sortedKeys(fromMock.capabilities));
    expect(sortedKeys(fromTauri.categories[0])).toEqual(sortedKeys(fromMock.categories[0]));
    expect(sortedKeys(fromTauri.entries[0])).toEqual(sortedKeys(fromMock.entries[0]));
  });

  it('the Tauri adapter maps the raw browse payload onto the domain shape', async () => {
    const fixture = createMcpHubFixture();
    const payload = toMcpHubBrowseResultIpc(
      await new MockMcpHubService(createRuntime()).browse(MCP_HUB_BROWSE_INPUT),
    );
    invokeMock.mockResolvedValue(payload);

    const result = await new TauriMcpHubService().browse(MCP_HUB_BROWSE_INPUT);
    expect(result).toEqual(payload);
    expect(result.entries).toEqual(fixture.entries);
    expect(invokeMock).toHaveBeenCalledWith('mcp_hub_browse', {
      input: { query: '', categoryId: null },
    });
  });
});

describe('ExecutionPolicyService: the mock and the Tauri adapter agree on the contract', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  function createPolicyService(): MockExecutionCoordinationService {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const providerStore = new MockProviderModelStore(runtime);
    const agentStore = new MockAgentSettingsStore(providerStore);
    const stageStore = new MockStageWorkflowStore(providerStore);
    return new MockExecutionCoordinationService(
      runtime,
      new MockExecutionCoordinationStore(),
      agentStore,
      stageStore,
    );
  }

  it('the mock snapshot is a valid input for the real mapping contract (round trip)', async () => {
    const service = createPolicyService();
    const snapshot = await service.loadPolicy({ workspacePath: '/workspace' });
    expect(mapExecutionPolicySnapshotIpc(toExecutionPolicySnapshotIpc(snapshot)))
      .toEqual(snapshot);

    // A written stage state (the state that actually carries output paths)
    // round trips too — this is where the marker-table rounds kept changing
    // backend state without moving the wire shape.
    const updated = await service.updateStagePolicy({
      workspacePath: '/workspace',
      expectedRevision: snapshot.revision,
      expectedStageWorkflowRevision: snapshot.stageWorkflowRevision,
      stageId: 'coding',
      mode: 'worktree',
      applyPolicy: 'auto',
      allowedOutputPaths: ['private-output/**'],
    });
    expect(mapExecutionPolicySnapshotIpc(toExecutionPolicySnapshotIpc(updated)))
      .toEqual(updated);
  });

  it('both implementations expose exactly the same snapshot and stage shape', async () => {
    const fromMock = await createPolicyService().loadPolicy({ workspacePath: '/workspace' });
    invokeMock.mockResolvedValue(toExecutionPolicySnapshotIpc(fromMock));
    const fromTauri = await new TauriExecutionPolicyService().loadPolicy({
      workspacePath: '/workspace',
    });

    expect(fromTauri).toEqual(fromMock);
    expect(sortedKeys(fromTauri)).toEqual(sortedKeys(fromMock));
    expect(sortedKeys(fromTauri.capabilities)).toEqual(sortedKeys(fromMock.capabilities));
    expect(sortedKeys(fromTauri.stages[0])).toEqual(sortedKeys(fromMock.stages[0]));
    expect(sortedKeys(fromTauri.stages.at(-1)!)).toEqual(sortedKeys(fromMock.stages.at(-1)!));
  });

  it('the Tauri adapter maps the raw payload onto the domain shape', async () => {
    const snapshot = await createPolicyService().loadPolicy({ workspacePath: '/workspace' });
    invokeMock.mockResolvedValue(toExecutionPolicySnapshotIpc(snapshot));

    await expect(
      new TauriExecutionPolicyService().loadPolicy({ workspacePath: '/workspace' }),
    ).resolves.toEqual(snapshot);
    expect(invokeMock).toHaveBeenCalledWith('execution_policy_load', {
      input: { workspacePath: '/workspace' },
    });
  });

  it('a failed IPC call surfaces as an error from the adapter', async () => {
    invokeMock.mockRejectedValue(new Error('ipc down'));

    await expect(
      new TauriExecutionPolicyService().loadPolicy({ workspacePath: '/workspace' }),
    ).rejects.toThrow();
  });
});
