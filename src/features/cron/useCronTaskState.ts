import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { ConfirmPort } from '../../contracts/PlatformPort';
import type { CronTaskService } from '../../contracts/CronTaskService';
import {
  cloneCronTaskSnapshot,
  cloneRetriableCronTaskMutationInput,
  createCronTaskCreateInput,
  createCronTaskTargetInput,
  createCronTaskUpdateInput,
  type CronTask,
  type CronTaskDraft,
  type CronTaskMutationInput,
  type CronTaskSnapshot,
  type RetriableCronTaskMutationInput,
} from '../../domain/cronTask';
import {
  createCronTaskTargetOperationState,
  type CronTaskState,
  type CronTaskTargetAction,
  type CronTaskTargetOperationState,
} from '../../shared/cronTaskState';
import { AppError } from '../../shared/types';
import { CronTaskController } from './CronTaskController';
import { useI18n, type Translate } from '../../i18n';

export function useCronTaskState(
  service: CronTaskService,
  confirmPort: ConfirmPort,
  active: boolean,
): CronTaskState {
  const { t } = useI18n();
  const controller = useMemo(() => new CronTaskController(service), [service]);
  const activeRef = useRef(active);
  activeRef.current = active;
  const serviceIdentityRef = useRef(service);
  const projectionEpochRef = useRef(0);
  const snapshotRef = useRef<CronTaskSnapshot | null>(null);
  const selectedTaskIdRef = useRef<string | null>(null);
  const loadTokenRef = useRef<symbol | null>(null);
  const createTokenRef = useRef<symbol | null>(null);
  const targetTokensRef = useRef(new Map<string, symbol>());
  const retryInputsRef = useRef(new Map<string, RetriableCronTaskMutationInput>());
  const membershipPendingRef = useRef(false);
  const confirmationTokenRef = useRef<symbol | null>(null);

  const [snapshot, setSnapshot] = useState<CronTaskSnapshot | null>(null);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showingRetainedData, setShowingRetainedData] = useState(false);
  const [createPending, setCreatePending] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [targetOperations, setTargetOperations] = useState<Record<string, CronTaskTargetOperationState>>({});
  const [feedback, setFeedback] = useState<string | null>(null);
  const [draftResetVersion, setDraftResetVersion] = useState(0);

  const commitSnapshot = useCallback((next: CronTaskSnapshot, preferredTaskId: string | null = null) => {
    const detached = cloneCronTaskSnapshot(next);
    snapshotRef.current = detached;
    setSnapshot(detached);
    const retainedSelection = preferredTaskId !== null
      && detached.tasks.some((task) => task.id === preferredTaskId)
      ? preferredTaskId
      : selectedTaskIdRef.current !== null
        && detached.tasks.some((task) => task.id === selectedTaskIdRef.current)
        ? selectedTaskIdRef.current
        : detached.tasks[0]?.id ?? null;
    selectedTaskIdRef.current = retainedSelection;
    setSelectedTaskId(retainedSelection);
    const tasksById = new Map(detached.tasks.map((task) => [task.id, task]));
    const invalidRetryTaskIds = new Set<string>();
    for (const [taskId, retry] of retryInputsRef.current) {
      const task = tasksById.get(taskId);
      if (!task
        || retry.expectedCatalogRevision !== detached.catalogRevision
        || retry.expectedTaskRevision !== task.revision) {
        retryInputsRef.current.delete(taskId);
        invalidRetryTaskIds.add(taskId);
      }
    }
    setTargetOperations((current) => Object.fromEntries(
      Object.entries(current).filter(([taskId]) => tasksById.has(taskId) && !invalidRetryTaskIds.has(taskId)),
    ));
  }, []);

  const refresh = useCallback(async (): Promise<boolean> => {
    if (!activeRef.current) return false;
    const token = Symbol('cron-task-load');
    const epoch = projectionEpochRef.current;
    loadTokenRef.current = token;
    setLoading(true);
    setLoadError(null);
    try {
      const next = await controller.load();
      if (!next || loadTokenRef.current !== token || projectionEpochRef.current !== epoch || !activeRef.current) {
        return false;
      }
      commitSnapshot(next);
      setShowingRetainedData(false);
      return true;
    } catch (cause) {
      if (loadTokenRef.current === token && projectionEpochRef.current === epoch && activeRef.current) {
        setLoadError(cronTaskDisplayError(cause, 'load', t));
        setShowingRetainedData(snapshotRef.current !== null);
      }
      return false;
    } finally {
      if (loadTokenRef.current === token) {
        loadTokenRef.current = null;
        setLoading(false);
      }
    }
  }, [commitSnapshot, controller, t]);

  const selectTask = useCallback((taskId: string) => {
    if (!snapshotRef.current?.tasks.some((task) => task.id === taskId)) return;
    confirmationTokenRef.current = null;
    selectedTaskIdRef.current = taskId;
    setSelectedTaskId(taskId);
  }, []);

  const reconcileSnapshot = useCallback((next: CronTaskSnapshot) => {
    if (!activeRef.current) return;
    controller.cancelLoad();
    loadTokenRef.current = null;
    setLoading(false);
    commitSnapshot(next);
    setShowingRetainedData(false);
  }, [commitSnapshot, controller]);

  const createTask = useCallback(async (draft: CronTaskDraft, enabled: boolean): Promise<boolean> => {
    const current = snapshotRef.current;
    if (!activeRef.current || !current || membershipPendingRef.current || createTokenRef.current) return false;
    let input;
    try {
      input = createCronTaskCreateInput(current.catalogRevision, draft, enabled);
    } catch (cause) {
      setCreateError(cronTaskDisplayError(cause, 'create', t));
      return false;
    }
    const token = Symbol('cron-task-create');
    const epoch = projectionEpochRef.current;
    createTokenRef.current = token;
    membershipPendingRef.current = true;
    setCreatePending(true);
    setCreateError(null);
    setFeedback(null);
    try {
      const result = await controller.create(input);
      if (!result || createTokenRef.current !== token || projectionEpochRef.current !== epoch || !activeRef.current) {
        return false;
      }
      commitSnapshot(result.snapshot, result.taskId);
      setFeedback(t('cron.feedback.created'));
      return true;
    } catch (cause) {
      if (createTokenRef.current === token && projectionEpochRef.current === epoch && activeRef.current) {
        setCreateError(cronTaskDisplayError(cause, 'create', t));
      }
      return false;
    } finally {
      if (createTokenRef.current === token) {
        createTokenRef.current = null;
        membershipPendingRef.current = false;
        setCreatePending(false);
      }
    }
  }, [commitSnapshot, controller, t]);

  const runTargetOperation = useCallback(async (
    input: Exclude<CronTaskMutationInput, { action: 'create' }>,
  ): Promise<boolean> => {
    const current = snapshotRef.current;
    const task = current?.tasks.find((candidate) => candidate.id === input.taskId);
    const action = input.action as CronTaskTargetAction;
    if (!activeRef.current || !current || !task || targetTokensRef.current.has(task.id)) return false;
    if (input.action === 'delete' && membershipPendingRef.current) return false;
    const token = Symbol(`cron-task-${input.action}`);
    const epoch = projectionEpochRef.current;
    targetTokensRef.current.set(task.id, token);
    if (input.action === 'delete') membershipPendingRef.current = true;
    retryInputsRef.current.delete(task.id);
    setTargetOperations((operations) => ({
      ...operations,
      [task.id]: createCronTaskTargetOperationState(action),
    }));
    setFeedback(null);
    try {
      const result = await runControllerOperation(controller, input);
      if (!result || targetTokensRef.current.get(task.id) !== token
        || projectionEpochRef.current !== epoch || !activeRef.current) {
        return false;
      }
      commitSnapshot(result.snapshot, input.action === 'delete' ? null : task.id);
      setFeedback(targetSuccessMessage(action, t));
      return true;
    } catch (cause) {
      if (targetTokensRef.current.get(task.id) === token
        && projectionEpochRef.current === epoch && activeRef.current) {
        const retry = retryableCronTaskFailure(cause)
          ? cloneRetriableCronTaskMutationInput(input)
          : null;
        if (retry) retryInputsRef.current.set(task.id, retry);
        setTargetOperations((operations) => ({
          ...operations,
          [task.id]: createCronTaskTargetOperationState(
            null,
            action,
            cronTaskDisplayError(cause, action, t),
            retry !== null,
          ),
        }));
      }
      return false;
    } finally {
      if (targetTokensRef.current.get(task.id) === token) {
        targetTokensRef.current.delete(task.id);
        if (input.action === 'delete') membershipPendingRef.current = false;
        setTargetOperations((operations) => {
          const operation = operations[task.id];
          if (!operation || operation.pendingAction === null) return operations;
          return {
            ...operations,
            [task.id]: createCronTaskTargetOperationState(
              null,
              operation.failedAction,
              operation.error,
              operation.retryAvailable,
            ),
          };
        });
      }
    }
  }, [commitSnapshot, controller, t]);

  const updateTask = useCallback(async (taskId: string, draft: CronTaskDraft): Promise<boolean> => {
    const current = snapshotRef.current;
    const task = current?.tasks.find((candidate) => candidate.id === taskId);
    if (!current || !task) return false;
    try {
      return await runTargetOperation(createCronTaskUpdateInput(task, current.catalogRevision, draft));
    } catch (cause) {
      setTargetOperations((operations) => ({
        ...operations,
        [taskId]: createCronTaskTargetOperationState(null, 'update', cronTaskDisplayError(cause, 'update', t), false),
      }));
      return false;
    }
  }, [runTargetOperation, t]);

  const setTaskEnabled = useCallback(async (taskId: string, enabled: boolean): Promise<boolean> => {
    const current = snapshotRef.current;
    const task = current?.tasks.find((candidate) => candidate.id === taskId);
    if (!current || !task) return false;
    return runTargetOperation(enabled
      ? createCronTaskTargetInput('enable', task, current.catalogRevision)
      : createCronTaskTargetInput('disable', task, current.catalogRevision));
  }, [runTargetOperation]);

  const deleteTask = useCallback(async (taskId: string): Promise<boolean> => {
    const current = snapshotRef.current;
    const task = current?.tasks.find((candidate) => candidate.id === taskId);
    if (!current || !task || membershipPendingRef.current || targetTokensRef.current.has(taskId)) return false;
    const token = Symbol('cron-task-delete-confirmation');
    const epoch = projectionEpochRef.current;
    confirmationTokenRef.current = token;
    const confirmed = await confirmPort.confirm(
      snapshotRef.current?.capabilities.persistence === 'config'
        ? t('cron.confirm.deletePersisted')
        : t('cron.confirm.deleteMock'),
    );
    if (!confirmed || confirmationTokenRef.current !== token
      || projectionEpochRef.current !== epoch || !activeRef.current) {
      if (confirmationTokenRef.current === token) confirmationTokenRef.current = null;
      return false;
    }
    confirmationTokenRef.current = null;
    const latest = snapshotRef.current;
    const latestTask = latest?.tasks.find((candidate) => candidate.id === taskId);
    if (!latest || !latestTask
      || latest.catalogRevision !== current.catalogRevision
      || latestTask.revision !== task.revision) return false;
    return runTargetOperation(createCronTaskTargetInput('delete', latestTask, latest.catalogRevision));
  }, [confirmPort, runTargetOperation, t]);

  const retryTaskOperation = useCallback(async (taskId: string): Promise<boolean> => {
    const retry = retryInputsRef.current.get(taskId);
    const current = snapshotRef.current;
    const task = current?.tasks.find((candidate) => candidate.id === taskId);
    if (!retry || !current || !task
      || retry.expectedCatalogRevision !== current.catalogRevision
      || retry.expectedTaskRevision !== task.revision) {
      retryInputsRef.current.delete(taskId);
      setTargetOperations((operations) => ({
        ...operations,
        [taskId]: createCronTaskTargetOperationState(null),
      }));
      return false;
    }
    return runTargetOperation(retry);
  }, [runTargetOperation]);

  const clearTaskError = useCallback((taskId: string) => {
    retryInputsRef.current.delete(taskId);
    setTargetOperations((operations) => ({
      ...operations,
      [taskId]: createCronTaskTargetOperationState(null),
    }));
  }, []);

  const cancelVisibleWork = useCallback(() => {
    projectionEpochRef.current += 1;
    controller.cancelAll();
    loadTokenRef.current = null;
    createTokenRef.current = null;
    targetTokensRef.current.clear();
    retryInputsRef.current.clear();
    membershipPendingRef.current = false;
    confirmationTokenRef.current = null;
    setLoading(false);
    setLoadError(null);
    setShowingRetainedData(false);
    setCreatePending(false);
    setCreateError(null);
    setTargetOperations({});
    setFeedback(null);
  }, [controller]);

  useEffect(() => {
    const replacement = serviceIdentityRef.current !== service;
    serviceIdentityRef.current = service;
    projectionEpochRef.current += 1;
    controller.cancelAll();
    loadTokenRef.current = null;
    createTokenRef.current = null;
    targetTokensRef.current.clear();
    retryInputsRef.current.clear();
    membershipPendingRef.current = false;
    confirmationTokenRef.current = null;
    snapshotRef.current = null;
    selectedTaskIdRef.current = null;
    setSnapshot(null);
    setSelectedTaskId(null);
    setLoading(false);
    setLoadError(null);
    setShowingRetainedData(false);
    setCreatePending(false);
    setCreateError(null);
    setTargetOperations({});
    setFeedback(null);
    if (replacement) setDraftResetVersion((version) => version + 1);
  }, [controller, service]);

  useEffect(() => {
    if (!active) {
      cancelVisibleWork();
      return;
    }
    void refresh();
    return cancelVisibleWork;
  }, [active, cancelVisibleWork, refresh]);

  return {
    snapshot,
    selectedTaskId,
    loading,
    loadError,
    showingRetainedData,
    createPending,
    createError,
    targetOperations,
    feedback,
    draftResetVersion,
    refresh,
    selectTask,
    createTask,
    updateTask,
    deleteTask,
    setTaskEnabled,
    retryTaskOperation,
    reconcileSnapshot,
    clearLoadError: () => setLoadError(null),
    clearCreateError: () => setCreateError(null),
    clearTaskError,
    clearFeedback: () => setFeedback(null),
  };
}

