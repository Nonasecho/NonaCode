/**
 * Cluster C of the skill-library state split (step 3): the import flow's four
 * flags, which `useSkillLibraryState` kept in four separate `useState`s.
 *
 * They are one cluster because they move in one gesture: a failed import clears `importPending`,
 * records `importError` and sets `importRetryAvailable` so the UI can offer a retry, while
 * `directorySelecting` tracks the picker that precedes the whole flow. Lives in `shared/` for the
 * same reason as the A and B clusters (hardcoding guard: `business-collection-in-ui`).
 */
export interface SkillLibraryImportState {
  directorySelecting: boolean;
  importPending: boolean;
  importError: string | null;
  importRetryAvailable: boolean;
}

export type SkillLibraryImportAction =
  | { type: 'setDirectorySelecting'; value: boolean }
  | { type: 'setImportPending'; value: boolean }
  | { type: 'setImportError'; error: string | null }
  | { type: 'setImportRetryAvailable'; value: boolean }
  | { type: 'reset' };

export function createSkillLibraryImportState(): SkillLibraryImportState {
  return { directorySelecting: false, importPending: false, importError: null, importRetryAvailable: false };
}

/** Action creators, so feature call sites stay literal-free (see the note above). */
export const skillLibraryImportActions = {
  setDirectorySelecting: (value: boolean): SkillLibraryImportAction => ({ type: 'setDirectorySelecting', value }),
  setImportPending: (value: boolean): SkillLibraryImportAction => ({ type: 'setImportPending', value }),
  setImportError: (error: string | null): SkillLibraryImportAction => ({ type: 'setImportError', error }),
  setImportRetryAvailable: (value: boolean): SkillLibraryImportAction => ({ type: 'setImportRetryAvailable', value }),
  reset: (): SkillLibraryImportAction => ({ type: 'reset' }),
} as const;

/** Pure reducer; each action touches exactly one field. */
export function skillLibraryImportReducer(
  state: SkillLibraryImportState,
  action: SkillLibraryImportAction,
): SkillLibraryImportState {
  switch (action.type) {
    case 'setDirectorySelecting':
      return state.directorySelecting === action.value ? state : { ...state, directorySelecting: action.value };
    case 'setImportPending':
      return state.importPending === action.value ? state : { ...state, importPending: action.value };
    case 'setImportError':
      return state.importError === action.error ? state : { ...state, importError: action.error };
    case 'setImportRetryAvailable':
      return state.importRetryAvailable === action.value ? state : { ...state, importRetryAvailable: action.value };
    case 'reset':
      return createSkillLibraryImportState();
    default:
      return state;
  }
}
