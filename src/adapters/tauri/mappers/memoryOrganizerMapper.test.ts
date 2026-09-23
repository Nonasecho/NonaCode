import { describe, expect, it } from 'vitest';
import { createMemoryOrganizerFixtures } from '../../../mocks/fixtures/memoryOrganizerFixtures';
import { AppError } from '../../../shared/types';
import {
  mapMemoryOrganizerApplyResultIpc,
  mapMemoryOrganizerClearMemoryResultIpc,
  mapMemoryOrganizerHistoryClearResultIpc,
  mapMemoryOrganizerHistorySnapshotIpc,
  mapMemoryOrganizerModelCatalogIpc,
  mapMemoryOrganizerRunDetailIpc,
  mapMemoryOrganizerRunSummaryIpc,
  mapMemoryOrganizerSettingsIpc,
} from './memoryOrganizerMapper';

function firstRun() {
  const [run] = createMemoryOrganizerFixtures().runs;
  return run;
}

function runWithDecisions() {
  const run = createMemoryOrganizerFixtures().runs.find(
    (candidate) => candidate.decisions.length > 0,
  );
  if (!run) throw new Error('the Memory Organizer fixture must include a run with decisions');
  return run;
}

describe('mapMemoryOrganizerSettingsIpc', () => {
  it('maps a valid settings payload into detached domain data', () => {
    const { settings } = createMemoryOrganizerFixtures();
    const mapped = mapMemoryOrganizerSettingsIpc(settings);

    expect(mapped).toEqual(settings);
    expect(mapped).not.toBe(settings);
    expect(mapped.model).not.toBe(settings.model);
  });

  it('rejects malformed revisions, enums and models', () => {
    const { settings } = createMemoryOrganizerFixtures();

    expect(() => mapMemoryOrganizerSettingsIpc(null)).toThrow(AppError);
    expect(() => mapMemoryOrganizerSettingsIpc({ ...settings, revision: 'three' })).toThrow(AppError);
    expect(() => mapMemoryOrganizerSettingsIpc({ ...settings, frequency: 'hourly' })).toThrow(AppError);
    expect(() => mapMemoryOrganizerSettingsIpc({ ...settings, targetScope: 'workspace' })).toThrow(AppError);
    expect(() => mapMemoryOrganizerSettingsIpc({ ...settings, nextRunAt: 1_700_000_000 })).toThrow(AppError);
    expect(() => mapMemoryOrganizerSettingsIpc({ ...settings, model: { id: 'x' } })).toThrow(AppError);
    expect(() => mapMemoryOrganizerSettingsIpc({ ...settings, model: 'claude-sonnet' })).toThrow(AppError);
  });

  it('accepts a disabled schedule with no next run', () => {
    const { settings } = createMemoryOrganizerFixtures();
    const mapped = mapMemoryOrganizerSettingsIpc({ ...settings, enabled: false, nextRunAt: null });

    expect(mapped.enabled).toBe(false);
    expect(mapped.nextRunAt).toBeNull();
  });
});

describe('mapMemoryOrganizerRunDetailIpc', () => {
  it('maps a full run with its decisions, notes and rejection buckets', () => {
    const run = runWithDecisions();
    const mapped = mapMemoryOrganizerRunDetailIpc(run);

    expect(mapped).toMatchObject({
      id: run.id,
      status: run.status,
      actionCounts: run.actionCounts,
      reviewNoteCount: run.reviewNotes.length,
      rejectionCount: run.rejectionCount,
      appliedDecisionCount: run.appliedDecisionCount,
      totalDecisionCount: run.totalDecisionCount,
      failureMessage: run.failureMessage,
    });
    expect(mapped.decisions).toEqual(run.decisions);
    expect(mapped.reviewNotes).toEqual(run.reviewNotes);
    expect(mapped.rejectionBuckets).toEqual(run.rejectionBuckets);
    expect(mapped.settings).toEqual(run.settings);
    expect(mapped).not.toBe(run);
    expect(mapped.decisions[0]).not.toBe(run.decisions[0]);
  });

  it('rejects nested payload drift instead of passing it through', () => {
    const run = firstRun();

    expect(() => mapMemoryOrganizerRunDetailIpc({ ...run, reviewNotes: [1] })).toThrow(AppError);
    expect(() => mapMemoryOrganizerRunDetailIpc({ ...run, settings: null })).toThrow(AppError);
    expect(() => mapMemoryOrganizerRunDetailIpc({
      ...run,
      decisions: [{ ...run.decisions[0], action: 'archive' }],
    })).toThrow(AppError);
    expect(() => mapMemoryOrganizerRunDetailIpc({ ...run, rejectionBuckets: 'none' })).toThrow(AppError);
    expect(() => mapMemoryOrganizerRunDetailIpc({ ...run, status: 'queued' })).toThrow(AppError);
  });
});

describe('mapMemoryOrganizerRunSummaryIpc', () => {
  it('maps the summary projection and rejects the same enum drift as the detail', () => {
    const run = firstRun();
    const summary = mapMemoryOrganizerRunSummaryIpc(run);

    expect(summary).toMatchObject({ id: run.id, status: run.status, actionCounts: run.actionCounts });
    expect(summary).not.toHaveProperty('decisions');
    expect(() => mapMemoryOrganizerRunSummaryIpc({ ...run, phase: 'unknown' })).toThrow(AppError);
  });

  it('accepts an explicit context for the error message', () => {
    const run = firstRun();
    expect(() => mapMemoryOrganizerRunSummaryIpc({ ...run, status: 'queued' }, 'history run 3'))
      .toThrow(AppError);
  });
});

