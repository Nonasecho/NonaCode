import { describe, expect, it } from 'vitest';
import type { SkillLibraryImportState } from './skillLibraryImport';
import {
  createSkillLibraryImportState,
  skillLibraryImportActions,
  skillLibraryImportReducer,
} from './skillLibraryImport';

const initial = createSkillLibraryImportState();

describe('skillLibraryImportReducer', () => {
  it('starts idle', () => {
    expect(initial).toEqual({
      directorySelecting: false,
      importPending: false,
      importError: null,
      importRetryAvailable: false,
    });
  });

  it('tracks the directory picker and the import in both directions', () => {
    expect(skillLibraryImportReducer(initial, skillLibraryImportActions.setDirectorySelecting(true)).directorySelecting).toBe(true);
    expect(skillLibraryImportReducer(initial, skillLibraryImportActions.setImportPending(true)).importPending).toBe(true);
  });

  it('records an import error and offers a retry in the same gesture', () => {
    const pending = skillLibraryImportReducer(initial, skillLibraryImportActions.setImportPending(true));
    const failed = skillLibraryImportReducer(
      skillLibraryImportReducer(pending, skillLibraryImportActions.setImportPending(false)),
      skillLibraryImportActions.setImportError('boom'),
    );
    const retryable = skillLibraryImportReducer(failed, skillLibraryImportActions.setImportRetryAvailable(true));
    expect(retryable).toEqual({
      directorySelecting: false,
      importPending: false,
      importError: 'boom',
      importRetryAvailable: true,
    });
    const cleared = skillLibraryImportReducer(retryable, skillLibraryImportActions.setImportError(null));
    expect(cleared.importError).toBeNull();
    expect(cleared.importRetryAvailable).toBe(true);
  });

  it('keeps the four fields independent', () => {
    const state: SkillLibraryImportState = {
      directorySelecting: true,
      importPending: true,
      importError: 'boom',
      importRetryAvailable: true,
    };
    expect(skillLibraryImportReducer(state, skillLibraryImportActions.setImportPending(false)).importError).toBe('boom');
    expect(skillLibraryImportReducer(state, skillLibraryImportActions.setImportError(null)).importPending).toBe(true);
    expect(skillLibraryImportReducer(state, skillLibraryImportActions.setDirectorySelecting(false)).importRetryAvailable).toBe(true);
    expect(skillLibraryImportReducer(state, skillLibraryImportActions.setImportRetryAvailable(false)).directorySelecting).toBe(true);
  });

  it('reset clears all four fields', () => {
    const busy: SkillLibraryImportState = {
      directorySelecting: true,
      importPending: true,
      importError: 'boom',
      importRetryAvailable: true,
    };
    expect(skillLibraryImportReducer(busy, skillLibraryImportActions.reset())).toEqual(initial);
  });

  it('is pure and returns the same object when nothing would change', () => {
    const frozen = Object.freeze({ ...initial }) as SkillLibraryImportState;
    const next = skillLibraryImportReducer(frozen, skillLibraryImportActions.setImportPending(true));
    expect(frozen.importPending).toBe(false);
    expect(next).not.toBe(frozen);
    expect(skillLibraryImportReducer(initial, skillLibraryImportActions.setImportPending(false))).toBe(initial);
    expect(skillLibraryImportReducer(initial, skillLibraryImportActions.setImportError(null))).toBe(initial);
  });
});
