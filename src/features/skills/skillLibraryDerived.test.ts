import { describe, expect, it } from 'vitest';
import { createSkillLibraryFixture } from '../../mocks/fixtures/skillLibraryFixtures';
import type { SkillLibraryFilters } from './skillLibraryDerived';
import { selectSkillById, selectTargetEntry, selectVisibleSkills } from './skillLibraryDerived';

const noFilters: SkillLibraryFilters = {
  query: '',
  sourceFilter: 'all',
  enablementFilter: 'all',
  healthFilter: 'all',
};

const fixture = createSkillLibraryFixture();
const snapshot = fixture.snapshot;

describe('selectSkillById', () => {
  it('returns null until a snapshot arrives', () => {
    expect(selectSkillById(null, 'anything')).toBeNull();
  });

  it('returns null when the selection points at a skill the snapshot dropped', () => {
    expect(selectSkillById(snapshot, 'no-such-skill')).toBeNull();
  });

  it('resolves the selected skill from the snapshot', () => {
    const first = snapshot.skills[0];
    expect(selectSkillById(snapshot, first.id)).toEqual(first);
  });
});

describe('selectVisibleSkills', () => {
  it('returns nothing without a snapshot', () => {
    expect(selectVisibleSkills(null, noFilters)).toEqual([]);
  });

  it('shows every skill in snapshot order when no filter is set', () => {
    const visible = selectVisibleSkills(snapshot, noFilters);
    expect(visible.map((skill) => skill.id)).toEqual(snapshot.skills.map((skill) => skill.id));
  });

  it('narrows to a subset that still contains the matching skill', () => {
    const target = snapshot.skills[0];
    const visible = selectVisibleSkills(snapshot, { ...noFilters, query: target.name });

    const visibleIds = new Set(visible.map((skill) => skill.id));
    const allIds = new Set(snapshot.skills.map((skill) => skill.id));
    expect(visibleIds.has(target.id)).toBe(true);
    expect(visibleIds.size).toBeLessThanOrEqual(allIds.size);
    for (const id of visibleIds) expect(allIds.has(id)).toBe(true);
    // order is inherited from the snapshot, never re-sorted by the filter
    expect(visible.map((skill) => skill.id)).toEqual(
      snapshot.skills.filter((skill) => visibleIds.has(skill.id)).map((skill) => skill.id),
    );
  });

  it('returns nothing when the query matches no skill', () => {
    expect(selectVisibleSkills(snapshot, { ...noFilters, query: 'zzz-no-such-skill-zzz' })).toEqual([]);
  });

  it('never widens a result when another filter is added', () => {
    const target = snapshot.skills[0];
    const base = selectVisibleSkills(snapshot, { ...noFilters, query: target.name });
    const narrowed = selectVisibleSkills(snapshot, {
      ...noFilters,
      query: target.name,
      healthFilter: target.health,
    });

    const narrowedIds = new Set(narrowed.map((skill) => skill.id));
    for (const skill of narrowed) expect(base.some((entry) => entry.id === skill.id)).toBe(true);
    expect(narrowedIds.size).toBeLessThanOrEqual(base.length);
    // the target satisfies both filters, so narrowing must not drop it
    expect(narrowedIds.has(target.id)).toBe(true);
  });
});

describe('selectTargetEntry', () => {
  it('returns null without a selection', () => {
    expect(selectTargetEntry({ a: 1 }, null)).toBeNull();
  });

  it('returns null for a selection the record does not hold', () => {
    expect(selectTargetEntry({ a: 1 }, 'b')).toBeNull();
  });

  it('returns the entry for the selected target', () => {
    expect(selectTargetEntry({ a: { revision: 3 } }, 'a')).toEqual({ revision: 3 });
  });

  it('keeps a present-but-falsy entry instead of collapsing it to null', () => {
    expect(selectTargetEntry({ a: 0 }, 'a')).toBe(0);
    expect(selectTargetEntry({ a: '' }, 'a')).toBe('');
  });
});
