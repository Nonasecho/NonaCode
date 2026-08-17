import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ConfirmPort } from '../../contracts/PlatformPort';
import type { McpServerService } from '../../contracts/McpServerService';
import {
  canDeleteMcpServer,
  canDiagnoseMcpServer,
  canDisableMcpServer,
  canEnableMcpServer,
  canListMcpServerTools,
  canRestartMcpServer,
  canTestMcpServer,
  canUpdateMcpServer,
  cloneRetriableMcpServerOperationInput,
  createMcpServerCreateInput,
  createMcpServerDeleteInput,
  createMcpServerDiagnoseInput,
  createMcpServerDisableInput,
  createMcpServerEnableInput,
  createMcpServerListToolsInput,
  createMcpServerRestartInput,
  createMcpServerTestInput,
  createMcpServerUpdateInput,
  MCP_SERVER_ID_MAX_LENGTH,
  mergeMcpServerCanonicalResult,
  type McpServer,
  type McpServerCanonicalMutationResult,
  type McpServerCreateInput,
  type McpServerDeleteInput,
  type McpServerDiagnoseInput,
  type McpServerDisableInput,
  type McpServerDraft,
  type McpServerEnableInput,
  type McpServerListToolsInput,
  type McpServerOperationInput,
  type McpServerRestartInput,
  type McpServerSnapshot,
  type McpServerTestInput,
  type McpServerUpdateInput,
  type RetriableMcpServerOperationInput,
} from '../../domain/mcpServer';
import {
  createEmptyMcpServerToolsState,
  createMcpServerState,
  createMcpServerTargetOperationState,
  createMcpServerToolsState,
  settleMcpServerTargetOperationState,
  settleMcpServerTargetOperations,
  type McpServerSourceIntent,
  type McpServerState,
  type McpServerTargetAction,
  type McpServerTargetOperationState,
  type McpServerToolsState,
} from '../../shared/mcpServerState';
import { McpServerController } from './McpServerController';
import { useI18n, type Translate } from '../../i18n';

type McpServerCanonicalMutationInput = Exclude<McpServerOperationInput, McpServerListToolsInput>;

export type {
  McpServerSourceIntent,
  McpServerState,
  McpServerTargetAction,
  McpServerTargetOperationState,
  McpServerToolsState,
} from '../../shared/mcpServerState';

