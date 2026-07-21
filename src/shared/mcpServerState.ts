import type {
  McpServer,
  McpServerDraft,
  McpServerOperationInput,
  McpServerSnapshot,
  McpServerToolsResult,
} from '../domain/mcpServer';

export type McpServerTargetAction = Exclude<
  McpServerOperationInput['action'],
  'create' | 'list-tools'
>;

export interface McpServerTargetOperationState {
  pendingAction: McpServerTargetAction | 'list-tools' | null;
  failedAction: McpServerTargetAction | null;
  error: string | null;
  retryAvailable: boolean;
}

export interface McpServerToolsState {
  result: McpServerToolsResult | null;
  loading: boolean;
  error: string | null;
  stale: boolean;
}

export interface McpServerSourceIntent {
  sourceEntryId: string;
  version: number;
}

export interface McpServerState {
  snapshot: McpServerSnapshot | null;
  selectedServerId: string | null;
  selectedServer: McpServer | null;
  loading: boolean;
  loadError: string | null;
  showingRetainedData: boolean;
  createPending: boolean;
  createError: string | null;
  confirmingDeleteServerId: string | null;
  targetOperations: Readonly<Record<string, McpServerTargetOperationState>>;
  tools: McpServerToolsState;
  successMessage: string | null;
  sourceIntent: McpServerSourceIntent | null;
  draftResetVersion: number;
  refresh: () => Promise<boolean>;
  selectServer: (serverId: string | null) => boolean;
  createServer: (draft: McpServerDraft) => Promise<boolean>;
  updateServer: (serverId: string, draft: McpServerDraft) => Promise<boolean>;
  deleteServer: (serverId: string) => Promise<boolean>;
  enableServer: (serverId: string) => Promise<boolean>;
  disableServer: (serverId: string) => Promise<boolean>;
  restartServer: (serverId: string) => Promise<boolean>;
  testConnection: (serverId: string) => Promise<boolean>;
  runDiagnostics: (serverId: string) => Promise<boolean>;
  listTools: (serverId: string) => Promise<boolean>;
  retryServerOperation: (serverId: string) => Promise<boolean>;
  retryTools: () => Promise<boolean>;
  requestCreateForSource: (sourceEntryId: string) => boolean;
  consumeSourceIntent: (version: number) => void;
  clearCreateError: () => void;
  clearServerError: (serverId: string) => void;
  clearSuccessMessage: () => void;
}

export function createMcpServerToolsState(
  result: McpServerToolsResult | null,
  loading: boolean,
  error: string | null,
  stale: boolean,
): McpServerToolsState {
  return { result, loading, error, stale };
}

export function createEmptyMcpServerToolsState(): McpServerToolsState {
  return createMcpServerToolsState(null, false, null, false);
}

export function createMcpServerTargetOperationState(
  pendingAction: McpServerTargetOperationState['pendingAction'],
  failedAction: McpServerTargetAction | null,
  error: string | null,
  retryAvailable: boolean,
): McpServerTargetOperationState {
  return { pendingAction, failedAction, error, retryAvailable };
}

export function settleMcpServerTargetOperationState(
  current: McpServerTargetOperationState | null,
): McpServerTargetOperationState | null {
  return current === null
    ? null
    : createMcpServerTargetOperationState(
        null,
        current.failedAction,
        current.error,
        current.retryAvailable,
      );
}

export function settleMcpServerTargetOperations(
  current: Readonly<Record<string, McpServerTargetOperationState>>,
): Record<string, McpServerTargetOperationState> {
  return Object.fromEntries(
    Object.entries(current)
      .map(([serverId, operation]) => [
        serverId,
        settleMcpServerTargetOperationState(operation),
      ] as const)
      .filter((entry): entry is readonly [string, McpServerTargetOperationState] => (
        entry[1] !== null && (entry[1].error !== null || entry[1].retryAvailable)
      )),
  );
}

export function createMcpServerState(
  snapshot: McpServerSnapshot | null,
  selectedServerId: string | null,
  selectedServer: McpServer | null,
  loading: boolean,
  loadError: string | null,
  showingRetainedData: boolean,
  createPending: boolean,
  createError: string | null,
  confirmingDeleteServerId: string | null,
  targetOperations: Readonly<Record<string, McpServerTargetOperationState>>,
  tools: McpServerToolsState,
  successMessage: string | null,
  sourceIntent: McpServerSourceIntent | null,
  draftResetVersion: number,
  refresh: () => Promise<boolean>,
  selectServer: (serverId: string | null) => boolean,
  createServer: (draft: McpServerDraft) => Promise<boolean>,
  updateServer: (serverId: string, draft: McpServerDraft) => Promise<boolean>,
  deleteServer: (serverId: string) => Promise<boolean>,
  enableServer: (serverId: string) => Promise<boolean>,
  disableServer: (serverId: string) => Promise<boolean>,
  restartServer: (serverId: string) => Promise<boolean>,
  testConnection: (serverId: string) => Promise<boolean>,
  runDiagnostics: (serverId: string) => Promise<boolean>,
  listTools: (serverId: string) => Promise<boolean>,
  retryServerOperation: (serverId: string) => Promise<boolean>,
  retryTools: () => Promise<boolean>,
  requestCreateForSource: (sourceEntryId: string) => boolean,
  consumeSourceIntent: (version: number) => void,
  clearCreateError: () => void,
  clearServerError: (serverId: string) => void,
  clearSuccessMessage: () => void,
): McpServerState {
  return {
    snapshot,
    selectedServerId,
    selectedServer,
    loading,
    loadError,
    showingRetainedData,
    createPending,
    createError,
    confirmingDeleteServerId,
    targetOperations,
    tools,
    successMessage,
    sourceIntent,
    draftResetVersion,
    refresh,
    selectServer,
    createServer,
    updateServer,
    deleteServer,
    enableServer,
    disableServer,
    restartServer,
    testConnection,
    runDiagnostics,
    listTools,
    retryServerOperation,
    retryTools,
    requestCreateForSource,
    consumeSourceIntent,
    clearCreateError,
    clearServerError,
    clearSuccessMessage,
  };
}
