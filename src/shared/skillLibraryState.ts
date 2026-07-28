import type {
  SkillLibraryCapabilities,
  SkillLibraryEnablementAction,
  SkillLibraryEnablementFilter,
  SkillLibraryHealthFilter,
  SkillLibraryItem,
  SkillLibraryPreview,
  SkillLibrarySnapshot,
  SkillLibrarySourceFilter,
  SkillLibrarySurfaceCapabilities,
} from '../domain/skillLibrary';
import { skillLibrarySurfaceCapabilities } from '../domain/skillLibrary';
import type {
  SkillLibraryCreateInput,
  SkillValidationReport,
  SkillPackageArtifact,
} from '../domain/skillAuthoring';

export type SkillLibraryTargetAction = SkillLibraryEnablementAction | 'validate' | 'package' | 'delete';

export type SkillLibraryCreateDraft = Omit<
  SkillLibraryCreateInput,
  'action' | 'expectedCatalogRevision'
>;

export interface SkillLibraryTargetOperationState {
  pendingAction: SkillLibraryTargetAction | null;
  failedAction: SkillLibraryTargetAction | null;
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
  /** 当前组合实现声明的能力；决定哪些面板可达。 */
  capabilities: SkillLibraryCapabilities;
  /** 由 capabilities 推导，永远不会与其不一致。 */
  surfaces: SkillLibrarySurfaceCapabilities;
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
  createPending: boolean;
  createError: string | null;
  createRetryAvailable: boolean;
  validationReports: Readonly<Record<string, SkillValidationReport>>;
  packageArtifacts: Readonly<Record<string, SkillPackageArtifact>>;
  selectedValidationReport: SkillValidationReport | null;
  selectedPackageArtifact: SkillPackageArtifact | null;
  libraryMutationVersion: number;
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
  createSkill: (draft: SkillLibraryCreateDraft) => Promise<boolean>;
  retryCreate: () => Promise<boolean>;
  clearCreateError: () => void;
  validateSkill: (skillId: string) => Promise<boolean>;
  retryValidation: (skillId: string) => Promise<boolean>;
  packageSkill: (skillId: string) => Promise<boolean>;
  retryPackage: (skillId: string) => Promise<boolean>;
  deleteSkill: (skillId: string) => Promise<boolean>;
  retryDelete: (skillId: string) => Promise<boolean>;
}

export function createEmptySkillLibraryPreviewState(): SkillLibraryPreviewState {
  return { data: null, loading: false, error: null, showingRetainedData: false };
}

export function createSkillLibraryTargetOperationState(
  pendingAction: SkillLibraryTargetAction | null,
  failedAction: SkillLibraryTargetAction | null,
  error: string | null,
  retryAvailable: boolean,
): SkillLibraryTargetOperationState {
  return { pendingAction, failedAction, error, retryAvailable };
}

export interface SkillLibraryStateExtras {
  createPending: boolean;
  createError: string | null;
  createRetryAvailable: boolean;
  validationReports: Readonly<Record<string, SkillValidationReport>>;
  packageArtifacts: Readonly<Record<string, SkillPackageArtifact>>;
  selectedValidationReport: SkillValidationReport | null;
  selectedPackageArtifact: SkillPackageArtifact | null;
  libraryMutationVersion: number;
  createSkill: (draft: SkillLibraryCreateDraft) => Promise<boolean>;
  retryCreate: () => Promise<boolean>;
  clearCreateError: () => void;
  validateSkill: (skillId: string) => Promise<boolean>;
  retryValidation: (skillId: string) => Promise<boolean>;
  packageSkill: (skillId: string) => Promise<boolean>;
  retryPackage: (skillId: string) => Promise<boolean>;
  deleteSkill: (skillId: string) => Promise<boolean>;
  retryDelete: (skillId: string) => Promise<boolean>;
}

export function createEmptySkillLibraryStateExtras(): SkillLibraryStateExtras {
  return {
    createPending: false,
    createError: null,
    createRetryAvailable: false,
    validationReports: {},
    packageArtifacts: {},
    selectedValidationReport: null,
    selectedPackageArtifact: null,
    libraryMutationVersion: 0,
    createSkill: async () => false,
    retryCreate: async () => false,
    clearCreateError: () => undefined,
    validateSkill: async () => false,
    retryValidation: async () => false,
    packageSkill: async () => false,
    retryPackage: async () => false,
    deleteSkill: async () => false,
    retryDelete: async () => false,
  };
}

export function createSkillLibraryState(
  snapshot: SkillLibrarySnapshot | null,
  capabilities: SkillLibraryCapabilities,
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
  extras: SkillLibraryStateExtras = createEmptySkillLibraryStateExtras(),
): SkillLibraryState {
  return {
    snapshot,
    capabilities,
    surfaces: skillLibrarySurfaceCapabilities(capabilities),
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
    createPending: extras.createPending,
    createError: extras.createError,
    createRetryAvailable: extras.createRetryAvailable,
    validationReports: extras.validationReports,
    packageArtifacts: extras.packageArtifacts,
    selectedValidationReport: extras.selectedValidationReport,
    selectedPackageArtifact: extras.selectedPackageArtifact,
    libraryMutationVersion: extras.libraryMutationVersion,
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
    createSkill: extras.createSkill,
    retryCreate: extras.retryCreate,
    clearCreateError: extras.clearCreateError,
    validateSkill: extras.validateSkill,
    retryValidation: extras.retryValidation,
    packageSkill: extras.packageSkill,
    retryPackage: extras.retryPackage,
    deleteSkill: extras.deleteSkill,
    retryDelete: extras.retryDelete,
  };
}
