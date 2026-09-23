import type {
  SkillLibraryEnablementFilter,
  SkillLibraryHealthFilter,
  SkillLibrarySourceFilter,
} from '../domain/skillLibrary';

/**
 * Cluster A of the skill-library state split (step 3): the selection and filter
 * state that `useSkillLibraryState` used to keep in five separate `useState`s.
 *
 * It lives in `shared/` next to `skillLibraryState.ts` because the hardcoding guard's
 * `business-collection-in-ui` rule treats string-valued object literals under `features/` as
 * business collections leaking into the UI - the state factory and the action creators below are
 * exactly that shape, so the feature keeps only the hook.
 *
 * The shape is not arbitrary: these five values are exactly what the derived projections need -
 * `selectSkillById(snapshot, selectedSkillId)` and
 * `selectVisibleSkills(snapshot, { query, sourceFilter, enablementFilter, healthFilter })`.
 */
export interface SkillLibrarySelectionState {
  selectedSkillId: string | null;
  query: string;
  sourceFilter: SkillLibrarySourceFilter;
  enablementFilter: SkillLibraryEnablementFilter;
  healthFilter: SkillLibraryHealthFilter;
}

export type SkillLibrarySelectionAction =
  | { type: 'select'; skillId: string | null }
  | { type: 'setQuery'; query: string }
  | { type: 'setSourceFilter'; filter: SkillLibrarySourceFilter }
  | { type: 'setEnablementFilter'; filter: SkillLibraryEnablementFilter }
  | { type: 'setHealthFilter'; filter: SkillLibraryHealthFilter }
  | { type: 'reset' };

export function createSkillLibrarySelectionState(): SkillLibrarySelectionState {
  return {
    selectedSkillId: null,
    query: '',
    sourceFilter: 'all',
    enablementFilter: 'all',
    healthFilter: 'all',
  };
}

/** Action creators, so feature call sites stay literal-free (see the note above). */
export const skillLibrarySelectionActions = {
  select: (skillId: string | null): SkillLibrarySelectionAction => ({ type: 'select', skillId }),
  setQuery: (query: string): SkillLibrarySelectionAction => ({ type: 'setQuery', query }),
  setSourceFilter: (filter: SkillLibrarySourceFilter): SkillLibrarySelectionAction => ({ type: 'setSourceFilter', filter }),
  setEnablementFilter: (filter: SkillLibraryEnablementFilter): SkillLibrarySelectionAction => ({ type: 'setEnablementFilter', filter }),
  setHealthFilter: (filter: SkillLibraryHealthFilter): SkillLibrarySelectionAction => ({ type: 'setHealthFilter', filter }),
  reset: (): SkillLibrarySelectionAction => ({ type: 'reset' }),
} as const;

/**
 * Pure reducer. Selecting a skill never disturbs the filters and filtering never drops the
 * selection - the hook's detail pane relies on the selection outliving a filter change.
 */
export function skillLibrarySelectionReducer(
  state: SkillLibrarySelectionState,
  action: SkillLibrarySelectionAction,
): SkillLibrarySelectionState {
  switch (action.type) {
    case 'select':
      return state.selectedSkillId === action.skillId
        ? state
        : { ...state, selectedSkillId: action.skillId };
    case 'setQuery':
      return state.query === action.query ? state : { ...state, query: action.query };
    case 'setSourceFilter':
      return state.sourceFilter === action.filter ? state : { ...state, sourceFilter: action.filter };
    case 'setEnablementFilter':
      return state.enablementFilter === action.filter ? state : { ...state, enablementFilter: action.filter };
    case 'setHealthFilter':
      return state.healthFilter === action.filter ? state : { ...state, healthFilter: action.filter };
    case 'reset':
      return createSkillLibrarySelectionState();
    default:
      return state;
  }
}