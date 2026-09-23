import { describe, expect, it } from 'vitest';
import type { SkillLibraryLoadingState } from './skillLibraryLoading';
import {
  createSkillLibraryLoadingState,
  skillLibraryLoadingActions,
  skillLibraryLoadingReducer,
} from './skillLibraryLoading';

const initial = createSkillLibraryLoadingState();

describe('skillLibraryLoadingReducer', () => {
  it('starts idle, without an error and without retained data', () => {
    expect(initial).toEqual({ loading: false, loadError: null, showingRetainedData: false });
  });

  it('tracks the loading flag in both directions', () => {
    const started = skillLibraryLoadingReducer(initial, skillLibraryLoadingActions.setLoading(true));
    expect(started.loading).toBe(true);
    expect(skillLibraryLoadingReducer(started, skillLibraryLoadingActions.setLoading(false)).loading).toBe(false);
  });

  it('records and clears a load error', () => {
    const failed = skillLibraryLoadingReducer(initial, skillLibraryLoadingActions.setLoadError('boom'));
    expect(failed.loadError).toBe('boom');
    expect(skillLibraryLoadingReducer(failed, skillLibraryLoadingActions.setLoadError(null)).loadError).toBeNull();
  });

  it('reproduces the failure path: loading clears while the error and retained flag are set', () => {
    const loading = skillLibraryLoadingReducer(initial, skillLibraryLoadingActions.setLoading(true));
    const retained = skillLibraryLoadingReducer(loading, skillLibraryLoadingActions.setShowingRetainedData(true));
    const failed = skillLibraryLoadingReducer(
      skillLibraryLoadingReducer(retained, skillLibraryLoadingActions.setLoading(false)),
      skillLibraryLoadingActions.setLoadError('boom'),
    );
    expect(failed).toEqual({ loading: false, loadError: 'boom', showingRetainedData: true });
  });

  it('keeps each field independent: setting one never disturbs the others', () => {
    const state = { loading: true, loadError: 'boom', showingRetainedData: true };
    expect(skillLibraryLoadingReducer(state, skillLibraryLoadingActions.setLoading(false)).loadError).toBe('boom');
    expect(skillLibraryLoadingReducer(state, skillLibraryLoadingActions.setLoadError(null)).showingRetainedData).toBe(true);
    expect(skillLibraryLoadingReducer(state, skillLibraryLoadingActions.setShowingRetainedData(false)).loading).toBe(true);
  });

  it('reset clears all three fields', () => {
    const busy = { loading: true, loadError: 'boom', showingRetainedData: true };
    expect(skillLibraryLoadingReducer(busy, skillLibraryLoadingActions.reset())).toEqual(initial);
  });

  it('is pure: it never mutates the state it was given', () => {
    const frozen = Object.freeze({ ...initial }) as SkillLibraryLoadingState;
    const next = skillLibraryLoadingReducer(frozen, skillLibraryLoadingActions.setLoading(true));
    expect(frozen.loading).toBe(false);
    expect(next).not.toBe(frozen);
  });

  it('returns the same object when nothing would change', () => {
    expect(skillLibraryLoadingReducer(initial, skillLibraryLoadingActions.setLoading(false))).toBe(initial);
    expect(skillLibraryLoadingReducer(initial, skillLibraryLoadingActions.setLoadError(null))).toBe(initial);
  });
});