describe('mapMemoryOrganizerHistorySnapshotIpc', () => {
  it('maps a history page of run summaries', () => {
    const fixture = createMemoryOrganizerFixtures();
    const snapshot = mapMemoryOrganizerHistorySnapshotIpc({
      revision: fixture.historyRevision,
      statusFilter: 'all',
      runs: fixture.runs,
    });

    expect(snapshot.revision).toBe(fixture.historyRevision);
    expect(snapshot.statusFilter).toBe('all');
    expect(snapshot.runs).toHaveLength(fixture.runs.length);
    expect(snapshot.runs[0].id).toBe(fixture.runs[0].id);
    expect(snapshot.runs[0]).not.toBe(fixture.runs[0]);
  });

  it('rejects an unknown history filter and a malformed run list', () => {
    const fixture = createMemoryOrganizerFixtures();

    expect(() => mapMemoryOrganizerHistorySnapshotIpc({
      revision: fixture.historyRevision,
      statusFilter: 'archived',
      runs: [],
    })).toThrow(AppError);

    expect(() => mapMemoryOrganizerHistorySnapshotIpc({
      revision: fixture.historyRevision,
      statusFilter: 'all',
      runs: [{ ...fixture.runs[0], status: 'queued' }],
    })).toThrow(AppError);

    expect(() => mapMemoryOrganizerHistorySnapshotIpc({
      revision: 'one',
      statusFilter: 'all',
      runs: [],
    })).toThrow(AppError);

    expect(() => mapMemoryOrganizerHistorySnapshotIpc({
      revision: fixture.historyRevision,
      statusFilter: 'all',
      runs: null,
    })).toThrow(AppError);
  });
});

describe('mapMemoryOrganizerModelCatalogIpc', () => {
  it('maps each model reference and detaches the projected rows', () => {
    const models = [
      { id: 'claude-sonnet', providerId: 'anthropic', label: 'Claude Sonnet' },
      { id: 'gpt-5', providerId: 'openai', label: 'GPT-5' },
    ];
    const mapped = mapMemoryOrganizerModelCatalogIpc(models);

    expect(mapped).toEqual(models);
    expect(mapped[0]).not.toBe(models[0]);
  });

  it('rejects a non-array payload and incomplete model references', () => {
    expect(() => mapMemoryOrganizerModelCatalogIpc({ models: [] })).toThrow(AppError);
    expect(() => mapMemoryOrganizerModelCatalogIpc([{ id: 'x' }])).toThrow(AppError);
    expect(() => mapMemoryOrganizerModelCatalogIpc([{ id: 'x', providerId: 'y', label: 2 }]))
      .toThrow(AppError);
  });
});

describe('mapMemoryOrganizerApplyResultIpc', () => {
  it('maps an apply result against the run it belongs to', () => {
    const run = firstRun();
    const result = mapMemoryOrganizerApplyResultIpc({
      run,
      catalogRevision: 9,
      appliedDecisionIds: run.decisions
        .filter((decision) => decision.applyState === 'applied')
        .map((decision) => decision.id),
      updatedMemoryIds: [],
      deletedMemoryIds: [],
    });

    expect(result.catalogRevision).toBe(9);
    expect(result.run.id).toBe(run.id);
    expect(result.appliedDecisionIds).toHaveLength(run.appliedDecisionCount);
  });

  it('rejects a missing run and non-string identifier lists', () => {
    const run = firstRun();

    expect(() => mapMemoryOrganizerApplyResultIpc({
      catalogRevision: 9,
      appliedDecisionIds: [],
      updatedMemoryIds: [],
      deletedMemoryIds: [],
    })).toThrow(AppError);

    expect(() => mapMemoryOrganizerApplyResultIpc({
      run,
      catalogRevision: 9,
      appliedDecisionIds: [1],
      updatedMemoryIds: [],
      deletedMemoryIds: [],
    })).toThrow(AppError);

    expect(() => mapMemoryOrganizerApplyResultIpc({
      run,
      catalogRevision: 'nine',
      appliedDecisionIds: [],
      updatedMemoryIds: [],
      deletedMemoryIds: [],
    })).toThrow(AppError);
  });
});

describe('mapMemoryOrganizer history clear and clear memory results', () => {
  it('maps the history clear result', () => {
    const cleared = mapMemoryOrganizerHistoryClearResultIpc({
      historyRevision: 4,
      removedRunIds: ['run:1', 'run:2'],
      retainedActiveCount: 1,
    });

    expect(cleared).toEqual({
      historyRevision: 4,
      removedRunIds: ['run:1', 'run:2'],
      retainedActiveCount: 1,
    });
  });

  it('rejects malformed clear results', () => {
    expect(() => mapMemoryOrganizerHistoryClearResultIpc({
      historyRevision: 4,
      removedRunIds: [1],
      retainedActiveCount: 1,
    })).toThrow(AppError);

    expect(() => mapMemoryOrganizerHistoryClearResultIpc({
      historyRevision: 4,
      removedRunIds: [],
      retainedActiveCount: 'one',
    })).toThrow(AppError);

    expect(() => mapMemoryOrganizerClearMemoryResultIpc(null)).toThrow(AppError);
  });
});