async function runControllerOperation(
  controller: CronTaskController,
  input: Exclude<CronTaskMutationInput, { action: 'create' }>,
) {
  switch (input.action) {
    case 'update': return controller.update(input);
    case 'delete': return controller.delete(input);
    case 'enable': return controller.enable(input);
    case 'disable': return controller.disable(input);
  }
}

function retryableCronTaskFailure(cause: unknown): boolean {
  return !(cause instanceof AppError)
    || cause.code === 'NETWORK_ERROR'
    || cause.code === 'IPC_ERROR'
    || cause.code === 'UNKNOWN_ERROR';
}

function cronTaskDisplayError(cause: unknown, action: CronTaskMutationActionForDisplay, t: Translate): string {
  if (cause instanceof AppError && cause.code === 'NOT_FOUND') return t('cron.error.notFound');
  if (cause instanceof AppError && cause.code === 'VALIDATION_ERROR') {
    return action === 'load' ? t('cron.error.loadUnavailable') : t('cron.error.rejected');
  }
  return action === 'load' ? t('cron.error.loadUnavailable') : t('cron.error.service');
}

type CronTaskMutationActionForDisplay = 'load' | 'create' | CronTaskTargetAction;

function targetSuccessMessage(action: CronTaskTargetAction, t: Translate): string {
  switch (action) {
    case 'update': return t('cron.feedback.updated');
    case 'delete': return t('cron.feedback.deleted');
    case 'enable': return t('cron.feedback.enabled');
    case 'disable': return t('cron.feedback.disabled');
  }
}
