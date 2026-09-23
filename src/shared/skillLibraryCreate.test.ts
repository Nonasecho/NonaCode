import { describe, expect, it } from 'vitest';
import type { SkillLibraryCreateState } from './skillLibraryCreate';
import {
  createSkillLibraryCreateState,
  skillLibraryCreateActions,
  skillLibraryCreateReducer,
} from './skillLibraryCreate';

const initial = createSkillLibraryCreateState();

describe('skillLibraryCreateReducer', () => {
  it('starts idle', () => {
    expect(initial).toEqual({ createPending: false, createError: null, createRetryAvailable: false });
  });

  it('tracks the create in both directions', () => {
    expect(skillLibraryCreateReducer(initial, skillLibraryCreateActions.setCreatePending(true)).createPending).toBe(true);
    expect(skillLibraryCreateReducer(initial, skillLibraryCreateActions.setCreatePending(false)).createPending).toBe(false);
  });

  it('reproduces the failure sequence: pending falls, error and retry rise', () => {
    const pending = skillLibraryCreateReducer(initial, skillLibraryCreateActions.setCreatePending(true));
    const failed = skillLibraryCreateReducer(
      skillLibraryCreateReducer(pending, skillLibraryCreateActions.setCreatePending(false)),
      skillLibraryCreateActions.setCreateError('boom'),
    );
    const retryable = skillLibraryCreateReducer(failed, skillLibraryCreateActions.setCreateRetryAvailable(true));
    expect(retryable).toEqual({ createPending: false, createError: 'boom', createRetryAvailable: true });

    const cleared = skillLibraryCreateReducer(retryable, skillLibraryCreateActions.setCreateError(null));
    expect(cleared.createError).toBeNull();
    expect(cleared.createRetryAvailable).toBe(true);
  });

  it('keeps the three fields independent', () => {
    const state: SkillLibraryCreateState = { createPending: true, createError: 'boom', createRetryAvailable: true };
    expect(skillLibraryCreateReducer(state, skillLibraryCreateActions.setCreatePending(false)).createError).toBe('boom');
    expect(skillLibraryCreateReducer(state, skillLibraryCreateActions.setCreateError(null)).createPending).toBe(true);
    expect(skillLibraryCreateReducer(state, skillLibraryCreateActions.setCreateRetryAvailable(false)).createError).toBe('boom');
  });

  it('reset clears all three fields', () => {
    const busy: SkillLibraryCreateState = { createPending: true, createError: 'boom', createRetryAvailable: true };
    expect(skillLibraryCreateReducer(busy, skillLibraryCreateActions.reset())).toEqual(initial);
  });

  it('is pure and returns the same object when nothing would change', () => {
    const frozen = Object.freeze({ ...initial }) as SkillLibraryCreateState;
    const next = skillLibraryCreateReducer(frozen, skillLibraryCreateActions.setCreatePending(true));
    expect(frozen.createPending).toBe(false);
    expect(next).not.toBe(frozen);
    expect(skillLibraryCreateReducer(initial, skillLibraryCreateActions.setCreatePending(false))).toBe(initial);
    expect(skillLibraryCreateReducer(initial, skillLibraryCreateActions.setCreateError(null))).toBe(initial);
  });
});
