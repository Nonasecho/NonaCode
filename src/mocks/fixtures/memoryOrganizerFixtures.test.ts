import { describe, expect, it } from 'vitest';
import {
  memoryOrganizerRunDetailValidationError,
  memoryOrganizerSettingsValidationError,
} from '../../domain/memoryOrganizer';
import { createMemoryOrganizerFixtures } from './memoryOrganizerFixtures';

describe('memoryOrganizerFixtures', () => {
  it('provides valid scheduled, failed, decision, and archived-count coverage', () => {
    const fixture = createMemoryOrganizerFixtures();
    expect(memoryOrganizerSettingsValidationError(fixture.settings)).toBeNull();
    expect(fixture.historyRevision).toBeGreaterThan(0);
    expect(fixture.runs.map((run) => [run.trigger, run.status])).toEqual([
      ['manual', 'failed'],
      ['scheduled', 'completed'],
    ]);
    expect(fixture.runs.every((run) => memoryOrganizerRunDetailValidationError(run) === null)).toBe(true);
    expect(fixture.runs.flatMap((run) => run.decisions).some((decision) => decision.applyState === 'applied'))
      .toBe(true);
    expect(fixture.archivedCounts).toEqual(expect.arrayContaining([
      expect.objectContaining({ scope: 'global', count: 2 }),
      expect.objectContaining({ scope: 'project', workspacePath: '/mock/workspace', count: 1 }),
    ]));
  });

  it('returns a fully detached fixture graph', () => {
    const first = createMemoryOrganizerFixtures();
    const second = createMemoryOrganizerFixtures();
    first.settings.model!.label = 'Changed';
    first.runs[1].reviewNotes.push('Changed');
    first.runs[1].decisions[1].targetDraft!.aliases.push('Changed');
    first.archivedCounts[0].count = 99;
    expect(second.settings.model!.label).toBe('Claude Sonnet');
    expect(second.runs[1].reviewNotes).not.toContain('Changed');
    expect(second.runs[1].decisions[1].targetDraft!.aliases).not.toContain('Changed');
    expect(second.archivedCounts[0].count).toBe(2);
  });
});
