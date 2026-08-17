import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MemoryOrganizerService } from '../../contracts/MemoryOrganizerService';
import type { ConfirmPort } from '../../contracts/PlatformPort';
import type {
  MemoryOrganizerApplyInput,
  MemoryOrganizerHistoryFilter,
  MemoryOrganizerHistorySnapshot,
  MemoryOrganizerModelRef,
  MemoryOrganizerRunDetail,
  MemoryOrganizerRunInput,
  MemoryOrganizerSettings,
  MemoryOrganizerSettingsDraft,
  MemoryOrganizerSettingsUpdateInput,
  MemoryQuotaSummary,
  RetriableMemoryOrganizerMutation,
} from '../../domain/memoryOrganizer';
import {
  cloneMemoryOrganizerSettingsDraft,
  cloneRetriableMemoryOrganizerMutation,
  createMemoryOrganizerApplyInput,
  createMemoryOrganizerHistoryInput,
  createMemoryOrganizerRunInput,
  createMemoryOrganizerSettingsUpdateInput,
  createRetriableMemoryOrganizerMutation,
} from '../../domain/memoryOrganizer';
import { AppError } from '../../shared/types';
import { useI18n, type Translate } from '../../i18n';
import { MemoryOrganizerController } from './MemoryOrganizerController';

export type MemoryOrganizerMutationAction =
  | 'settings-update'
  | 'run-now'
  | 'apply'
  | 'history-clear'
  | 'memory-clear';

export interface MemoryOrganizerState {
  models: MemoryOrganizerModelRef[];
  settings: MemoryOrganizerSettings | null;
  settingsDraft: MemoryOrganizerSettingsDraft | null;
  quota: MemoryQuotaSummary | null;
  history: MemoryOrganizerHistorySnapshot | null;
  statusFilter: MemoryOrganizerHistoryFilter;
  selectedRunId: string | null;
  run: MemoryOrganizerRunDetail | null;
  selectedDecisionIds: string[];
  settingsLoading: boolean;
  quotaLoading: boolean;
  historyLoading: boolean;
  runLoading: boolean;
  settingsError: string | null;
  quotaError: string | null;
  historyError: string | null;
  runError: string | null;
  settingsRetained: boolean;
  quotaRetained: boolean;
  historyRetained: boolean;
  runRetained: boolean;
  pending: MemoryOrganizerMutationAction | null;
  mutationError: string | null;
  mutationErrorAction: MemoryOrganizerMutationAction | null;
  retryAvailable: boolean;
  successMessage: string | null;
  draftResetVersion: number;
  setSettingsDraft: (draft: MemoryOrganizerSettingsDraft) => void;
  refreshAll: () => Promise<boolean>;
  refreshSettings: () => Promise<boolean>;
  refreshQuota: () => Promise<boolean>;
  refreshHistory: () => Promise<boolean>;
  selectStatusFilter: (filter: MemoryOrganizerHistoryFilter) => Promise<boolean>;
  selectRun: (runId: string) => Promise<boolean>;
  toggleDecision: (decisionId: string, selected: boolean) => void;
  saveSettings: () => Promise<boolean>;
  runNow: () => Promise<boolean>;
  applySelected: () => Promise<boolean>;
  clearHistory: () => Promise<boolean>;
  clearMemory: () => Promise<boolean>;
  retryMutation: () => Promise<boolean>;
  clearMutationFeedback: () => void;
}