export function useMcpServerState(
  service: McpServerService,
  confirmPort: ConfirmPort,
  active: boolean,
): McpServerState {
  const { t } = useI18n();
  const controller = useMemo(() => new McpServerController(service), [service]);
  const [snapshot, setSnapshot] = useState<McpServerSnapshot | null>(null);
  const [selectedServerId, setSelectedServerId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showingRetainedData, setShowingRetainedData] = useState(false);
  const [createPending, setCreatePending] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [confirmingDeleteServerId, setConfirmingDeleteServerId] = useState<string | null>(null);
  const [targetOperations, setTargetOperations] = useState<
    Record<string, McpServerTargetOperationState>
  >({});
  const [tools, setTools] = useState<McpServerToolsState>(createEmptyMcpServerToolsState);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [sourceIntent, setSourceIntent] = useState<McpServerSourceIntent | null>(null);
  const [draftResetVersion, setDraftResetVersion] = useState(0);

  const activeRef = useRef(active);
  const serviceIdentityRef = useRef(service);
  const projectionEpochRef = useRef(0);
  const snapshotRef = useRef<McpServerSnapshot | null>(null);
  const selectedServerIdRef = useRef<string | null>(null);
  const loadTokenRef = useRef<symbol | null>(null);
  const membershipTokenRef = useRef<symbol | null>(null);
  const targetTokensRef = useRef(new Map<string, symbol>());
  const retryInputsRef = useRef(new Map<string, RetriableMcpServerOperationInput>());
  const retryActionsRef = useRef(new Map<string, 'test-connection' | 'run-diagnostics'>());
  const targetOperationsRef = useRef<Record<string, McpServerTargetOperationState>>({});
  const deleteConfirmationRef = useRef<{ serverId: string; token: symbol } | null>(null);
  const toolsRef = useRef<McpServerToolsState>(createEmptyMcpServerToolsState());
  const toolsTokenRef = useRef<symbol | null>(null);
  const sourceIntentRef = useRef<McpServerSourceIntent | null>(null);
  const sourceIntentVersionRef = useRef(0);

  activeRef.current = active;

  const replaceTargetOperations = useCallback((next: Record<string, McpServerTargetOperationState>) => {
    targetOperationsRef.current = next;
    setTargetOperations(next);
  }, []);

  const updateTargetOperation = useCallback((
    serverId: string,
    update: (
      current: McpServerTargetOperationState | null,
    ) => McpServerTargetOperationState | null,
  ) => {
    const nextValue = update(targetOperationsRef.current[serverId] ?? null);
    const next = { ...targetOperationsRef.current };
    if (nextValue === null) delete next[serverId];
    else next[serverId] = nextValue;
    replaceTargetOperations(next);
  }, [replaceTargetOperations]);

  const replaceTools = useCallback((next: McpServerToolsState) => {
    toolsRef.current = next;
    setTools(next);
  }, []);

  const clearTools = useCallback(() => {
    toolsTokenRef.current = null;
    replaceTools(createEmptyMcpServerToolsState());
  }, [replaceTools]);

  const replaceSourceIntent = useCallback((next: McpServerSourceIntent | null) => {
    sourceIntentRef.current = next;
    setSourceIntent(next);
  }, []);

  const cancelSelectedProjection = useCallback((serverId: string) => {
    controller.cancelServer(serverId);
    targetTokensRef.current.delete(serverId);
    retryInputsRef.current.delete(serverId);
    retryActionsRef.current.delete(serverId);
    updateTargetOperation(serverId, () => null);
  }, [controller, updateTargetOperation]);

  const commitSelection = useCallback((nextServerId: string | null) => {
    const previousServerId = selectedServerIdRef.current;
    if (previousServerId === nextServerId) return;
    if (previousServerId !== null) cancelSelectedProjection(previousServerId);
    selectedServerIdRef.current = nextServerId;
    setSelectedServerId(nextServerId);
    clearTools();
    if (deleteConfirmationRef.current?.serverId === previousServerId) {
      deleteConfirmationRef.current = null;
      setConfirmingDeleteServerId(null);
    }
  }, [cancelSelectedProjection, clearTools]);

  const applySnapshot = useCallback((next: McpServerSnapshot, preferredServerId?: string | null) => {
    snapshotRef.current = next;
    setSnapshot(next);

    const availableIds = new Set(next.servers.map((server) => server.id));
    for (const serverId of Object.keys(targetOperationsRef.current)) {
      if (!availableIds.has(serverId)) {
        controller.cancelServer(serverId);
        targetTokensRef.current.delete(serverId);
        retryInputsRef.current.delete(serverId);
        retryActionsRef.current.delete(serverId);
      }
    }
    const prunedOperations = Object.fromEntries(
      Object.entries(targetOperationsRef.current).filter(([serverId]) => availableIds.has(serverId)),
    );
    if (Object.keys(prunedOperations).length !== Object.keys(targetOperationsRef.current).length) {
      replaceTargetOperations(prunedOperations);
    }

    const currentSelection = selectedServerIdRef.current;
    const nextSelection = preferredServerId !== undefined && preferredServerId !== null
      && availableIds.has(preferredServerId)
      ? preferredServerId
      : currentSelection !== null && availableIds.has(currentSelection)
        ? currentSelection
        : next.servers[0]?.id ?? null;
    commitSelection(nextSelection);

    if (nextSelection !== null && toolsRef.current.result !== null) {
      const selected = next.servers.find((server) => server.id === nextSelection);
      const toolsResult = toolsRef.current.result;
      if (selected === undefined || toolsResult.serverId !== nextSelection) {
        clearTools();
      } else if (selected.revision !== toolsResult.serverRevision
        || !canListMcpServerTools(selected)) {
        replaceTools(createMcpServerToolsState(
          toolsRef.current.result,
          false,
          toolsRef.current.error,
          true,
        ));
      }
    }

    const intent = sourceIntentRef.current;
    if (intent !== null
      && !next.installedSources.some((source) => source.id === intent.sourceEntryId)) {
      replaceSourceIntent(null);
      setCreateError(t('mcp.error.sourceUnavailable'));
    }
  }, [clearTools, commitSelection, controller, replaceSourceIntent, replaceTargetOperations, replaceTools, t]);

  const refresh = useCallback(async (): Promise<boolean> => {
    if (!activeRef.current) return false;
    const token = Symbol('mcp-server-load');
    const projectionEpoch = projectionEpochRef.current;
    loadTokenRef.current = token;
    setLoading(true);
    setLoadError(null);
    setShowingRetainedData(false);
    try {
      const next = await controller.load();
      if (next === null
        || loadTokenRef.current !== token
        || projectionEpochRef.current !== projectionEpoch
        || !activeRef.current) return false;
      applySnapshot(next);
      return true;
    } catch {
      if (loadTokenRef.current === token
        && projectionEpochRef.current === projectionEpoch
        && activeRef.current) {
        setLoadError(t('mcp.error.serverLoad'));
        setShowingRetainedData(snapshotRef.current !== null);
      }
      return false;
    } finally {
      if (loadTokenRef.current === token) {
        loadTokenRef.current = null;
        setLoading(false);
      }
    }
  }, [applySnapshot, controller, t]);

  const recordTargetFailure = useCallback((
    serverId: string,
    action: McpServerTargetAction,
    _cause: unknown,
    retryAvailable: boolean,
  ) => {
    updateTargetOperation(serverId, (current) => createMcpServerTargetOperationState(
      current?.pendingAction ?? null,
      action,
      mcpServerOperationErrorMessage(action, t),
      retryAvailable,
    ));
  }, [t, updateTargetOperation]);

  const runCanonicalOperation = useCallback(async (
    input: McpServerCanonicalMutationInput,
  ): Promise<boolean> => {
    if (!activeRef.current || snapshotRef.current === null) return false;
    if (!operationInputMatchesSnapshot(snapshotRef.current, input)) return false;
    const targetId = input.action === 'create' ? null : input.serverId;
    const targetAction = input.action === 'create' ? null : input.action;
    const usesMembership = input.action === 'create' || input.action === 'delete';
    if ((usesMembership && membershipTokenRef.current !== null)
      || (targetId !== null && targetTokensRef.current.has(targetId))) return false;

    const token = Symbol(`mcp-server-${input.action}`);
    const projectionEpoch = projectionEpochRef.current;
    if (usesMembership) membershipTokenRef.current = token;
    if (targetId === null) {
      setCreatePending(true);
      setCreateError(null);
    } else {
      targetTokensRef.current.set(targetId, token);
      retryInputsRef.current.delete(targetId);
      retryActionsRef.current.delete(targetId);
      updateTargetOperation(targetId, () => createMcpServerTargetOperationState(
        targetAction,
        null,
        null,
        false,
      ));
    }
    setSuccessMessage(null);

    try {
      const result = await invokeCanonicalOperation(controller, input);
      if (result === null
        || projectionEpochRef.current !== projectionEpoch
        || !activeRef.current
        || (usesMembership && membershipTokenRef.current !== token)
        || (targetId !== null && targetTokensRef.current.get(targetId) !== token)) return false;
      const current = snapshotRef.current;
      if (current === null || !operationInputMatchesSnapshot(current, input)) {
        void refresh();
        return false;
      }
      const next = mergeMcpServerCanonicalResult(current, result);
      applySnapshot(next, result.action === 'create' ? result.server.id : undefined);
      if (targetId !== null) {
        retryInputsRef.current.delete(targetId);
        retryActionsRef.current.delete(targetId);
        updateTargetOperation(targetId, () => null);
      }
      if (result.action === 'create') replaceSourceIntent(null);
      setSuccessMessage(successMessageForAction(result.action, t));
      return true;
    } catch (cause) {
      if (projectionEpochRef.current === projectionEpoch
        && activeRef.current
        && (!usesMembership || membershipTokenRef.current === token)
        && (targetId === null || targetTokensRef.current.get(targetId) === token)) {
        if (targetId === null) {
          setCreateError(mcpServerCanonicalErrorMessage(input.action, t));
        } else {
          if (targetAction === null) return false;
          const retryInput = cloneRetriableMcpServerOperationInput(input);
          if (retryInput !== null) retryInputsRef.current.set(targetId, retryInput);
          if (input.action === 'test-connection' || input.action === 'run-diagnostics') {
            retryActionsRef.current.set(targetId, input.action);
          }
          recordTargetFailure(
            targetId,
            targetAction,
            cause,
            retryInput !== null
              || input.action === 'test-connection'
              || input.action === 'run-diagnostics',
          );
        }
      }
      return false;
    } finally {
      if (usesMembership && membershipTokenRef.current === token) {
        membershipTokenRef.current = null;
        if (targetId === null) setCreatePending(false);
      }
      if (targetId !== null && targetTokensRef.current.get(targetId) === token) {
        targetTokensRef.current.delete(targetId);
        updateTargetOperation(targetId, settleMcpServerTargetOperationState);
      }
    }
  }, [applySnapshot, controller, recordTargetFailure, refresh, replaceSourceIntent, t, updateTargetOperation]);

  const selectServer = useCallback((serverId: string | null): boolean => {
    if (serverId !== null
      && !snapshotRef.current?.servers.some((server) => server.id === serverId)) return false;
    commitSelection(serverId);
    return true;
  }, [commitSelection]);

  const createServer = useCallback(async (draft: McpServerDraft): Promise<boolean> => {
    const current = snapshotRef.current;
    if (!activeRef.current || current === null) return false;
    try {
      return await runCanonicalOperation(createMcpServerCreateInput(draft, current.catalogRevision));
    } catch (cause) {
      setCreateError(t('mcp.error.serverCreate'));
      return false;
    }
  }, [runCanonicalOperation, t]);

  const updateServer = useCallback(async (
    serverId: string,
    draft: McpServerDraft,
  ): Promise<boolean> => {
    const server = currentServer(snapshotRef.current, serverId);
    if (server === null || !canUpdateMcpServer(server)) return false;
    try {
      return await runCanonicalOperation(createMcpServerUpdateInput(serverId, server.revision, draft));
    } catch (cause) {
      recordTargetFailure(serverId, 'update', cause, false);
      return false;
    }
  }, [recordTargetFailure, runCanonicalOperation]);

  const deleteServer = useCallback(async (serverId: string): Promise<boolean> => {
    const current = snapshotRef.current;
    const server = currentServer(current, serverId);
    if (!activeRef.current || current === null || server === null || !canDeleteMcpServer(server)) {
      return false;
    }
    if (deleteConfirmationRef.current !== null || targetTokensRef.current.has(serverId)) return false;
    const token = Symbol('mcp-server-delete-confirmation');
    const projectionEpoch = projectionEpochRef.current;
    deleteConfirmationRef.current = { serverId, token };
    setConfirmingDeleteServerId(serverId);
    let confirmed: boolean;
    try {
      confirmed = await confirmPort.confirm(t('mcp.confirm.delete', { name: server.name }));
      if (deleteConfirmationRef.current?.token !== token
        || projectionEpochRef.current !== projectionEpoch
        || !activeRef.current) return false;
    } catch (cause) {
      if (deleteConfirmationRef.current?.token === token
        && projectionEpochRef.current === projectionEpoch
        && activeRef.current) {
        recordTargetFailure(serverId, 'delete', cause, false);
      }
      return false;
    } finally {
      if (deleteConfirmationRef.current?.token === token) {
        deleteConfirmationRef.current = null;
        setConfirmingDeleteServerId(null);
      }
    }
    if (!confirmed) return false;
    const latest = snapshotRef.current;
    const latestServer = currentServer(latest, serverId);
    if (latest === null
      || latestServer === null
      || latestServer.revision !== server.revision
      || !canDeleteMcpServer(latestServer)) return false;
    return runCanonicalOperation(createMcpServerDeleteInput(
      serverId,
      latest.catalogRevision,
      latestServer.revision,
    ));
  }, [confirmPort, recordTargetFailure, runCanonicalOperation, t]);

  const enableServer = useCallback((serverId: string): Promise<boolean> => {
    const server = currentServer(snapshotRef.current, serverId);
    return server !== null && canEnableMcpServer(server)
      ? runCanonicalOperation(createMcpServerEnableInput(serverId, server.revision))
      : Promise.resolve(false);
  }, [runCanonicalOperation]);

  const disableServer = useCallback((serverId: string): Promise<boolean> => {
    const server = currentServer(snapshotRef.current, serverId);
    return server !== null && canDisableMcpServer(server)
      ? runCanonicalOperation(createMcpServerDisableInput(serverId, server.revision))
      : Promise.resolve(false);
  }, [runCanonicalOperation]);

  const restartServer = useCallback((serverId: string): Promise<boolean> => {
    const server = currentServer(snapshotRef.current, serverId);
    return server !== null && canRestartMcpServer(server)
      ? runCanonicalOperation(createMcpServerRestartInput(serverId, server.revision))
      : Promise.resolve(false);
  }, [runCanonicalOperation]);

  const testConnection = useCallback((serverId: string): Promise<boolean> => {
    const server = currentServer(snapshotRef.current, serverId);
    return server !== null && canTestMcpServer(server)
      ? runCanonicalOperation(createMcpServerTestInput(serverId, server.revision))
      : Promise.resolve(false);
  }, [runCanonicalOperation]);

  const runDiagnostics = useCallback((serverId: string): Promise<boolean> => {
    const server = currentServer(snapshotRef.current, serverId);
    return server !== null && canDiagnoseMcpServer(server)
      ? runCanonicalOperation(createMcpServerDiagnoseInput(serverId, server.revision))
      : Promise.resolve(false);
  }, [runCanonicalOperation]);

  const listTools = useCallback(async (serverId: string): Promise<boolean> => {
    const server = currentServer(snapshotRef.current, serverId);
    if (!activeRef.current
      || selectedServerIdRef.current !== serverId
      || server === null
      || !canListMcpServerTools(server)
      || targetTokensRef.current.has(serverId)) return false;
    let input: McpServerListToolsInput;
    try {
      input = createMcpServerListToolsInput(serverId, server.revision);
    } catch (cause) {
      replaceTools(createMcpServerToolsState(
        toolsRef.current.result,
        false,
        t('mcp.error.serverTools'),
        true,
      ));
      return false;
    }
    const token = Symbol('mcp-server-list-tools');
    const projectionEpoch = projectionEpochRef.current;
    targetTokensRef.current.set(serverId, token);
    toolsTokenRef.current = token;
    updateTargetOperation(serverId, () => createMcpServerTargetOperationState(
      'list-tools',
      null,
      null,
      false,
    ));
    replaceTools(createMcpServerToolsState(
      toolsRef.current.result,
      true,
      null,
      toolsRef.current.stale,
    ));
    try {
      const result = await controller.listTools(input);
      if (result === null
        || projectionEpochRef.current !== projectionEpoch
        || !activeRef.current
        || selectedServerIdRef.current !== serverId
        || toolsTokenRef.current !== token
        || targetTokensRef.current.get(serverId) !== token) return false;
      replaceTools(createMcpServerToolsState(result, false, null, false));
      return true;
    } catch (cause) {
      if (projectionEpochRef.current === projectionEpoch
        && activeRef.current
        && selectedServerIdRef.current === serverId
        && toolsTokenRef.current === token
        && targetTokensRef.current.get(serverId) === token) {
        replaceTools(createMcpServerToolsState(
          toolsRef.current.result,
          false,
          t('mcp.error.serverTools'),
          toolsRef.current.result !== null,
        ));
      }
      return false;
    } finally {
      if (toolsTokenRef.current === token) toolsTokenRef.current = null;
      if (targetTokensRef.current.get(serverId) === token) {
        targetTokensRef.current.delete(serverId);
        updateTargetOperation(serverId, () => null);
      }
    }
  }, [controller, replaceTools, t, updateTargetOperation]);

  const retryServerOperation = useCallback((serverId: string): Promise<boolean> => {
    const retryInput = retryInputsRef.current.get(serverId);
    if (retryInput !== undefined) return runCanonicalOperation(retryInput);
    switch (retryActionsRef.current.get(serverId)) {
      case 'test-connection':
        return testConnection(serverId);
      case 'run-diagnostics':
        return runDiagnostics(serverId);
      default:
        return Promise.resolve(false);
    }
  }, [runCanonicalOperation, runDiagnostics, testConnection]);

  const retryTools = useCallback((): Promise<boolean> => {
    const serverId = selectedServerIdRef.current;
    return serverId === null ? Promise.resolve(false) : listTools(serverId);
  }, [listTools]);

  const requestCreateForSource = useCallback((sourceEntryId: string): boolean => {
    const normalized = sourceEntryId.trim();
    if (normalized.length === 0 || normalized.length > MCP_SERVER_ID_MAX_LENGTH) return false;
    const next = {
      sourceEntryId: normalized,
      version: sourceIntentVersionRef.current + 1,
    };
    sourceIntentVersionRef.current = next.version;
    replaceSourceIntent(next);
    setCreateError(null);
    return true;
  }, [replaceSourceIntent]);

  const consumeSourceIntent = useCallback((version: number) => {
    if (sourceIntentRef.current?.version === version) replaceSourceIntent(null);
  }, [replaceSourceIntent]);

  const clearServerError = useCallback((serverId: string) => {
    retryInputsRef.current.delete(serverId);
    retryActionsRef.current.delete(serverId);
    updateTargetOperation(serverId, () => null);
  }, [updateTargetOperation]);

  const cancelVisibleWork = useCallback(() => {
    projectionEpochRef.current += 1;
    controller.cancelAll();
    loadTokenRef.current = null;
    membershipTokenRef.current = null;
    targetTokensRef.current.clear();
    toolsTokenRef.current = null;
    deleteConfirmationRef.current = null;
    setLoading(false);
    setCreatePending(false);
    setConfirmingDeleteServerId(null);
    replaceTools(createMcpServerToolsState(
      toolsRef.current.result,
      false,
      toolsRef.current.error,
      toolsRef.current.stale,
    ));
    replaceTargetOperations(settleMcpServerTargetOperations(targetOperationsRef.current));
  }, [controller, replaceTargetOperations, replaceTools]);

  useEffect(() => {
    const replacement = serviceIdentityRef.current !== service;
    serviceIdentityRef.current = service;
    projectionEpochRef.current += 1;
    controller.cancelAll();
    loadTokenRef.current = null;
    membershipTokenRef.current = null;
    targetTokensRef.current.clear();
    retryInputsRef.current.clear();
    retryActionsRef.current.clear();
    targetOperationsRef.current = {};
    deleteConfirmationRef.current = null;
    toolsTokenRef.current = null;
    snapshotRef.current = null;
    selectedServerIdRef.current = null;
    const emptyTools = createEmptyMcpServerToolsState();
    toolsRef.current = emptyTools;
    sourceIntentRef.current = null;
    setSnapshot(null);
    setSelectedServerId(null);
    setLoading(false);
    setLoadError(null);
    setShowingRetainedData(false);
    setCreatePending(false);
    setCreateError(null);
    setConfirmingDeleteServerId(null);
    setTargetOperations({});
    setTools(emptyTools);
    setSuccessMessage(null);
    setSourceIntent(null);
    if (replacement) setDraftResetVersion((current) => current + 1);
    return () => controller.cancelAll();
  }, [controller, service]);

  useEffect(() => {
    if (!active) {
      cancelVisibleWork();
      return;
    }
    void refresh();
    return cancelVisibleWork;
  }, [active, cancelVisibleWork, refresh]);

  const selectedServer = selectedServerId === null
    ? null
    : snapshot?.servers.find((server) => server.id === selectedServerId) ?? null;

  return createMcpServerState(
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
    () => setCreateError(null),
    clearServerError,
    () => setSuccessMessage(null),
  );
}

