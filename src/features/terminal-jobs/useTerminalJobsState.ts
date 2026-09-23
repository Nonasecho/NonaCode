import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRequestEpoch } from '../../shared/useRequestEpoch';
import type { BackgroundJobService } from '../../contracts/BackgroundJobService';
import type { TerminalService } from '../../contracts/TerminalService';
import type {
  BackgroundJobWorkspaceSnapshot,
  TerminalWorkspaceSnapshot,
} from '../../domain/terminalJobs';
import {
  closeTerminalSessionInput,
  createTerminalSessionInput,
  resizeTerminalSessionInput,
  runningBackgroundJobCount,
  startBackgroundJobInput,
  stopBackgroundJobInput,
  stopTerminalSessionInput,
  submitTerminalInputInput,
} from '../../domain/terminalJobs';
import {
  createTerminalJobsState,
  type BackgroundJobMutationPending,
  type TerminalJobsState,
  type TerminalMutationPending,
} from '../../shared/terminalJobsState';
import { TerminalJobsController } from './TerminalJobsController';
import { useI18n } from '../../i18n';

export type {
  BackgroundJobMutationPending,
  TerminalJobsState,
  TerminalMutationPending,
} from '../../shared/terminalJobsState';

export function useTerminalJobsState(
  terminalService: TerminalService,
  backgroundJobService: BackgroundJobService,
  workspacePath: string | null,
): TerminalJobsState {
  const { t } = useI18n();
  const controller = useMemo(
    () => new TerminalJobsController(terminalService, backgroundJobService),
    [backgroundJobService, terminalService],
  );
  const [terminalSnapshot, setTerminalSnapshot] = useState<TerminalWorkspaceSnapshot | null>(null);
  const [terminalLoading, setTerminalLoading] = useState(false);
  const [terminalError, setTerminalError] = useState<string | null>(null);
  const [terminalMutationPending, setTerminalMutationPending] = useState<TerminalMutationPending>(null);
  const [terminalMutationError, setTerminalMutationError] = useState<string | null>(null);
  const [selectedTerminalSessionId, setSelectedTerminalSessionId] = useState<string | null>(null);
  const [jobsSnapshot, setJobsSnapshot] = useState<BackgroundJobWorkspaceSnapshot | null>(null);
  const [jobsLoading, setJobsLoading] = useState(false);
  const [jobsError, setJobsError] = useState<string | null>(null);
  const [jobsMutationPending, setJobsMutationPending] = useState<BackgroundJobMutationPending>(null);
  const [jobsMutationError, setJobsMutationError] = useState<string | null>(null);
  const [selectedBackgroundJobId, setSelectedBackgroundJobId] = useState<string | null>(null);
  const terminalSnapshotRef = useRef<TerminalWorkspaceSnapshot | null>(null);
  const jobsSnapshotRef = useRef<BackgroundJobWorkspaceSnapshot | null>(null);
  const activeScopeRef = useRef<string | null>(null);
  const requestEpoch = useRequestEpoch();
  const terminalReadTokenRef = useRef<symbol | null>(null);
  const terminalMutationTokenRef = useRef<symbol | null>(null);
  const jobsReadTokenRef = useRef<symbol | null>(null);
  const jobsMutationTokenRef = useRef<symbol | null>(null);

  const applyTerminalSnapshot = useCallback((
    snapshot: TerminalWorkspaceSnapshot,
    preferredSessionId?: string | null,
  ) => {
    terminalSnapshotRef.current = snapshot;
    setTerminalSnapshot(snapshot);
    setSelectedTerminalSessionId((current) => {
      if (preferredSessionId && snapshot.sessions.some((session) => session.id === preferredSessionId)) {
        return preferredSessionId;
      }
      if (current && snapshot.sessions.some((session) => session.id === current)) return current;
      return snapshot.sessions[0]?.id ?? null;
    });
  }, []);

  const applyJobsSnapshot = useCallback((
    snapshot: BackgroundJobWorkspaceSnapshot,
    preferredJobId?: string | null,
  ) => {
    jobsSnapshotRef.current = snapshot;
    setJobsSnapshot(snapshot);
    setSelectedBackgroundJobId((current) => {
      if (preferredJobId && snapshot.jobs.some((job) => job.id === preferredJobId)) return preferredJobId;
      if (current && snapshot.jobs.some((job) => job.id === current)) return current;
      return snapshot.jobs[0]?.id ?? null;
    });
  }, []);

  const refreshTerminal = useCallback(async (): Promise<boolean> => {
    const scope = activeScopeRef.current;
    if (!scope) return false;
    const scopeEpoch = requestEpoch.current();
    const token = Symbol('terminal-read');
    terminalReadTokenRef.current = token;
    setTerminalLoading(true);
    setTerminalError(null);
    try {
      const snapshot = await controller.refreshTerminal();
      if (
        !snapshot
        || terminalReadTokenRef.current !== token
        || !requestEpoch.isCurrent(scopeEpoch)
        || activeScopeRef.current !== scope
      ) return false;
      applyTerminalSnapshot(snapshot);
      return true;
    } catch {
      if (
        terminalReadTokenRef.current === token
        && requestEpoch.isCurrent(scopeEpoch)
        && activeScopeRef.current === scope
      ) setTerminalError(t('dock.error.terminalLoad'));
      return false;
    } finally {
      if (terminalReadTokenRef.current === token) {
        terminalReadTokenRef.current = null;
        setTerminalLoading(false);
      }
    }
  }, [applyTerminalSnapshot, controller, t]);

  const refreshJobs = useCallback(async (): Promise<boolean> => {
    const scope = activeScopeRef.current;
    if (!scope) return false;
    const scopeEpoch = requestEpoch.current();
    const token = Symbol('jobs-read');
    jobsReadTokenRef.current = token;
    setJobsLoading(true);
    setJobsError(null);
    try {
      const snapshot = await controller.refreshJobs();
      if (
        !snapshot
        || jobsReadTokenRef.current !== token
        || !requestEpoch.isCurrent(scopeEpoch)
        || activeScopeRef.current !== scope
      ) return false;
      applyJobsSnapshot(snapshot);
      return true;
    } catch {
      if (
        jobsReadTokenRef.current === token
        && requestEpoch.isCurrent(scopeEpoch)
        && activeScopeRef.current === scope
      ) setJobsError(t('dock.error.jobsLoad'));
      return false;
    } finally {
      if (jobsReadTokenRef.current === token) {
        jobsReadTokenRef.current = null;
        setJobsLoading(false);
      }
    }
  }, [applyJobsSnapshot, controller, t]);

  const runTerminalMutation = useCallback(async (
    pending: Exclude<TerminalMutationPending, null>,
    execute: (
      controller: TerminalJobsController,
      workspacePath: string,
      snapshot: TerminalWorkspaceSnapshot,
    ) => Promise<TerminalWorkspaceSnapshot | null>,
    preferredSession: (snapshot: TerminalWorkspaceSnapshot) => string | null = () => null,
  ): Promise<boolean> => {
    const scope = activeScopeRef.current;
    const current = terminalSnapshotRef.current;
    if (!scope || !current || terminalMutationTokenRef.current) return false;
    const scopeEpoch = requestEpoch.current();
    const token = Symbol(`terminal-${pending}`);
    terminalMutationTokenRef.current = token;
    setTerminalMutationPending(pending);
    setTerminalMutationError(null);
    try {
      const snapshot = await execute(controller, scope, current);
      if (
        !snapshot
        || terminalMutationTokenRef.current !== token
        || !requestEpoch.isCurrent(scopeEpoch)
        || activeScopeRef.current !== scope
      ) return false;
      applyTerminalSnapshot(snapshot, preferredSession(snapshot));
      return true;
    } catch {
      if (
        terminalMutationTokenRef.current === token
        && requestEpoch.isCurrent(scopeEpoch)
        && activeScopeRef.current === scope
      ) setTerminalMutationError(t('dock.error.terminalMutation'));
      return false;
    } finally {
      if (terminalMutationTokenRef.current === token) {
        terminalMutationTokenRef.current = null;
        setTerminalMutationPending(null);
      }
    }
  }, [applyTerminalSnapshot, controller, t]);

  const runJobsMutation = useCallback(async (
    pending: Exclude<BackgroundJobMutationPending, null>,
    execute: (
      controller: TerminalJobsController,
      workspacePath: string,
      snapshot: BackgroundJobWorkspaceSnapshot,
    ) => Promise<BackgroundJobWorkspaceSnapshot | null>,
    preferredJob: (snapshot: BackgroundJobWorkspaceSnapshot) => string | null = () => null,
  ): Promise<boolean> => {
    const scope = activeScopeRef.current;
    const current = jobsSnapshotRef.current;
    if (!scope || !current || jobsMutationTokenRef.current) return false;
    const scopeEpoch = requestEpoch.current();
    const token = Symbol(`jobs-${pending}`);
    jobsMutationTokenRef.current = token;
    setJobsMutationPending(pending);
    setJobsMutationError(null);
    try {
      const snapshot = await execute(controller, scope, current);
      if (
        !snapshot
        || jobsMutationTokenRef.current !== token
        || !requestEpoch.isCurrent(scopeEpoch)
        || activeScopeRef.current !== scope
      ) return false;
      applyJobsSnapshot(snapshot, preferredJob(snapshot));
      return true;
    } catch {
      if (
        jobsMutationTokenRef.current === token
        && requestEpoch.isCurrent(scopeEpoch)
        && activeScopeRef.current === scope
      ) setJobsMutationError(t('dock.error.jobsMutation'));
      return false;
    } finally {
      if (jobsMutationTokenRef.current === token) {
        jobsMutationTokenRef.current = null;
        setJobsMutationPending(null);
      }
    }
  }, [applyJobsSnapshot, controller, t]);

  const createTerminalSession = useCallback(() => runTerminalMutation(
    'create',
    (currentController, currentWorkspace, snapshot) => currentController.createSession(
      createTerminalSessionInput(currentWorkspace, snapshot.revision),
    ),
    (snapshot) => snapshot.sessions.at(-1)?.id ?? null,
  ), [runTerminalMutation]);

  const submitTerminalInput = useCallback((sessionId: string, input: string) => {
    return runTerminalMutation(
      'submit',
      (currentController, currentWorkspace, snapshot) => currentController.submitInput(
        submitTerminalInputInput(currentWorkspace, snapshot.revision, sessionId, input),
      ),
      () => sessionId,
    );
  }, [runTerminalMutation]);

  const resizeTerminalSession = useCallback((sessionId: string, columns: number, rows: number) => (
    runTerminalMutation(
      'resize',
      (currentController, currentWorkspace, snapshot) => currentController.resizeSession(
        resizeTerminalSessionInput(currentWorkspace, snapshot.revision, sessionId, columns, rows),
      ),
      () => sessionId,
    )
  ), [runTerminalMutation]);

  const stopTerminalSession = useCallback((sessionId: string) => runTerminalMutation(
    'stop',
    (currentController, currentWorkspace, snapshot) => currentController.stopSession(
      stopTerminalSessionInput(currentWorkspace, snapshot.revision, sessionId),
    ),
    () => sessionId,
  ), [runTerminalMutation]);

  const closeTerminalSession = useCallback((sessionId: string) => runTerminalMutation(
    'close',
    (currentController, currentWorkspace, snapshot) => currentController.closeSession(
      closeTerminalSessionInput(currentWorkspace, snapshot.revision, sessionId),
    ),
  ), [runTerminalMutation]);

  const startBackgroundJob = useCallback((command: string) => {
    return runJobsMutation(
      'start',
      (currentController, currentWorkspace, snapshot) => currentController.startJob(
        startBackgroundJobInput(currentWorkspace, snapshot.revision, command),
      ),
      (snapshot) => snapshot.jobs[0]?.id ?? null,
    );
  }, [runJobsMutation]);

  const stopBackgroundJob = useCallback((jobId: string) => runJobsMutation(
    'stop',
    (currentController, currentWorkspace, snapshot) => currentController.stopJob(
      stopBackgroundJobInput(currentWorkspace, snapshot.revision, jobId),
    ),
    () => jobId,
  ), [runJobsMutation]);

  const selectTerminalSession = useCallback((sessionId: string) => {
    if (terminalSnapshotRef.current?.sessions.some((session) => session.id === sessionId)) {
      setSelectedTerminalSessionId(sessionId);
    }
  }, []);

  const selectBackgroundJob = useCallback((jobId: string) => {
    if (jobsSnapshotRef.current?.jobs.some((job) => job.id === jobId)) {
      setSelectedBackgroundJobId(jobId);
    }
  }, []);

  useEffect(() => {
    const normalized = workspacePath?.trim() || null;
    requestEpoch.invalidate();
    activeScopeRef.current = normalized;
    controller.setActiveWorkspace(normalized);
    terminalReadTokenRef.current = null;
    terminalMutationTokenRef.current = null;
    jobsReadTokenRef.current = null;
    jobsMutationTokenRef.current = null;
    terminalSnapshotRef.current = null;
    jobsSnapshotRef.current = null;
    setTerminalSnapshot(null);
    setTerminalLoading(Boolean(normalized));
    setTerminalError(null);
    setTerminalMutationPending(null);
    setTerminalMutationError(null);
    setSelectedTerminalSessionId(null);
    setJobsSnapshot(null);
    setJobsLoading(Boolean(normalized));
    setJobsError(null);
    setJobsMutationPending(null);
    setJobsMutationError(null);
    setSelectedBackgroundJobId(null);
    if (normalized) {
      void refreshTerminal();
      void refreshJobs();
    }
    return () => {
      controller.cancelAll();
      if (activeScopeRef.current === normalized) {
        requestEpoch.invalidate();
        activeScopeRef.current = null;
        terminalReadTokenRef.current = null;
        terminalMutationTokenRef.current = null;
        jobsReadTokenRef.current = null;
        jobsMutationTokenRef.current = null;
      }
    };
  }, [controller, refreshJobs, refreshTerminal, workspacePath]);

  return createTerminalJobsState(
    workspacePath?.trim() || null,
    terminalSnapshot,
    terminalLoading,
    terminalError,
    terminalMutationPending,
    terminalMutationError,
    selectedTerminalSessionId,
    jobsSnapshot,
    jobsLoading,
    jobsError,
    jobsMutationPending,
    jobsMutationError,
    selectedBackgroundJobId,
    runningBackgroundJobCount(jobsSnapshot),
    selectTerminalSession,
    selectBackgroundJob,
    refreshTerminal,
    createTerminalSession,
    submitTerminalInput,
    resizeTerminalSession,
    stopTerminalSession,
    closeTerminalSession,
    refreshJobs,
    startBackgroundJob,
    stopBackgroundJob,
  );
}
