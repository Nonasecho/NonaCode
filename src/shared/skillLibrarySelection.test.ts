import { describe, expect, it } from 'vitest';
import type { SkillLibrarySelectionState } from './skillLibrarySelection';
import {
  createSkillLibrarySelectionState,
  skillLibrarySelectionActions,
  skillLibrarySelectionReducer,
} from './skillLibrarySelection';

const initial = createSkillLibrarySelectionState();

describe('skillLibrarySelectionReducer', () => {
  it('starts with no selection and every filter wide open', () => {
    expect(initial).toEqual({
      selectedSkillId: null,
      query: '',
      sourceFilter: 'all',
      enablementFilter: 'all',
      healthFilter: 'all',
    });
  });

  it('selects a skill and can clear the selection again', () => {
    const selected = skillLibrarySelectionReducer(initial, skillLibrarySelectionActions.select('alpha'));
    expect(selected.selectedSkillId).toBe('alpha');
    expect(
      skillLibrarySelectionReducer(selected, skillLibrarySelectionActions.select(null)).selectedSkillId,
    ).toBeNull();
  });

  it('applies each filter', () => {
    expect(skillLibrarySelectionReducer(initial, skillLibrarySelectionActions.setQuery('lint')).query).toBe('lint');
    expect(
      skillLibrarySelectionReducer(initial, skillLibrarySelectionActions.setSourceFilter('clawhub')).sourceFilter,
    ).toBe('clawhub');
    expect(
      skillLibrarySelectionReducer(initial, skillLibrarySelectionActions.setEnablementFilter('always-on')).enablementFilter,
    ).toBe('always-on');
    expect(
      skillLibrarySelectionReducer(initial, skillLibrarySelectionActions.setHealthFilter('all')).healthFilter,
    ).toBe('all');
  });

  it('keeps the selection when the filters change', () => {
    const selected = skillLibrarySelectionReducer(initial, skillLibrarySelectionActions.select('beta'));
    const filtered = skillLibrarySelectionReducer(selected, skillLibrarySelectionActions.setQuery('nothing-matches'));
    expect(filtered.selectedSkillId).toBe('beta');
    expect(filtered.query).toBe('nothing-matches');
  });

  it('keeps the filters when the selection changes', () => {
    const filtered = skillLibrarySelectionReducer(initial, skillLibrarySelectionActions.setQuery('lint'));
    const selected = skillLibrarySelectionReducer(filtered, skillLibrarySelectionActions.select('gamma'));
    expect(selected.query).toBe('lint');
    expect(selected.selectedSkillId).toBe('gamma');
  });

  it('reset clears both the selection and the filters', () => {
    const busy = skillLibrarySelectionReducer(
      skillLibrarySelectionReducer(initial, skillLibrarySelectionActions.select('delta')),
      skillLibrarySelectionActions.setQuery('lint'),
    );
    expect(skillLibrarySelectionReducer(busy, skillLibrarySelectionActions.reset())).toEqual(initial);
  });

  it('is pure: it never mutates the state it was given', () => {
    const frozen = Object.freeze({ ...initial }) as SkillLibrarySelectionState;
    const next = skillLibrarySelectionReducer(frozen, skillLibrarySelectionActions.setQuery('lint'));
    expect(frozen.query).toBe('');
    expect(next).not.toBe(frozen);
    expect(next.query).toBe('lint');
  });

  it('returns the same object when nothing would change', () => {
    expect(skillLibrarySelectionReducer(initial, skillLibrarySelectionActions.setQuery(''))).toBe(initial);
    expect(skillLibrarySelectionReducer(initial, skillLibrarySelectionActions.select(null))).toBe(initial);
  });

  it('every action creator produces a frozen-shape action the reducer understands', () => {
    const actions = [
      skillLibrarySelectionActions.select('x'),
      skillLibrarySelectionActions.setQuery('q'),
      skillLibrarySelectionActions.setSourceFilter('all'),
      skillLibrarySelectionActions.setEnablementFilter('all'),
      skillLibrarySelectionActions.setHealthFilter('all'),
      skillLibrarySelectionActions.reset(),
    ];
    for (const action of actions) {
      expect(skillLibrarySelectionReducer(initial, action)).not.toBeUndefined();
    }
  });
});