export function useMemoryOrganizerState(
  service: MemoryOrganizerService,
  workspacePath: string | null,
  active: boolean,
  confirmPort: ConfirmPort,
  onCanonicalMutation: () => void | Promise<void>,
): MemoryOrganizerState {
  const { t } = useI18n();
  const controller = useMemo(() => new MemoryOrganizerController(service), [service]);
  const [models, setModels] = useState<MemoryOrganizerModelRef[]>([]);
  const [settings, setSettings] = useState<MemoryOrganizerSettings | null>(null);
  const [settingsDraft, setSettingsDraftState] = useState<MemoryOrganizerSettingsDraft | null>(null);
  const [quota, setQuota] = useState<MemoryQuotaSummary | null>(null);
  const [history, setHistory] = useState<MemoryOrganizerHistorySnapshot | null>(null);
  const [statusFilter, setStatusFilter] = useState<MemoryOrganizerHistoryFilter>('all');
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [run, setRun] = useState<MemoryOrganizerRunDetail | null>(null);
  const [selectedDecisionIds, setSelectedDecisionIds] = useState<string[]>([]);
  const [settingsLoading, setSettingsLoading] = useState(false);
  const [quotaLoading, setQuotaLoading] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [runLoading, setRunLoading] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [quotaError, setQuotaError] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [settingsRetained, setSettingsRetained] = useState(false);
  const [quotaRetained, setQuotaRetained] = useState(false);
  const [historyRetained, setHistoryRetained] = useState(false);
  const [runRetained, setRunRetained] = useState(false);
  const [pending, setPending] = useState<MemoryOrganizerMutationAction | null>(null);
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [mutationErrorAction, setMutationErrorAction] = useState<MemoryOrganizerMutationAction | null>(null);
  const [retryAvailable, setRetryAvailable] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [draftResetVersion, setDraftResetVersion] = useState(0);

  const activeRef = useRef(active);
  const workspacePathRef = useRef(workspacePath);
  const serviceEpochRef = useRef(0);
  const settingsRef = useRef<MemoryOrganizerSettings | null>(null);
  const settingsDraftRef = useRef<MemoryOrganizerSettingsDraft | null>(null);
  const settingsDirtyRef = useRef(false);
  const quotaRef = useRef<MemoryQuotaSummary | null>(null);
  const historyRef = useRef<MemoryOrganizerHistorySnapshot | null>(null);
  const statusFilterRef = useRef<MemoryOrganizerHistoryFilter>('all');
  const selectedRunIdRef = useRef<string | null>(null);
  const runRef = useRef<MemoryOrganizerRunDetail | null>(null);
  const selectedDecisionIdsRef = useRef<string[]>([]);
  const pendingRef = useRef<MemoryOrganizerMutationAction | null>(null);
  const mutationTokenRef = useRef<symbol | null>(null);
  const retryRef = useRef<RetriableMemoryOrganizerMutation | null>(null);

  activeRef.current = active;
  workspacePathRef.current = workspacePath;

  const applySettings = useCallback((next: MemoryOrganizerSettings, resetDraft: boolean) => {
    settingsRef.current = next;
    setSettings(next);
    if (resetDraft || !settingsDirtyRef.current) {
      const draft = cloneMemoryOrganizerSettingsDraft(next);
      settingsDraftRef.current = draft;
      settingsDirtyRef.current = false;
      setSettingsDraftState(draft);
    }
  }, []);

  const applyQuota = useCallback((next: MemoryQuotaSummary | null) => {
    quotaRef.current = next;
    setQuota(next);
  }, []);

  const applyHistory = useCallback((next: MemoryOrganizerHistorySnapshot | null) => {
    historyRef.current = next;
    setHistory(next);
  }, []);

  const applyRun = useCallback((next: MemoryOrganizerRunDetail | null, resetSelection: boolean) => {
    runRef.current = next;
    setRun(next);
    if (!next) {
      selectedDecisionIdsRef.current = [];
      setSelectedDecisionIds([]);
      return;
    }
    const eligible = new Set(
      next.decisions
        .filter((decision) => decision.eligible && decision.applyState === 'pending')
        .map((decision) => decision.id),
    );
    const selection = resetSelection
      ? next.decisions
        .filter((decision) => decision.defaultSelected && eligible.has(decision.id))
        .map((decision) => decision.id)
      : selectedDecisionIdsRef.current.filter((decisionId) => eligible.has(decisionId));
    selectedDecisionIdsRef.current = selection;
    setSelectedDecisionIds(selection);
  }, []);

  const applySelectedRunId = useCallback((runId: string | null) => {
    selectedRunIdRef.current = runId;
    setSelectedRunId(runId);
  }, []);

  const clearRetry = useCallback(() => {
    retryRef.current = null;
    setRetryAvailable(false);
  }, []);

  const clearMutationFeedback = useCallback(() => {
    setMutationError(null);
    setMutationErrorAction(null);
    setSuccessMessage(null);
    clearRetry();
  }, [clearRetry]);

  const setSettingsDraft = useCallback((draft: MemoryOrganizerSettingsDraft) => {
    const detached = cloneMemoryOrganizerSettingsDraft(draft);
    settingsDraftRef.current = detached;
    settingsDirtyRef.current = true;
    setSettingsDraftState(detached);
    setMutationError(null);
    setMutationErrorAction(null);
  }, []);

  const currentRequest = useCallback((epoch: number, expectedWorkspace: string | null) => (
    serviceEpochRef.current === epoch
    && workspacePathRef.current === expectedWorkspace
    && activeRef.current
  ), []);

  const refreshModels = useCallback(async (): Promise<boolean> => {
    const epoch = serviceEpochRef.current;
    const expectedWorkspace = workspacePathRef.current;
    try {
      const result = await controller.listModels();
      if (!result || !currentRequest(epoch, expectedWorkspace)) return false;
      setModels(result);
      return true;
    } catch {
      if (currentRequest(epoch, expectedWorkspace)) {
        setSettingsError(t('memory.organizer.error.models'));
        setSettingsRetained(settingsRef.current !== null);
      }
      return false;
    }
  }, [controller, currentRequest, t]);

  const refreshSettings = useCallback(async (): Promise<boolean> => {
    const epoch = serviceEpochRef.current;
    const expectedWorkspace = workspacePathRef.current;
    if (!activeRef.current) return false;
    setSettingsLoading(true);
    setSettingsError(null);
    setSettingsRetained(false);
    try {
      const settingsRequest = controller.readSettings();
      const modelsRequest = controller.listModels();
      const result = await settingsRequest;
      const modelResult = await modelsRequest;
      if (!result || !modelResult || !currentRequest(epoch, expectedWorkspace)) return false;
      setModels(modelResult);
      applySettings(result, false);
      return true;
    } catch {
      if (currentRequest(epoch, expectedWorkspace)) {
        setSettingsError(t('memory.organizer.error.settings'));
        setSettingsRetained(settingsRef.current !== null);
      }
      return false;
    } finally {
      if (serviceEpochRef.current === epoch) setSettingsLoading(false);
    }
  }, [applySettings, controller, currentRequest, t]);

  const refreshQuota = useCallback(async (): Promise<boolean> => {
    const epoch = serviceEpochRef.current;
    const expectedWorkspace = workspacePathRef.current;
    if (!activeRef.current || !expectedWorkspace) return false;
    setQuotaLoading(true);
    setQuotaError(null);
    setQuotaRetained(false);
    try {
      const result = await controller.readQuota({ workspacePath: expectedWorkspace });
      if (!result || !currentRequest(epoch, expectedWorkspace)) return false;
      applyQuota(result);
      return true;
    } catch {
      if (currentRequest(epoch, expectedWorkspace)) {
        setQuotaError(t('memory.organizer.error.quota'));
        setQuotaRetained(quotaRef.current !== null);
      }
      return false;
    } finally {
      if (serviceEpochRef.current === epoch) setQuotaLoading(false);
    }
  }, [applyQuota, controller, currentRequest, t]);

  const selectRun = useCallback(async (runId: string): Promise<boolean> => {
    const epoch = serviceEpochRef.current;
    const expectedWorkspace = workspacePathRef.current;
    if (!activeRef.current) return false;
    const changed = selectedRunIdRef.current !== runId;
    applySelectedRunId(runId);
    if (changed) applyRun(null, true);
    setRunLoading(true);
    setRunError(null);
    setRunRetained(false);
    try {
      const result = await controller.readRun({ runId });
      if (!result
        || !currentRequest(epoch, expectedWorkspace)
        || selectedRunIdRef.current !== runId) return false;
      applyRun(result, changed || runRef.current?.id !== result.id);
      return true;
    } catch {
      if (currentRequest(epoch, expectedWorkspace) && selectedRunIdRef.current === runId) {
        setRunError(t('memory.organizer.error.run'));
        setRunRetained(runRef.current?.id === runId);
      }
      return false;
    } finally {
      if (serviceEpochRef.current === epoch && selectedRunIdRef.current === runId) setRunLoading(false);
    }
  }, [applyRun, applySelectedRunId, controller, currentRequest, t]);

  const loadHistory = useCallback(async (
    filter: MemoryOrganizerHistoryFilter,
  ): Promise<boolean> => {
    const epoch = serviceEpochRef.current;
    const expectedWorkspace = workspacePathRef.current;
    if (!activeRef.current) return false;
    setHistoryLoading(true);
    setHistoryError(null);
    setHistoryRetained(false);
    try {
      const result = await controller.listHistory(createMemoryOrganizerHistoryInput(filter));
      if (!result || !currentRequest(epoch, expectedWorkspace)) return false;
      applyHistory(result);
      const current = selectedRunIdRef.current;
      const nextRunId = current && result.runs.some((summary) => summary.id === current)
        ? current
        : (result.runs[0]?.id ?? null);
      if (!nextRunId) {
        applySelectedRunId(null);
        applyRun(null, true);
      } else {
        void selectRun(nextRunId);
      }
      return true;
    } catch {
      if (currentRequest(epoch, expectedWorkspace)) {
        setHistoryError(t('memory.organizer.error.history'));
        setHistoryRetained(historyRef.current !== null);
      }
      return false;
    } finally {
      if (serviceEpochRef.current === epoch) setHistoryLoading(false);
    }
  }, [applyHistory, applyRun, applySelectedRunId, controller, currentRequest, selectRun, t]);

  const refreshHistory = useCallback(
    () => loadHistory(statusFilterRef.current),
    [loadHistory],
  );

  const selectStatusFilter = useCallback((filter: MemoryOrganizerHistoryFilter) => {
    statusFilterRef.current = filter;
    setStatusFilter(filter);
    return loadHistory(filter);
  }, [loadHistory]);

  const refreshAll = useCallback(async (): Promise<boolean> => {
    const settingsRequest = refreshSettings();
    const quotaRequest = refreshQuota();
    const historyRequest = refreshHistory();
    const settingsResult = await settingsRequest;
    const quotaResult = await quotaRequest;
    const historyResult = await historyRequest;
    return settingsResult && quotaResult && historyResult;
  }, [refreshHistory, refreshQuota, refreshSettings]);

  const toggleDecision = useCallback((decisionId: string, selected: boolean) => {
    const decision = runRef.current?.decisions.find((candidate) => candidate.id === decisionId);
    if (!decision || !decision.eligible || decision.applyState !== 'pending') return;
    const next = new Set(selectedDecisionIdsRef.current);
    if (selected) next.add(decisionId);
    else next.delete(decisionId);
    const values = [...next];
    selectedDecisionIdsRef.current = values;
    setSelectedDecisionIds(values);
    setMutationError(null);
    setMutationErrorAction(null);
    clearRetry();
  }, [clearRetry]);

  const acquireMutation = useCallback((action: MemoryOrganizerMutationAction): symbol | null => {
    if (pendingRef.current !== null) return null;
    const token = Symbol(action);
    pendingRef.current = action;
    mutationTokenRef.current = token;
    setPending(action);
    setMutationError(null);
    setMutationErrorAction(null);
    setSuccessMessage(null);
    clearRetry();
    return token;
  }, [clearRetry]);

  const releaseMutation = useCallback((token: symbol) => {
    if (mutationTokenRef.current !== token) return;
    mutationTokenRef.current = null;
    pendingRef.current = null;
    setPending(null);
  }, []);

  const reportMutationError = useCallback((
    action: MemoryOrganizerMutationAction,
    cause: unknown,
    retry: RetriableMemoryOrganizerMutation | null,
  ) => {
    setMutationError(memoryOrganizerMutationErrorMessage(action, t));
    setMutationErrorAction(action);
    setSuccessMessage(null);
    if (retry && isRecoverableOrganizerError(cause)) {
      retryRef.current = cloneRetriableMemoryOrganizerMutation(retry);
      setRetryAvailable(true);
    } else {
      clearRetry();
    }
  }, [clearRetry, t]);

  const executeSettingsUpdate = useCallback(async (
    input: MemoryOrganizerSettingsUpdateInput,
    token: symbol,
    epoch: number,
  ): Promise<boolean> => {
    try {
      const result = await controller.updateSettings(input);
      if (!result || mutationTokenRef.current !== token || serviceEpochRef.current !== epoch || !activeRef.current) {
        return false;
      }
      applySettings(result, true);
      clearRetry();
      setSuccessMessage(t('memory.organizer.feedback.settingsSaved'));
      return true;
    } catch (cause) {
      if (mutationTokenRef.current === token && serviceEpochRef.current === epoch && activeRef.current) {
        reportMutationError('settings-update', cause, createRetriableMemoryOrganizerMutation('settings-update', input));
      }
      return false;
    } finally {
      releaseMutation(token);
    }
  }, [applySettings, clearRetry, controller, releaseMutation, reportMutationError, t]);

  const saveSettings = useCallback((): Promise<boolean> => {
    const currentSettings = settingsRef.current;
    const draft = settingsDraftRef.current;
    if (!activeRef.current || !currentSettings || !draft) return Promise.resolve(false);
    let input: MemoryOrganizerSettingsUpdateInput;
    try {
      input = createMemoryOrganizerSettingsUpdateInput(currentSettings, draft);
    } catch (cause) {
      reportMutationError('settings-update', cause, null);
      return Promise.resolve(false);
    }
    const token = acquireMutation('settings-update');
    if (!token) return Promise.resolve(false);
    return executeSettingsUpdate(input, token, serviceEpochRef.current);
  }, [acquireMutation, executeSettingsUpdate, reportMutationError]);

  const executeRun = useCallback(async (
    input: MemoryOrganizerRunInput,
    token: symbol,
    epoch: number,
  ): Promise<boolean> => {
    try {
      const result = await controller.runNow(input);
      if (!result || mutationTokenRef.current !== token || serviceEpochRef.current !== epoch || !activeRef.current) {
        return false;
      }
      applySelectedRunId(result.id);
      applyRun(result, true);
      clearRetry();
      setSuccessMessage(t('memory.organizer.feedback.runCompleted'));
      const historyRequest = refreshHistory();
      const quotaRequest = refreshQuota();
      await historyRequest;
      await quotaRequest;
      return true;
    } catch (cause) {
      if (mutationTokenRef.current === token && serviceEpochRef.current === epoch && activeRef.current) {
        reportMutationError('run-now', cause, createRetriableMemoryOrganizerMutation('run-now', input));
        await refreshHistory();
      }
      return false;
    } finally {
      releaseMutation(token);
    }
  }, [
    applyRun,
    applySelectedRunId,
    clearRetry,
    controller,
    refreshHistory,
    refreshQuota,
    releaseMutation,
    reportMutationError,
    t,
  ]);

  const runNow = useCallback((): Promise<boolean> => {
    const currentSettings = settingsRef.current;
    if (!activeRef.current || !currentSettings) return Promise.resolve(false);
    let input: MemoryOrganizerRunInput;
    try {
      input = createMemoryOrganizerRunInput(currentSettings, workspacePathRef.current);
    } catch (cause) {
      reportMutationError('run-now', cause, null);
      return Promise.resolve(false);
    }
    const token = acquireMutation('run-now');
    if (!token) return Promise.resolve(false);
    return executeRun(input, token, serviceEpochRef.current);
  }, [acquireMutation, executeRun, reportMutationError]);

  const executeApply = useCallback(async (
    input: MemoryOrganizerApplyInput,
    token: symbol,
    epoch: number,
  ): Promise<boolean> => {
    try {
      const result = await controller.apply(input);
      if (!result || mutationTokenRef.current !== token || serviceEpochRef.current !== epoch || !activeRef.current) {
        return false;
      }
      applyRun(result.run, false);
      clearRetry();
      setSuccessMessage(t('memory.organizer.feedback.applied', { count: result.appliedDecisionIds.length }));
      const historyRequest = refreshHistory();
      const quotaRequest = refreshQuota();
      const canonicalRequest = Promise.resolve(onCanonicalMutation());
      await historyRequest;
      await quotaRequest;
      await canonicalRequest;
      return true;
    } catch (cause) {
      if (mutationTokenRef.current === token && serviceEpochRef.current === epoch && activeRef.current) {
        reportMutationError('apply', cause, createRetriableMemoryOrganizerMutation('apply', input));
      }
      return false;
    } finally {
      releaseMutation(token);
    }
  }, [
    applyRun,
    clearRetry,
    controller,
    onCanonicalMutation,
    refreshHistory,
    refreshQuota,
    releaseMutation,
    reportMutationError,
    t,
  ]);

  const applySelected = useCallback(async (): Promise<boolean> => {
    const currentRun = runRef.current;
    const selected = [...selectedDecisionIdsRef.current];
    if (!activeRef.current || !currentRun) return false;
    if (selected.length === 0) {
      reportMutationError('apply', new AppError('VALIDATION_ERROR', t('memory.organizer.error.selectDecision')), null);
      return false;
    }
    const decisions = selected.map((id) => currentRun.decisions.find((decision) => decision.id === id));
    if (decisions.some((decision) => !decision || !decision.eligible || decision.applyState !== 'pending')) {
      reportMutationError('apply', new AppError('VALIDATION_ERROR', t('memory.organizer.error.decisionChanged')), null);
      return false;
    }
    const destructive = decisions.filter((decision) => (
      decision?.action === 'delete' || decision?.action === 'merge-into'
    ));
    const acknowledged = decisions
      .filter((decision) => decision?.requiresAcknowledgement)
      .map((decision) => decision!.id);
    let input: MemoryOrganizerApplyInput;
    try {
      input = createMemoryOrganizerApplyInput(currentRun, selected, acknowledged);
    } catch (cause) {
      reportMutationError('apply', cause, null);
      return false;
    }
    const token = acquireMutation('apply');
    if (!token) return false;
    const epoch = serviceEpochRef.current;
    if (destructive.length > 0) {
      let confirmed: boolean;
      try {
        confirmed = await confirmPort.confirm(
          t('memory.organizer.confirm.apply', {
            count: selected.length,
            destructive: destructive.length,
          }),
        );
      } catch (cause) {
        if (mutationTokenRef.current === token && serviceEpochRef.current === epoch && activeRef.current) {
          reportMutationError('apply', cause, null);
        }
        releaseMutation(token);
        return false;
      }
      if (mutationTokenRef.current !== token || serviceEpochRef.current !== epoch || !activeRef.current) {
        releaseMutation(token);
        return false;
      }
      if (!confirmed) {
        releaseMutation(token);
        return false;
      }
      const latest = runRef.current;
      if (!latest
        || latest.id !== input.runId
        || latest.revision !== input.expectedRunRevision
        || latest.catalogRevision !== input.expectedCatalogRevision
        || selectedDecisionIdsRef.current.length !== selected.length
        || selected.some((id) => !selectedDecisionIdsRef.current.includes(id))) {
        reportMutationError(
          'apply',
          new AppError('VALIDATION_ERROR', t('memory.organizer.error.applyChanged')),
          null,
        );
        releaseMutation(token);
        return false;
      }
    }
    return executeApply(input, token, epoch);
  }, [acquireMutation, confirmPort, executeApply, releaseMutation, reportMutationError, t]);

  const clearHistory = useCallback(async (): Promise<boolean> => {
    const currentHistory = historyRef.current;
    if (!activeRef.current || !currentHistory) return false;
    const token = acquireMutation('history-clear');
    if (!token) return false;
    const epoch = serviceEpochRef.current;
    let confirmed: boolean;
    try {
      confirmed = await confirmPort.confirm(t('memory.organizer.confirm.clearHistory'));
    } catch (cause) {
      if (mutationTokenRef.current === token && activeRef.current) reportMutationError('history-clear', cause, null);
      releaseMutation(token);
      return false;
    }
    if (!confirmed) {
      releaseMutation(token);
      return false;
    }
    if (mutationTokenRef.current !== token
      || serviceEpochRef.current !== epoch
      || historyRef.current?.revision !== currentHistory.revision
      || !activeRef.current) {
      releaseMutation(token);
      return false;
    }
    try {
      const result = await controller.clearHistory({ expectedHistoryRevision: currentHistory.revision });
      if (!result || mutationTokenRef.current !== token || serviceEpochRef.current !== epoch || !activeRef.current) {
        return false;
      }
      clearRetry();
      setSuccessMessage(t('memory.organizer.feedback.historyCleared', { count: result.removedRunIds.length }));
      await refreshHistory();
      return true;
    } catch (cause) {
      if (mutationTokenRef.current === token && serviceEpochRef.current === epoch && activeRef.current) {
        reportMutationError('history-clear', cause, null);
      }
      return false;
    } finally {
      releaseMutation(token);
    }
  }, [
    acquireMutation,
    clearRetry,
    confirmPort,
    controller,
    refreshHistory,
    releaseMutation,
    reportMutationError,
    t,
  ]);

  const clearMemory = useCallback(async (): Promise<boolean> => {
    const currentQuota = quotaRef.current;
    if (!activeRef.current || !currentQuota) return false;
    const token = acquireMutation('memory-clear');
    if (!token) return false;
    const epoch = serviceEpochRef.current;
    let confirmed: boolean;
    try {
      confirmed = await confirmPort.confirm(t('memory.organizer.confirm.clearMemory'));
    } catch (cause) {
      if (mutationTokenRef.current === token && activeRef.current) reportMutationError('memory-clear', cause, null);
      releaseMutation(token);
      return false;
    }
    if (!confirmed) {
      releaseMutation(token);
      return false;
    }
    if (mutationTokenRef.current !== token
      || serviceEpochRef.current !== epoch
      || quotaRef.current?.catalogRevision !== currentQuota.catalogRevision
      || !activeRef.current) {
      releaseMutation(token);
      return false;
    }
    try {
      const result = await controller.clearMemory({
        expectedCatalogRevision: currentQuota.catalogRevision,
      });
      if (!result || mutationTokenRef.current !== token || serviceEpochRef.current !== epoch || !activeRef.current) {
        return false;
      }
      clearRetry();
      setSuccessMessage(t('memory.organizer.feedback.memoryCleared', { count: result.deletedCount }));
      const quotaRequest = refreshQuota();
      const historyRequest = refreshHistory();
      const canonicalRequest = Promise.resolve(onCanonicalMutation());
      await quotaRequest;
      await historyRequest;
      await canonicalRequest;
      return true;
    } catch (cause) {
      if (mutationTokenRef.current === token && serviceEpochRef.current === epoch && activeRef.current) {
        reportMutationError('memory-clear', cause, null);
      }
      return false;
    } finally {
      releaseMutation(token);
    }
  }, [
    acquireMutation,
    clearRetry,
    confirmPort,
    controller,
    onCanonicalMutation,
    refreshHistory,
    refreshQuota,
    releaseMutation,
    reportMutationError,
    t,
  ]);

  const retryMutation = useCallback((): Promise<boolean> => {
    const retry = retryRef.current;
    if (!retry || !activeRef.current) return Promise.resolve(false);
    if (retry.action === 'settings-update') {
      if (settingsRef.current?.revision !== retry.input.expectedRevision) {
        clearRetry();
        setMutationError(t('memory.organizer.error.settingsChanged'));
        setMutationErrorAction('settings-update');
        return Promise.resolve(false);
      }
      const token = acquireMutation('settings-update');
      return token
        ? executeSettingsUpdate(retry.input, token, serviceEpochRef.current)
        : Promise.resolve(false);
    }
    if (retry.action === 'run-now') {
      if (settingsRef.current?.revision !== retry.input.expectedSettingsRevision
        || workspacePathRef.current !== retry.input.workspacePath) {
        clearRetry();
        setMutationError(t('memory.organizer.error.runChanged'));
        setMutationErrorAction('run-now');
        return Promise.resolve(false);
      }
      const token = acquireMutation('run-now');
      return token ? executeRun(retry.input, token, serviceEpochRef.current) : Promise.resolve(false);
    }
    const currentRun = runRef.current;
    const corresponds = currentRun?.id === retry.input.runId
      && currentRun.revision === retry.input.expectedRunRevision
      && currentRun.catalogRevision === retry.input.expectedCatalogRevision
      && retry.input.decisionIds.every((decisionId) => currentRun.decisions.some((decision) => (
        decision.id === decisionId && decision.eligible && decision.applyState === 'pending'
      )));
    if (!corresponds) {
      clearRetry();
      setMutationError(t('memory.organizer.error.decisionChanged'));
      setMutationErrorAction('apply');
      return Promise.resolve(false);
    }
    const token = acquireMutation('apply');
    return token ? executeApply(retry.input, token, serviceEpochRef.current) : Promise.resolve(false);
  }, [
    acquireMutation,
    clearRetry,
    executeApply,
    executeRun,
    executeSettingsUpdate,
    t,
  ]);

  useEffect(() => {
    serviceEpochRef.current += 1;
    controller.cancelAll();
    controller.setActiveWorkspacePath(workspacePath);
    mutationTokenRef.current = null;
    pendingRef.current = null;
    settingsRef.current = null;
    settingsDraftRef.current = null;
    settingsDirtyRef.current = false;
    quotaRef.current = null;
    historyRef.current = null;
    statusFilterRef.current = 'all';
    selectedRunIdRef.current = null;
    runRef.current = null;
    selectedDecisionIdsRef.current = [];
    retryRef.current = null;
    setModels([]);
    setSettings(null);
    setSettingsDraftState(null);
    setQuota(null);
    setHistory(null);
    setStatusFilter('all');
    setSelectedRunId(null);
    setRun(null);
    setSelectedDecisionIds([]);
    setSettingsLoading(false);
    setQuotaLoading(false);
    setHistoryLoading(false);
    setRunLoading(false);
    setSettingsError(null);
    setQuotaError(null);
    setHistoryError(null);
    setRunError(null);
    setSettingsRetained(false);
    setQuotaRetained(false);
    setHistoryRetained(false);
    setRunRetained(false);
    setPending(null);
    setMutationError(null);
    setMutationErrorAction(null);
    setRetryAvailable(false);
    setSuccessMessage(null);
    setDraftResetVersion((version) => version + 1);
    return () => controller.cancelAll();
  }, [controller, workspacePath]);

  useEffect(() => {
    if (!active || !workspacePath) {
      controller.cancelAll();
      mutationTokenRef.current = null;
      pendingRef.current = null;
      setPending(null);
      return;
    }
    controller.setActiveWorkspacePath(workspacePath);
    void refreshAll();
    return () => controller.cancelAll();
  }, [active, controller, refreshAll, workspacePath]);

  return {
    models,
    settings,
    settingsDraft,
    quota,
    history,
    statusFilter,
    selectedRunId,
    run,
    selectedDecisionIds,
    settingsLoading,
    quotaLoading,
    historyLoading,
    runLoading,
    settingsError,
    quotaError,
    historyError,
    runError,
    settingsRetained,
    quotaRetained,
    historyRetained,
    runRetained,
    pending,
    mutationError,
    mutationErrorAction,
    retryAvailable,
    successMessage,
    draftResetVersion,
    setSettingsDraft,
    refreshAll,
    refreshSettings,
    refreshQuota,
    refreshHistory,
    selectStatusFilter,
    selectRun,
    toggleDecision,
    saveSettings,
    runNow,
    applySelected,
    clearHistory,
    clearMemory,
    retryMutation,
    clearMutationFeedback,
  };
}

function isRecoverableOrganizerError(cause: unknown): boolean {
  if (!(cause instanceof AppError)) return true;
  return cause.code === 'NETWORK_ERROR'
    || cause.code === 'IPC_ERROR'
    || cause.code === 'UNKNOWN_ERROR';
}

function memoryOrganizerMutationErrorMessage(
  action: MemoryOrganizerMutationAction,
  t: Translate,
): string {
  switch (action) {
    case 'settings-update': return t('memory.organizer.error.settingsUpdate');
    case 'run-now': return t('memory.organizer.error.runNow');
    case 'apply': return t('memory.organizer.error.apply');
    case 'history-clear': return t('memory.organizer.error.historyClear');
    case 'memory-clear': return t('memory.organizer.error.memoryClear');
    default: return assertNever(action);
  }
}

function assertNever(value: never): never {
  throw new Error(`Unhandled Memory Organizer mutation value: ${String(value)}`);
}
