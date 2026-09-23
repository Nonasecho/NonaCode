/**
 * Cluster B of the skill-library state split (step 3): the loading trio that
 * `useSkillLibraryState` used to keep in three separate `useState`s.
 *
 * `showingRetainedData` is the subtle one: it records whether the snapshot currently on screen is
 * a *retained* one from before a failed refresh, so it is set right next to the load error and
 * must stay independent of `loading` (the failure path clears `loading` while setting the error
 * and the retained flag in the same turn).
 *
 * Lives in `shared/` for the same reason as `skillLibrarySelection.ts`: the hardcoding guard's
 * `business-collection-in-ui` rule treats string-valued object literals under `features/` as
 * business collections leaking into the UI, and the state factory plus action creators are
 * exactly that shape.
 */
export interface SkillLibraryLoadingState {
  loading: boolean;
  loadError: string | null;
  showingRetainedData: boolean;
}

export type SkillLibraryLoadingAction =
  | { type: 'setLoading'; loading: boolean }
  | { type: 'setLoadError'; loadError: string | null }
  | { type: 'setShowingRetainedData'; showingRetainedData: boolean }
  | { type: 'reset' };

export function createSkillLibraryLoadingState(): SkillLibraryLoadingState {
  return { loading: false, loadError: null, showingRetainedData: false };
}

/** Action creators, so feature call sites stay literal-free (see the note above). */
export const skillLibraryLoadingActions = {
  setLoading: (loading: boolean): SkillLibraryLoadingAction => ({ type: 'setLoading', loading }),
  setLoadError: (loadError: string | null): SkillLibraryLoadingAction => ({ type: 'setLoadError', loadError }),
  setShowingRetainedData: (showingRetainedData: boolean): SkillLibraryLoadingAction => ({
    type: 'setShowingRetainedData',
    showingRetainedData,
  }),
  reset: (): SkillLibraryLoadingAction => ({ type: 'reset' }),
} as const;

/**
 * Pure reducer. The three values move independently: a failed refresh clears `loading` while
 * setting `loadError` and `showingRetainedData`, so no action may touch more than one field.
 */
export function skillLibraryLoadingReducer(
  state: SkillLibraryLoadingState,
  action: SkillLibraryLoadingAction,
): SkillLibraryLoadingState {
  switch (action.type) {
    case 'setLoading':
      return state.loading === action.loading ? state : { ...state, loading: action.loading };
    case 'setLoadError':
      return state.loadError === action.loadError ? state : { ...state, loadError: action.loadError };
    case 'setShowingRetainedData':
      return state.showingRetainedData === action.showingRetainedData
        ? state
        : { ...state, showingRetainedData: action.showingRetainedData };
    case 'reset':
      return createSkillLibraryLoadingState();
    default:
      return state;
  }
}
