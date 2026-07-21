import type {
  SkillLibraryEnablementAction,
  SkillLibraryEnablementFilter,
  SkillLibraryHealthFilter,
  SkillLibraryItem,
  SkillLibraryPreview,
  SkillLibrarySnapshot,
  SkillLibrarySourceFilter,
} from '../domain/skillLibrary';

export interface SkillLibraryTargetOperationState {
  pendingAction: SkillLibraryEnablementAction | null;
  failedAction: SkillLibraryEnablementAction | null;
  error: string | null;
  retryAvailable: boolean;
}

export interface SkillLibraryPreviewState {
  data: SkillLibraryPreview | null;
  loading: boolean;
  error: string | null;
  showingRetainedData: boolean;
}

export interface SkillLibraryState {
  snapshot: SkillLibrarySnapshot | null;
  visibleSkills: SkillLibraryItem[];
  selectedSkillId: string | null;
  selectedSkill: SkillLibraryItem | null;
  query: string;
  sourceFilter: SkillLibrarySourceFilter;
  enablementFilter: SkillLibraryEnablementFilter;
  healthFilter: SkillLibraryHealthFilter;
  loading: boolean;
  loadError: string | null;
  showingRetainedData: boolean;
  targetOperations: Readonly<Record<string, SkillLibraryTargetOperationState>>;
  preview: SkillLibraryPreviewState;
  directorySelecting: boolean;
  importPending: boolean;
  importError: string | null;
  importRetryAvailable: boolean;
  successMessage: string | null;
  setQuery: (value: string) => void;
  setSourceFilter: (value: SkillLibrarySourceFilter) => void;
  setEnablementFilter: (value: SkillLibraryEnablementFilter) => void;
  setHealthFilter: (value: SkillLibraryHealthFilter) => void;
  clearFilters: () => void;
  selectSkill: (skillId: string) => void;
  refresh: () => Promise<boolean>;
  setEnablement: (skillId: string, action: SkillLibraryEnablementAction) => Promise<boolean>;
  retryEnablement: (skillId: string) => Promise<boolean>;
  retryPreview: () => Promise<boolean>;
  importFromDirectory: () => Promise<boolean>;
  retryImport: () => Promise<boolean>;
  clearImportError: () => void;
}

export function createEmptySkillLibraryPreviewState(): SkillLibraryPreviewState {
  return { data: null, loading: false, error: null, showingRetainedData: false };
}

export function createSkillLibraryTargetOperationState(
  pendingAction: SkillLibraryEnablementAction | null,
  failedAction: SkillLibraryEnablementAction | null,
  error: string | null,
  retryAvailable: boolean,
): SkillLibraryTargetOperationState {
  return { pendingAction, failedAction, error, retryAvailable };
}

export function createSkillLibraryState(
  snapshot: SkillLibrarySnapshot | null,
  visibleSkills: SkillLibraryItem[],
  selectedSkillId: string | null,
  selectedSkill: SkillLibraryItem | null,
  query: string,
  sourceFilter: SkillLibrarySourceFilter,
  enablementFilter: SkillLibraryEnablementFilter,
  healthFilter: SkillLibraryHealthFilter,
  loading: boolean,
  loadError: string | null,
  showingRetainedData: boolean,
  targetOperations: Readonly<Record<string, SkillLibraryTargetOperationState>>,
  preview: SkillLibraryPreviewState,
  directorySelecting: boolean,
  importPending: boolean,
  importError: string | null,
  importRetryAvailable: boolean,
  successMessage: string | null,
  setQuery: (value: string) => void,
  setSourceFilter: (value: SkillLibrarySourceFilter) => void,
  setEnablementFilter: (value: SkillLibraryEnablementFilter) => void,
  setHealthFilter: (value: SkillLibraryHealthFilter) => void,
  clearFilters: () => void,
  selectSkill: (skillId: string) => void,
  refresh: () => Promise<boolean>,
  setEnablement: (skillId: string, action: SkillLibraryEnablementAction) => Promise<boolean>,
  retryEnablement: (skillId: string) => Promise<boolean>,
  retryPreview: () => Promise<boolean>,
  importFromDirectory: () => Promise<boolean>,
  retryImport: () => Promise<boolean>,
  clearImportError: () => void,
): SkillLibraryState {
  return {
    snapshot,
    visibleSkills,
    selectedSkillId,
    selectedSkill,
    query,
    sourceFilter,
    enablementFilter,
    healthFilter,
    loading,
    loadError,
    showingRetainedData,
    targetOperations,
    preview,
    directorySelecting,
    importPending,
    importError,
    importRetryAvailable,
    successMessage,
    setQuery,
    setSourceFilter,
    setEnablementFilter,
    setHealthFilter,
    clearFilters,
    selectSkill,
    refresh,
    setEnablement,
    retryEnablement,
    retryPreview,
    importFromDirectory,
    retryImport,
    clearImportError,
  };
}
