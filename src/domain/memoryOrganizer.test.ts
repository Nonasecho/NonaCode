import { describe, expect, it } from 'vitest';
import { createMemoryOrganizerFixtures } from '../mocks/fixtures/memoryOrganizerFixtures';
import {
  MEMORY_ORGANIZER_SCOPE_LIMIT,
  calculateMemoryOrganizerNextRun,
  cloneMemoryOrganizerApplyInput,
  cloneMemoryOrganizerRunDetail,
  cloneMemoryQuotaSummary,
  createMemoryOrganizerApplyInput,
  createMemoryOrganizerSettingsUpdateInput,
  memoryOrganizerApplyInputValidationError,
  memoryOrganizerDecisionValidationError,
  memoryOrganizerHistorySnapshotValidationError,
  memoryOrganizerRunDetailValidationError,
  memoryOrganizerSettingsDraftValidationError,
  memoryOrganizerSettingsUpdateCorrespondenceError,
  memoryOrganizerSettingsValidationError,
  memoryQuotaLevel,
  memoryQuotaSummaryValidationError,
  type MemoryQuotaSummary,
} from './memoryOrganizer';

describe('memoryOrganizer domain', () => {
  it('validates fixture settings and computes deterministic schedule timestamps', () => {
    const settings = createMemoryOrganizerFixtures().settings;
    expect(memoryOrganizerSettingsValidationError(settings)).toBeNull();
    expect(calculateMemoryOrganizerNextRun({
      ...settings,
      frequency: 'daily',
      weekday: null,
    }, '2026-07-22T10:00:00.000Z')).toBe('2026-07-23T09:30:00.000Z');
    expect(calculateMemoryOrganizerNextRun(settings, '2026-07-22T10:00:00.000Z'))
      .toBe('2026-07-27T09:30:00.000Z');
    expect(calculateMemoryOrganizerNextRun({ ...settings, enabled: false }, '2026-07-22T10:00:00.000Z'))
      .toBeNull();
  });

  it('rejects illegal schedule cross-fields and validates settings correspondence', () => {
    const settings = createMemoryOrganizerFixtures().settings;
    expect(memoryOrganizerSettingsDraftValidationError({ ...settings, localTime: '24:00' }))
      .toMatch(/local time/i);
    expect(memoryOrganizerSettingsDraftValidationError({ ...settings, frequency: 'daily', weekday: 1 }))
      .toMatch(/weekday/i);
    expect(memoryOrganizerSettingsDraftValidationError({ ...settings, frequency: 'weekly', weekday: null }))
      .toMatch(/weekly day/i);
    const input = createMemoryOrganizerSettingsUpdateInput(settings, {
      ...settings,
      enabled: false,
      frequency: 'none',
      weekday: null,
    });
    expect(memoryOrganizerSettingsUpdateCorrespondenceError(input, {
      ...input.draft,
      revision: settings.revision + 1,
      nextRunAt: null,
    })).toBeNull();
    expect(memoryOrganizerSettingsUpdateCorrespondenceError(input, {
      ...input.draft,
      revision: settings.revision + 2,
      nextRunAt: null,
    })).toMatch(/revision/i);
  });

  it('implements every quota ladder boundary exactly', () => {
    expect(memoryQuotaLevel(101)).toBe('normal');
    expect(memoryQuotaLevel(100)).toBe('notice');
    expect(memoryQuotaLevel(51)).toBe('notice');
    expect(memoryQuotaLevel(50)).toBe('degraded');
    expect(memoryQuotaLevel(21)).toBe('degraded');
    expect(memoryQuotaLevel(20)).toBe('critical');
    expect(memoryQuotaLevel(6)).toBe('critical');
    expect(memoryQuotaLevel(5)).toBe('exhausted');
    expect(memoryQuotaLevel(0)).toBe('exhausted');
  });

  it('validates quota aggregation and returns detached rows', () => {
    const quota: MemoryQuotaSummary = {
      catalogRevision: 2,
      generatedAt: '2026-07-22T12:00:00.000Z',
      rows: [{
        scope: 'global',
        workspacePath: null,
        used: 400,
        limit: MEMORY_ORGANIZER_SCOPE_LIMIT,
        headroom: 100,
        unreviewedCount: 2,
        archivedCount: 1,
        oldestUnreviewedAgeDays: 3,
        level: 'notice',
      }, {
        scope: 'project',
        workspacePath: '/mock/workspace',
        used: 480,
        limit: MEMORY_ORGANIZER_SCOPE_LIMIT,
        headroom: 20,
        unreviewedCount: 1,
        archivedCount: 0,
        oldestUnreviewedAgeDays: 1,
        level: 'critical',
      }],
      tightestScope: { scope: 'project', workspacePath: '/mock/workspace' },
      level: 'critical',
    };
    expect(memoryQuotaSummaryValidationError(quota)).toBeNull();
    expect(memoryQuotaSummaryValidationError({ ...quota, level: 'normal' })).toMatch(/aggregate/i);
    const clone = cloneMemoryQuotaSummary(quota);
    clone.rows[0].used = 1;
    clone.tightestScope!.workspacePath = '/changed';
    expect(quota.rows[0].used).toBe(400);
    expect(quota.tightestScope!.workspacePath).toBe('/mock/workspace');
  });

  it('validates every decision action and report metric correspondence', () => {
    const run = createMemoryOrganizerFixtures().runs.find((candidate) => candidate.status === 'completed')!;
    expect(new Set(run.decisions.map((decision) => decision.action))).toEqual(new Set([
      'keep',
      'merge-into',
      'delete',
      'mark-review',
      'rewrite-hint',
    ]));
    expect(run.decisions.every((decision) => memoryOrganizerDecisionValidationError(decision) === null)).toBe(true);
    expect(memoryOrganizerRunDetailValidationError(run)).toBeNull();
    expect(memoryOrganizerRunDetailValidationError({ ...run, totalDecisionCount: 99 })).toMatch(/metrics/i);
  });

  it('deeply clones reports and exact apply descriptors', () => {
    const run = createMemoryOrganizerFixtures().runs.find((candidate) => candidate.status === 'completed')!;
    const selected = run.decisions.filter((decision) => decision.eligible).map((decision) => decision.id);
    const acknowledged = run.decisions
      .filter((decision) => decision.requiresAcknowledgement)
      .map((decision) => decision.id);
    const input = createMemoryOrganizerApplyInput(run, selected, acknowledged);
    expect(memoryOrganizerApplyInputValidationError(input)).toBeNull();
    const inputClone = cloneMemoryOrganizerApplyInput(input);
    inputClone.decisionIds.pop();
    expect(input.decisionIds).toHaveLength(selected.length);
    const runClone = cloneMemoryOrganizerRunDetail(run);
    runClone.decisions[1].sources[0].slug = 'changed';
    runClone.decisions[1].targetDraft!.aliases.push('changed');
    expect(run.decisions[1].sources[0].slug).toBe('untyped-memory-draft');
    expect(run.decisions[1].targetDraft!.aliases).not.toContain('changed');
  });

  it('rejects empty apply selection, unknown acknowledgement, and invalid gate states', () => {
    const run = createMemoryOrganizerFixtures().runs.find((candidate) => candidate.status === 'completed')!;
    expect(memoryOrganizerApplyInputValidationError({
      runId: run.id,
      expectedRunRevision: run.revision,
      expectedCatalogRevision: run.catalogRevision,
      decisionIds: [],
      acknowledgedDecisionIds: [],
    })).toMatch(/bounded array/i);
    expect(memoryOrganizerApplyInputValidationError({
      runId: run.id,
      expectedRunRevision: run.revision,
      expectedCatalogRevision: run.catalogRevision,
      decisionIds: [run.decisions[1].id],
      acknowledgedDecisionIds: ['decision:unknown'],
    })).toMatch(/selected decision/i);
    expect(memoryOrganizerDecisionValidationError({
      ...run.decisions[0],
      eligible: false,
      defaultSelected: true,
    })).toMatch(/ineligible/i);
  });

  it('validates detached filtered history snapshots', () => {
    const runs = createMemoryOrganizerFixtures().runs;
    expect(memoryOrganizerHistorySnapshotValidationError({
      revision: 3,
      statusFilter: 'completed',
      runs: runs.filter((run) => run.status === 'completed'),
    })).toBeNull();
    expect(memoryOrganizerHistorySnapshotValidationError({
      revision: 3,
      statusFilter: 'completed',
      runs,
    })).toMatch(/outside/i);
  });
});
