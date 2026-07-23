import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { CronRunService } from '../../contracts/CronRunService';
import {
  cloneCronRunHandoffResult,
  cloneCronRunSnapshot,
  createCronRunHandoffInput,
  createCronRunInput,
  createCronRunRetryInput,
  type CronRun,
  type CronRunHandoffResult,
  type CronRunSnapshot,
  type CronRunStatus,
} from '../../domain/cronRun';
import { cronRunIsFailed } from '../../domain/cronRunPresentation';
import type { CronTask, CronTaskSnapshot } from '../../domain/cronTask';
import {
  EMPTY_CRON_RUN_OPERATION,
  failedCronRunOperation,
  pendingCronRunOperation,
  type CronRunOperationAction,
  type CronRunOperationState,
  type CronRunState,
} from '../../shared/cronRunState';
import { AppError } from '../../shared/types';
import { CronRunController } from './CronRunController';

export function useCronRunState(
  service: CronRunService,
  active: boolean,
  workspacePath: string | null,
  conversationId: string | null,
  onTaskSnapshot: (snapshot: CronTaskSnapshot) => void,
): CronRunState {
  const controller = useMemo(() => new CronRunController(service), [service]);
  const activeRef = useRef(active);
  activeRef.current = active;
  const workspacePathRef = useRef(workspacePath);
  workspacePathRef.current = workspacePath;
  const conversationIdRef = useRef(conversationId);
  conversationIdRef.current = conversationId;
  const onTaskSnapshotRef = useRef(onTaskSnapshot);
  onTaskSnapshotRef.current = onTaskSnapshot;
  const serviceIdentityRef = useRef(service);
  const handoffScopeRef = useRef({ workspacePath, conversationId });
  const projectionEpochRef = useRef(0);
  const snapshotRef = useRef<CronRunSnapshot | null>(null);
  const filterRef = useRef<CronRunStatus | null>(null);
  const loadTokenRef = useRef<symbol | null>(null);
  const operationTokensRef = useRef(new Map<string, symbol>());

  const [snapshot, setSnapshot] = useState<CronRunSnapshot | null>(null);
  const [statusFilter, setStatusFilterState] = useState<CronRunStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showingRetainedData, setShowingRetainedData] = useState(false);
  const [operations, setOperations] = useState<Record<string, CronRunOperationState>>({});
  const [feedback, setFeedback] = useState<string | null>(null);
  const [handoffReceipt, setHandoffReceipt] = useState<CronRunHandoffResult | null>(null);

  const commitSnapshot = useCallback((next: CronRunSnapshot) => {
    const detached = filterHistorySnapshot(next, filterRef.current);
    snapshotRef.current = detached;
    setSnapshot(detached);
  }, []);

  const refresh = useCallback(async (): Promise<boolean> => {
    if (!activeRef.current) return false;
    const token = Symbol('cron-run-load');
    const epoch = projectionEpochRef.current;
    loadTokenRef.current = token;
    setLoading(true);
    setLoadError(null);
    try {
      const next = await controller.load(null, filterRef.current);
      if (!next || loadTokenRef.current !== token || projectionEpochRef.current !== epoch || !activeRef.current) {
        return false;
      }
      commitSnapshot(next);
      setShowingRetainedData(false);
      return true;
    } catch (cause) {
      if (loadTokenRef.current === token && projectionEpochRef.current === epoch && activeRef.current) {
        setLoadError(cronRunDisplayError(cause, 'load'));
        setShowingRetainedData(snapshotRef.current !== null);
      }
      return false;
    } finally {
      if (loadTokenRef.current === token) {
        loadTokenRef.current = null;
        setLoading(false);
      }
    }
  }, [commitSnapshot, controller]);

  const setStatusFilter = useCallback((status: CronRunStatus | null) => {
    filterRef.current = status;
    setStatusFilterState(status);
    if (activeRef.current) void refresh();
  }, [refresh]);

  const runOperation = useCallback(async (
    key: string,
    action: CronRunOperationAction,
    execute: () => Promise<import('../../domain/cronRun').CronRunMutationResult | null>,
  ): Promise<boolean> => {
    if (!activeRef.current || operationTokensRef.current.has(key)) return false;
    const token = Symbol(`cron-run-${action}`);
    const epoch = projectionEpochRef.current;
    operationTokensRef.current.set(key, token);
    setOperations((current) => ({
      ...current,
      [key]: pendingCronRunOperation(action),
    }));
    setFeedback(null);
    try {
      const result = await execute();
      if (!result || operationTokensRef.current.get(key) !== token
        || projectionEpochRef.current !== epoch || !activeRef.current) {
        return false;
      }
      commitSnapshot(result.history);
      onTaskSnapshotRef.current(result.taskSnapshot);
      setOperations((current) => ({ ...current, [key]: { ...EMPTY_CRON_RUN_OPERATION } }));
      setFeedback(cronRunIsFailed(result.run)
        ? '模拟运行已记录失败结果'
        : action === 'retry' ? 'Cron 失败运行已重试' : '模拟运行已完成');
      return true;
    } catch (cause) {
      if (operationTokensRef.current.get(key) === token
        && projectionEpochRef.current === epoch && activeRef.current) {
        setOperations((current) => ({
          ...current,
          [key]: failedCronRunOperation(cronRunDisplayError(cause, action)),
        }));
      }
      return false;
    } finally {
      if (operationTokensRef.current.get(key) === token) operationTokensRef.current.delete(key);
    }
  }, [commitSnapshot]);

  const runTask = useCallback(async (
    task: Pick<CronTask, 'id' | 'revision'>,
    catalogRevision: number,
  ): Promise<boolean> => {
    try {
      const input = createCronRunInput(task, catalogRevision);
      return runOperation(task.id, 'run', () => controller.run(input));
    } catch (cause) {
      setOperations((current) => ({
        ...current,
        [task.id]: failedCronRunOperation(cronRunDisplayError(cause, 'run')),
      }));
      return false;
    }
  }, [controller, runOperation]);

  const retryRun = useCallback(async (
    run: CronRun,
    task: Pick<CronTask, 'id' | 'revision'>,
    catalogRevision: number,
  ): Promise<boolean> => {
    if (run.taskId !== task.id || !cronRunIsFailed(run) || !run.failure?.retryable) return false;
    try {
      const input = createCronRunRetryInput(task, catalogRevision, run.id);
      return runOperation(run.id, 'retry', () => controller.retry(input));
    } catch (cause) {
      setOperations((current) => ({
        ...current,
        [run.id]: failedCronRunOperation(cronRunDisplayError(cause, 'retry')),
      }));
      return false;
    }
  }, [controller, runOperation]);

  const handoffRun = useCallback(async (run: CronRun): Promise<boolean> => {
    const workspace = workspacePathRef.current;
    if (!workspace || run.status !== 'succeeded' || run.result?.kind !== 'prompt' || run.handoff) return false;
    if (operationTokensRef.current.has(run.id)) return false;
    const current = snapshotRef.current;
    if (!current) return false;
    let input;
    try {
      input = createCronRunHandoffInput(
        run.id,
        current.historyRevision,
        workspace,
        conversationIdRef.current,
      );
    } catch (cause) {
      setOperations((operations) => ({
        ...operations,
        [run.id]: failedCronRunOperation(cronRunDisplayError(cause, 'handoff')),
      }));
      return false;
    }
    const token = Symbol('cron-run-handoff');
    const epoch = projectionEpochRef.current;
    operationTokensRef.current.set(run.id, token);
    setOperations((currentOperations) => ({
      ...currentOperations,
      [run.id]: pendingCronRunOperation('handoff'),
    }));
    setFeedback(null);
    try {
      const result = await controller.handoff(input);
      if (!result || operationTokensRef.current.get(run.id) !== token
        || projectionEpochRef.current !== epoch || !activeRef.current) {
        return false;
      }
      commitSnapshot(result.history);
      setHandoffReceipt(cloneCronRunHandoffResult(result));
      setOperations((currentOperations) => ({
        ...currentOperations,
        [run.id]: { ...EMPTY_CRON_RUN_OPERATION },
      }));
      setFeedback('Prompt 已发送到工作台会话');
      return true;
    } catch (cause) {
      if (operationTokensRef.current.get(run.id) === token
        && projectionEpochRef.current === epoch && activeRef.current) {
        setOperations((currentOperations) => ({
          ...currentOperations,
          [run.id]: failedCronRunOperation(cronRunDisplayError(cause, 'handoff')),
        }));
      }
      return false;
    } finally {
      if (operationTokensRef.current.get(run.id) === token) operationTokensRef.current.delete(run.id);
    }
  }, [commitSnapshot, controller]);

  const clearOperation = useCallback((id: string) => {
    setOperations((current) => {
      if (!current[id]) return current;
      return { ...current, [id]: { ...EMPTY_CRON_RUN_OPERATION } };
    });
  }, []);

  const clearFeedback = useCallback(() => setFeedback(null), []);
  const clearHandoffReceipt = useCallback(() => setHandoffReceipt(null), []);

  const cancelVisibleWork = useCallback(() => {
    projectionEpochRef.current += 1;
    controller.cancelAll();
    loadTokenRef.current = null;
    operationTokensRef.current.clear();
    setLoading(false);
    setLoadError(null);
    setShowingRetainedData(false);
    setOperations({});
    setFeedback(null);
  }, [controller]);

  useEffect(() => {
    const replacement = serviceIdentityRef.current !== service;
    serviceIdentityRef.current = service;
    if (!replacement) return;
    cancelVisibleWork();
    snapshotRef.current = null;
    setSnapshot(null);
    filterRef.current = null;
    setStatusFilterState(null);
    setHandoffReceipt(null);
  }, [cancelVisibleWork, service]);

  useEffect(() => {
    const previous = handoffScopeRef.current;
    handoffScopeRef.current = { workspacePath, conversationId };
    if (previous.workspacePath === workspacePath && previous.conversationId === conversationId) return;
    cancelVisibleWork();
    setHandoffReceipt(null);
  }, [cancelVisibleWork, conversationId, workspacePath]);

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
    statusFilter,
    loading,
    loadError,
    showingRetainedData,
    operations,
    feedback,
    handoffReceipt,
    refresh,
    setStatusFilter,
    runTask,
    retryRun,
    handoffRun,
    clearOperation,
    clearFeedback,
    clearHandoffReceipt,
  };
}

function filterHistorySnapshot(snapshot: CronRunSnapshot, status: CronRunStatus | null): CronRunSnapshot {
  const detached = cloneCronRunSnapshot(snapshot);
  return {
    ...detached,
    filter: { taskId: null, status },
    runs: status === null ? detached.runs : detached.runs.filter((run) => run.status === status),
  };
}

function cronRunDisplayError(
  cause: unknown,
  action: 'load' | CronRunOperationAction,
): string {
  if (cause instanceof AppError && cause.code === 'NOT_FOUND') return 'Cron 运行记录已不存在，请刷新历史';
  if (cause instanceof AppError && cause.code === 'VALIDATION_ERROR') {
    return action === 'load' ? 'Cron 运行历史暂时无法读取' : 'Cron 运行操作未被接受，请刷新后重试';
  }
  if (action === 'handoff') return 'Prompt 暂时无法发送到工作台，请重试';
  return action === 'load' ? 'Cron 运行历史暂时无法读取' : 'Cron 运行服务暂时不可用，请重试';
}
