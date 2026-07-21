import type {
  ClawHubBrowseResult,
  ClawHubConflictPolicy,
  ClawHubDetail,
  ClawHubEntryProjection,
  ClawHubMutationAction,
  ClawHubSort,
} from '../domain/clawHub';

export interface ClawHubDetailState {
  data: ClawHubDetail | null;
  loading: boolean;
  error: string | null;
  showingRetainedData: boolean;
}

export interface ClawHubTargetOperationState {
  pendingAction: ClawHubMutationAction | null;
  failedAction: ClawHubMutationAction | null;
  error: string | null;
  retryAvailable: boolean;
}

export interface ClawHubRetryIntent {
  entryId: string;
  action: ClawHubMutationAction;
  targetVersion: string;
  conflictPolicy: ClawHubConflictPolicy;
}

export interface ClawHubState {
  result: ClawHubBrowseResult | null;
  draftQuery: string;
  committedQuery: string;
  sort: ClawHubSort;
  selectedEntryId: string | null;
  selectedEntry: ClawHubEntryProjection | null;
  detail: ClawHubDetailState;
  targetVersion: string;
  conflictPolicy: ClawHubConflictPolicy;
  loading: boolean;
  browseError: string | null;
  showingRetainedData: boolean;
  targetOperations: Readonly<Record<string, ClawHubTargetOperationState>>;
  successMessage: string | null;
  libraryMutationVersion: number;
  setDraftQuery: (value: string) => void;
  submitSearch: () => Promise<boolean>;
  clearSearch: () => Promise<boolean>;
  setSort: (sort: ClawHubSort) => Promise<boolean>;
  selectEntry: (entryId: string) => void;
  setTargetVersion: (version: string) => void;
  setConflictPolicy: (policy: ClawHubConflictPolicy) => void;
  refresh: () => Promise<boolean>;
  retryDetail: () => Promise<boolean>;
  mutateSelected: () => Promise<boolean>;
  retryMutation: (entryId: string) => Promise<boolean>;
}

export function createEmptyClawHubDetailState(): ClawHubDetailState {
  return { data: null, loading: false, error: null, showingRetainedData: false };
}

export function createClawHubTargetOperationState(
  pendingAction: ClawHubMutationAction | null,
  failedAction: ClawHubMutationAction | null,
  error: string | null,
  retryAvailable: boolean,
): ClawHubTargetOperationState {
  return { pendingAction, failedAction, error, retryAvailable };
}

export function createClawHubRetryIntent(
  entryId: string,
  action: ClawHubMutationAction,
  targetVersion: string,
  conflictPolicy: ClawHubConflictPolicy,
): ClawHubRetryIntent {
  return { entryId, action, targetVersion, conflictPolicy };
}

export function createClawHubState(
  result: ClawHubBrowseResult | null,
  draftQuery: string,
  committedQuery: string,
  sort: ClawHubSort,
  selectedEntryId: string | null,
  selectedEntry: ClawHubEntryProjection | null,
  detail: ClawHubDetailState,
  targetVersion: string,
  conflictPolicy: ClawHubConflictPolicy,
  loading: boolean,
  browseError: string | null,
  showingRetainedData: boolean,
  targetOperations: Readonly<Record<string, ClawHubTargetOperationState>>,
  successMessage: string | null,
  libraryMutationVersion: number,
  setDraftQuery: (value: string) => void,
  submitSearch: () => Promise<boolean>,
  clearSearch: () => Promise<boolean>,
  setSort: (sort: ClawHubSort) => Promise<boolean>,
  selectEntry: (entryId: string) => void,
  setTargetVersion: (version: string) => void,
  setConflictPolicy: (policy: ClawHubConflictPolicy) => void,
  refresh: () => Promise<boolean>,
  retryDetail: () => Promise<boolean>,
  mutateSelected: () => Promise<boolean>,
  retryMutation: (entryId: string) => Promise<boolean>,
): ClawHubState {
  return {
    result,
    draftQuery,
    committedQuery,
    sort,
    selectedEntryId,
    selectedEntry,
    detail,
    targetVersion,
    conflictPolicy,
    loading,
    browseError,
    showingRetainedData,
    targetOperations,
    successMessage,
    libraryMutationVersion,
    setDraftQuery,
    submitSearch,
    clearSearch,
    setSort,
    selectEntry,
    setTargetVersion,
    setConflictPolicy,
    refresh,
    retryDetail,
    mutateSelected,
    retryMutation,
  };
}
