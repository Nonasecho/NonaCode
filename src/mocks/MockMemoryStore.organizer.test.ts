import { describe, expect, it } from 'vitest';
import {
  createMemoryBrowseInput,
  createMemoryCreateInput,
  createMemoryReadInput,
  createMemoryUpdateInput,
  type MemoryCreateDraft,
  type MemoryDetail,
} from '../domain/memory';
import {
  createMemoryOrganizerApplyInput,
  createMemoryOrganizerHistoryInput,
  createMemoryOrganizerRunInput,
  createMemoryOrganizerSettingsUpdateInput,
} from '../domain/memoryOrganizer';
import { MockMemoryStore } from './MockMemoryStore';

const WORKSPACE = '/mock/workspace';

describe('MockMemoryStore Organizer', () => {
  it('derives quota from canonical membership and excludes daily entries', () => {
    const store = new MockMemoryStore();
    const before = store.readOrganizerQuota({ workspacePath: WORKSPACE }, '2026-07-23T12:00:00.000Z');
    const globalBefore = before.rows.find((row) => row.scope === 'global')!;
    const projectBefore = before.rows.find((row) => row.workspacePath === WORKSPACE)!;
    expect(globalBefore).toMatchObject({ used: 2, limit: 500, headroom: 498, archivedCount: 2 });
    expect(projectBefore).toMatchObject({ used: 6, limit: 500, headroom: 494, archivedCount: 1 });

    const input = createMemoryCreateInput(
      WORKSPACE,
      store.getCatalogRevision(),
      createDraft({ slug: 'quota-projection' }),
    );
    const create = store.beginCreate(input, 'memory-create:quota');
    store.completeCreate(create, 'memory:quota-projection', '2026-07-23T12:01:00.000Z');
    const after = store.readOrganizerQuota({ workspacePath: WORKSPACE }, '2026-07-23T12:02:00.000Z');
    expect(after.rows.find((row) => row.workspacePath === WORKSPACE)!.used).toBe(projectBefore.used + 1);
    expect(after.catalogRevision).toBe(before.catalogRevision + 1);
  });

  it('updates settings atomically with revisioned deterministic next-run state', () => {
    const store = new MockMemoryStore();
    const settings = store.readOrganizerSettings();
    const input = createMemoryOrganizerSettingsUpdateInput(settings, {
      ...settings,
      frequency: 'daily',
      weekday: null,
      localTime: '08:15',
      targetScope: 'current-project',
      mode: 'conservative',
    });
    const transaction = store.beginOrganizerSettingsUpdate(input, 'organizer-settings:test');
    const result = store.completeOrganizerSettingsUpdate(transaction, '2026-07-23T09:00:00.000Z');
    expect(result).toMatchObject({
      revision: settings.revision + 1,
      frequency: 'daily',
      weekday: null,
      targetScope: 'current-project',
      mode: 'conservative',
      nextRunAt: '2026-07-24T08:15:00.000Z',
    });
    expect(() => store.beginOrganizerSettingsUpdate(input, 'organizer-settings:stale'))
      .toThrow(/revision is stale/i);
  });

  it('runs a deterministic scan-to-gate report without mutating canonical Memory', () => {
    const store = new MockMemoryStore();
    const before = store.readAll();
    const settings = store.readOrganizerSettings();
    const transaction = store.beginOrganizerRun(
      createMemoryOrganizerRunInput(settings, WORKSPACE),
      'organizer-run-operation:test',
      'organizer-run:test',
      '2026-07-23T10:00:00.000Z',
    );
    expect(() => store.beginOrganizerRun(
      createMemoryOrganizerRunInput(settings, WORKSPACE),
      'organizer-run-operation:duplicate',
      'organizer-run:duplicate',
      '2026-07-23T10:00:01.000Z',
    )).toThrow(/organizer operation|run is active/i);
    const run = store.completeOrganizerRun(transaction, '2026-07-23T10:00:03.000Z');
    expect(run).toMatchObject({
      trigger: 'manual',
      status: 'completed',
      phase: 'completed',
      catalogRevision: 1,
      inputCount: 10,
    });
    expect(new Set(run.decisions.map((decision) => decision.action))).toEqual(new Set([
      'keep',
      'merge-into',
      'delete',
      'mark-review',
      'rewrite-hint',
    ]));
    expect(run.decisions.filter((decision) => decision.defaultSelected).every((decision) => (
      decision.eligible && decision.risk === 'low'
    ))).toBe(true);
    expect(store.readAll()).toEqual(before);
  });

  it('clears completed history while retaining an active run', () => {
    const store = new MockMemoryStore();
    const settings = store.readOrganizerSettings();
    const run = store.beginOrganizerRun(
      createMemoryOrganizerRunInput(settings, WORKSPACE),
      'organizer-run-operation:history',
      'organizer-run:history',
      '2026-07-23T10:10:00.000Z',
    );
    const history = store.listOrganizerHistory(createMemoryOrganizerHistoryInput());
    const clear = store.beginOrganizerHistoryClear(
      { expectedHistoryRevision: history.revision },
      'organizer-history-clear:test',
    );
    const result = store.completeOrganizerHistoryClear(clear);
    expect(result).toMatchObject({ retainedActiveCount: 1 });
    expect(result.removedRunIds).toHaveLength(2);
    expect(store.listOrganizerHistory(createMemoryOrganizerHistoryInput()).runs)
      .toEqual([expect.objectContaining({ id: 'organizer-run:history', status: 'running' })]);
    expect(store.completeOrganizerRun(run, '2026-07-23T10:10:02.000Z').status).toBe('completed');
  });

  it('rejects a stale history clear when a new run changes history after capture', () => {
    const store = new MockMemoryStore();
    const clear = beginHistoryClear(store, 'stale-after-run-start');
    const settings = store.readOrganizerSettings();
    const run = store.beginOrganizerRun(
      createMemoryOrganizerRunInput(settings, WORKSPACE),
      'organizer-run-operation:after-history-capture',
      'organizer-run:after-history-capture',
      '2026-07-23T10:11:00.000Z',
    );
    expect(() => store.completeOrganizerHistoryClear(clear)).toThrow(/history revision is stale/i);
    store.rollbackOrganizerHistoryClear(clear);
    expect(store.completeOrganizerRun(run, '2026-07-23T10:11:02.000Z').status).toBe('completed');
  });

  it('blocks history clear while an apply or Memory clear is active', () => {
    const applyStore = new MockMemoryStore();
    const applyRun = completeManualRun(applyStore, 'history-conflict');
    const applyDecisions = applyRun.decisions.filter((decision) => decision.defaultSelected);
    const applyTransaction = applyStore.beginOrganizerApply(
      createMemoryOrganizerApplyInput(
        applyRun,
        applyDecisions.map((decision) => decision.id),
        [],
      ),
      'organizer-apply:history-conflict',
    );
    expect(() => beginHistoryClear(applyStore, 'apply-active'))
      .toThrow(/organizer operation is active/i);
    applyStore.rollbackOrganizerApply(applyTransaction);
    const clearAfterApplyRollback = beginHistoryClear(applyStore, 'apply-rollback-released');
    applyStore.rollbackOrganizerHistoryClear(clearAfterApplyRollback);

    const memoryClearStore = new MockMemoryStore();
    const memoryClearTransaction = memoryClearStore.beginOrganizerMemoryClear(
      { expectedCatalogRevision: memoryClearStore.getCatalogRevision() },
      'organizer-memory-clear:history-conflict',
    );
    expect(() => beginHistoryClear(memoryClearStore, 'memory-clear-active'))
      .toThrow(/organizer operation is active/i);
    memoryClearStore.rollbackOrganizerMemoryClear(memoryClearTransaction);
  });

  it('blocks apply and Memory clear while history clear is active and releases on rollback', () => {
    const applyStore = new MockMemoryStore();
    const applyRun = completeManualRun(applyStore, 'blocked-by-history');
    const applyDecisions = applyRun.decisions.filter((decision) => decision.defaultSelected);
    const applyInput = createMemoryOrganizerApplyInput(
      applyRun,
      applyDecisions.map((decision) => decision.id),
      [],
    );
    const applyClear = beginHistoryClear(applyStore, 'blocks-apply');
    expect(() => applyStore.beginOrganizerApply(applyInput, 'organizer-apply:blocked-by-history'))
      .toThrow(/history clear is active/i);
    applyStore.rollbackOrganizerHistoryClear(applyClear);
    const applyAfterRollback = applyStore.beginOrganizerApply(
      applyInput,
      'organizer-apply:after-history-rollback',
    );
    applyStore.rollbackOrganizerApply(applyAfterRollback);

    const memoryClearStore = new MockMemoryStore();
    const memoryClear = beginHistoryClear(memoryClearStore, 'blocks-memory-clear');
    expect(() => memoryClearStore.beginOrganizerMemoryClear(
      { expectedCatalogRevision: memoryClearStore.getCatalogRevision() },
      'organizer-memory-clear:blocked-by-history',
    )).toThrow(/history clear is active/i);
    memoryClearStore.rollbackOrganizerHistoryClear(memoryClear);
  });

  it('applies selected low-risk decisions atomically with merge before delete', () => {
    const store = new MockMemoryStore();
    const run = completeManualRun(store, 'apply');
    const selected = run.decisions.filter((decision) => decision.defaultSelected);
    expect(selected.map((decision) => decision.action)).toEqual(['merge-into', 'mark-review']);
    const input = createMemoryOrganizerApplyInput(run, selected.map((decision) => decision.id), []);
    const transaction = store.beginOrganizerApply(input, 'organizer-apply:test');
    const result = store.completeOrganizerApply(transaction, '2026-07-23T10:20:00.000Z');

    expect(result.catalogRevision).toBe(2);
    expect(result.appliedDecisionIds).toEqual(selected.map((decision) => decision.id));
    expect(result.deletedMemoryIds).toContain('memory:untyped-memory-draft');
    expect(() => store.read(createMemoryReadInput(WORKSPACE, 'memory:untyped-memory-draft')))
      .toThrow(/not found/i);
    const mergeTarget = store.read(createMemoryReadInput(WORKSPACE, 'memory:mock-first-memory-browser'));
    expect(mergeTarget.revision).toBe(2);
    expect(mergeTarget.body).toContain('Consolidated context');
    expect(mergeTarget.relations[0]).toMatchObject({
      targetId: null,
      targetSlug: 'untyped-memory-draft',
      availability: 'missing',
    });
    expect(store.read(createMemoryReadInput(WORKSPACE, 'memory:chinese-search-notes')))
      .toMatchObject({ revision: 2, reviewStatus: 'unreviewed' });
    expect(result.run.revision).toBe(run.revision + 1);
    expect(result.run.appliedDecisionCount).toBe(selected.length);
    expect(() => store.beginOrganizerApply(input, 'organizer-apply:again'))
      .toThrow(/catalog revision is stale|run revision is stale|cannot be applied/i);
  });

  it('requires acknowledgement for destructive apply and rolls back abandoned batches', () => {
    const store = new MockMemoryStore();
    const run = completeManualRun(store, 'destructive');
    const decision = run.decisions.find((candidate) => candidate.action === 'delete')!;
    const input = createMemoryOrganizerApplyInput(run, [decision.id], []);
    expect(() => store.beginOrganizerApply(input, 'organizer-apply:unacknowledged'))
      .toThrow(/requires acknowledgement/i);

    const acknowledged = createMemoryOrganizerApplyInput(run, [decision.id], [decision.id]);
    const transaction = store.beginOrganizerApply(acknowledged, 'organizer-apply:rollback');
    expect(() => store.beginUpdate(createMemoryUpdateInput(
      WORKSPACE,
      decision.sources[0].id,
      decision.sources[0].expectedRevision,
      editableDraft(store.read(createMemoryReadInput(WORKSPACE, decision.sources[0].id))),
    ), 'memory-update:blocked')).toThrow(/target operation is active/i);
    store.rollbackOrganizerApply(transaction);
    expect(store.read(createMemoryReadInput(WORKSPACE, decision.sources[0].id))).toBeTruthy();
    expect(store.getCatalogRevision()).toBe(1);
  });

  it('clears every canonical entry once while retaining settings and audit history', () => {
    const store = new MockMemoryStore();
    const settings = store.readOrganizerSettings();
    const run = completeManualRun(store, 'clear');
    const historyBefore = store.listOrganizerHistory(createMemoryOrganizerHistoryInput());
    const pendingBefore = historyBefore.runs.reduce((total, summary) => (
      total + store.readOrganizerRun({ runId: summary.id }).decisions
        .filter((decision) => decision.applyState === 'pending').length
    ), 0);
    const transaction = store.beginOrganizerMemoryClear(
      { expectedCatalogRevision: store.getCatalogRevision() },
      'organizer-memory-clear:test',
    );
    const result = store.completeOrganizerMemoryClear(transaction);
    expect(result).toEqual({
      catalogRevision: 2,
      deletedCount: 11,
      invalidatedDecisionCount: pendingBefore,
    });
    expect(store.readAll()).toEqual([]);
    expect(store.browse(createMemoryBrowseInput(WORKSPACE))).toMatchObject({ total: 0, catalogRevision: 2 });
    expect(store.readOrganizerSettings()).toEqual(settings);
    const historyAfter = store.listOrganizerHistory(createMemoryOrganizerHistoryInput());
    expect(historyAfter.runs).toHaveLength(historyBefore.runs.length);
    expect(store.readOrganizerRun({ runId: run.id }).decisions
      .filter((decision) => decision.applyState === 'invalidated'))
      .toHaveLength(run.decisions.filter((decision) => decision.applyState === 'pending').length);
    expect(store.readOrganizerQuota({ workspacePath: WORKSPACE }, '2026-07-23T12:00:00.000Z').rows
      .every((row) => row.used === 0)).toBe(true);
  });

  it('reset invalidates every Organizer transaction and restores both fixture graphs', () => {
    const store = new MockMemoryStore();
    const settings = store.readOrganizerSettings();
    const run = store.beginOrganizerRun(
      createMemoryOrganizerRunInput(settings, WORKSPACE),
      'organizer-run-operation:reset',
      'organizer-run:reset',
      '2026-07-23T11:00:00.000Z',
    );
    store.reset();
    expect(() => store.completeOrganizerRun(run, '2026-07-23T11:00:01.000Z'))
      .toThrow(/no longer current|changed during/i);
    expect(store.getCatalogRevision()).toBe(1);
    expect(store.readAll()).toHaveLength(11);
    expect(store.readOrganizerSettings()).toEqual(settings);
    expect(store.listOrganizerHistory(createMemoryOrganizerHistoryInput()).runs).toHaveLength(2);
  });
});

