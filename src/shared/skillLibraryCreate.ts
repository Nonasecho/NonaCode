/**
 * Cluster D of the skill-library state split (step 3): the create flow's three
 * flags, mirroring cluster C (`skillLibraryImport.ts`) one level down the same surface.
 *
 * A failed create clears `createPending`, records `createError` and sets `createRetryAvailable`.
 * Lives in `shared/` for the same reason as clusters A-C (hardcoding guard:
 * `business-collection-in-ui` treats string-valued object literals under `features/` as leaks).
 */
export interface SkillLibraryCreateState {
  createPending: boolean;
  createError: string | null;
  createRetryAvailable: boolean;
}

export type SkillLibraryCreateAction =
  | { type: 'setCreatePending'; value: boolean }
  | { type: 'setCreateError'; error: string | null }
  | { type: 'setCreateRetryAvailable'; value: boolean }
  | { type: 'reset' };

export function createSkillLibraryCreateState(): SkillLibraryCreateState {
  return { createPending: false, createError: null, createRetryAvailable: false };
}

/** Action creators, so feature call sites stay literal-free (see the note above). */
export const skillLibraryCreateActions = {
  setCreatePending: (value: boolean): SkillLibraryCreateAction => ({ type: 'setCreatePending', value }),
  setCreateError: (error: string | null): SkillLibraryCreateAction => ({ type: 'setCreateError', error }),
  setCreateRetryAvailable: (value: boolean): SkillLibraryCreateAction => ({ type: 'setCreateRetryAvailable', value }),
  reset: (): SkillLibraryCreateAction => ({ type: 'reset' }),
} as const;

/** Pure reducer; each action touches exactly one field. */
export function skillLibraryCreateReducer(
  state: SkillLibraryCreateState,
  action: SkillLibraryCreateAction,
): SkillLibraryCreateState {
  switch (action.type) {
    case 'setCreatePending':
      return state.createPending === action.value ? state : { ...state, createPending: action.value };
    case 'setCreateError':
      return state.createError === action.error ? state : { ...state, createError: action.error };
    case 'setCreateRetryAvailable':
      return state.createRetryAvailable === action.value ? state : { ...state, createRetryAvailable: action.value };
    case 'reset':
      return createSkillLibraryCreateState();
    default:
      return state;
  }
}