function currentServer(snapshot: McpServerSnapshot | null, serverId: string): McpServer | null {
  return snapshot?.servers.find((server) => server.id === serverId) ?? null;
}

function operationInputMatchesSnapshot(
  snapshot: McpServerSnapshot,
  input: McpServerCanonicalMutationInput,
): boolean {
  switch (input.action) {
    case 'create':
      return snapshot.catalogRevision === input.expectedCatalogRevision;
    case 'delete': {
      const server = currentServer(snapshot, input.serverId);
      return snapshot.catalogRevision === input.expectedCatalogRevision
        && server?.revision === input.expectedServerRevision;
    }
    case 'update':
    case 'enable':
    case 'disable':
    case 'restart':
    case 'test-connection':
    case 'run-diagnostics':
      return currentServer(snapshot, input.serverId)?.revision === input.expectedServerRevision;
    default:
      return assertNever(input);
  }
}

function invokeCanonicalOperation(
  controller: McpServerController,
  input: McpServerCanonicalMutationInput,
): Promise<McpServerCanonicalMutationResult | null> {
  switch (input.action) {
    case 'create':
      return controller.create(input as McpServerCreateInput);
    case 'update':
      return controller.update(input as McpServerUpdateInput);
    case 'delete':
      return controller.delete(input as McpServerDeleteInput);
    case 'enable':
      return controller.enable(input as McpServerEnableInput);
    case 'disable':
      return controller.disable(input as McpServerDisableInput);
    case 'restart':
      return controller.restart(input as McpServerRestartInput);
    case 'test-connection':
      return controller.testConnection(input as McpServerTestInput);
    case 'run-diagnostics':
      return controller.diagnose(input as McpServerDiagnoseInput);
    default:
      return assertNever(input);
  }
}