function completeManualRun(store: MockMemoryStore, suffix: string) {
  const settings = store.readOrganizerSettings();
  const transaction = store.beginOrganizerRun(
    createMemoryOrganizerRunInput(settings, WORKSPACE),
    `organizer-run-operation:${suffix}`,
    `organizer-run:${suffix}`,
    '2026-07-23T10:15:00.000Z',
  );
  return store.completeOrganizerRun(transaction, '2026-07-23T10:15:02.000Z');
}

function beginHistoryClear(store: MockMemoryStore, suffix: string) {
  const history = store.listOrganizerHistory(createMemoryOrganizerHistoryInput());
  return store.beginOrganizerHistoryClear(
    { expectedHistoryRevision: history.revision },
    `organizer-history-clear:${suffix}`,
  );
}

function createDraft(overrides: Partial<MemoryCreateDraft> = {}): MemoryCreateDraft {
  return {
    slug: 'created-memory',
    scope: 'project',
    type: 'project',
    description: 'A deterministic created Memory entry.',
    body: 'Created through the typed Mock mutation boundary.',
    confidence: 'medium',
    sourceQuote: 'Typed mutation evidence.',
    reasoning: 'Used to exercise Organizer quota behavior.',
    aliases: ['created memory'],
    relations: [],
    ...overrides,
  };
}

function editableDraft(memory: MemoryDetail) {
  return {
    description: memory.description,
    body: memory.body,
    confidence: memory.confidence,
    sourceQuote: memory.sourceQuote,
    reasoning: memory.reasoning,
    aliases: [...memory.aliases],
    relations: memory.relations.map((relation) => ({
      kind: relation.kind,
      targetSlug: relation.targetSlug,
    })),
  };
}