function successMessageForAction(
  action: McpServerCanonicalMutationResult['action'],
  t: Translate,
): string {
  switch (action) {
    case 'create':
      return t('mcp.feedback.serverCreated');
    case 'update':
      return t('mcp.feedback.serverUpdated');
    case 'delete':
      return t('mcp.feedback.serverDeleted');
    case 'enable':
      return t('mcp.feedback.serverEnabled');
    case 'disable':
      return t('mcp.feedback.serverDisabled');
    case 'restart':
      return t('mcp.feedback.serverRestarted');
    case 'test-connection':
      return t('mcp.feedback.testCompleted');
    case 'run-diagnostics':
      return t('mcp.feedback.diagnosticsCompleted');
    default:
      return assertNever(action);
  }
}

function mcpServerCanonicalErrorMessage(
  action: McpServerCanonicalMutationInput['action'],
  t: Translate,
): string {
  switch (action) {
    case 'create': return t('mcp.error.serverCreate');
    case 'update': return t('mcp.error.serverUpdate');
    case 'delete': return t('mcp.error.serverDelete');
    case 'enable': return t('mcp.error.serverEnable');
    case 'disable': return t('mcp.error.serverDisable');
    case 'restart': return t('mcp.error.serverRestart');
    case 'test-connection': return t('mcp.error.serverTest');
    case 'run-diagnostics': return t('mcp.error.serverDiagnostics');
    default: return assertNever(action);
  }
}

function mcpServerOperationErrorMessage(action: McpServerTargetAction, t: Translate): string {
  switch (action) {
    case 'update': return t('mcp.error.serverUpdate');
    case 'delete': return t('mcp.error.serverDelete');
    case 'enable': return t('mcp.error.serverEnable');
    case 'disable': return t('mcp.error.serverDisable');
    case 'restart': return t('mcp.error.serverRestart');
    case 'test-connection': return t('mcp.error.serverTest');
    case 'run-diagnostics': return t('mcp.error.serverDiagnostics');
    default: return assertNever(action);
  }
}

function assertNever(value: never): never {
  throw new Error(`Unhandled MCP Server value: ${String(value)}`);
}
