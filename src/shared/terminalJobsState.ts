import type {
  BackgroundJobWorkspaceSnapshot,
  TerminalWorkspaceSnapshot,
} from '../domain/terminalJobs';

export type TerminalMutationPending = 'create' | 'submit' | 'resize' | 'stop' | 'close' | null;
export type BackgroundJobMutationPending = 'start' | 'stop' | null;

export interface TerminalJobsState {
  workspacePath: string | null;
  terminalSnapshot: TerminalWorkspaceSnapshot | null;
  terminalLoading: boolean;
  terminalError: string | null;
  terminalMutationPending: TerminalMutationPending;
  terminalMutationError: string | null;
  selectedTerminalSessionId: string | null;
  jobsSnapshot: BackgroundJobWorkspaceSnapshot | null;
  jobsLoading: boolean;
  jobsError: string | null;
  jobsMutationPending: BackgroundJobMutationPending;
  jobsMutationError: string | null;
  selectedBackgroundJobId: string | null;
  runningJobCount: number;
  selectTerminalSession: (sessionId: string) => void;
  selectBackgroundJob: (jobId: string) => void;
  refreshTerminal: () => Promise<boolean>;
  createTerminalSession: () => Promise<boolean>;
  submitTerminalInput: (sessionId: string, input: string) => Promise<boolean>;
  resizeTerminalSession: (sessionId: string, columns: number, rows: number) => Promise<boolean>;
  stopTerminalSession: (sessionId: string) => Promise<boolean>;
  closeTerminalSession: (sessionId: string) => Promise<boolean>;
  refreshJobs: () => Promise<boolean>;
  startBackgroundJob: (command: string) => Promise<boolean>;
  stopBackgroundJob: (jobId: string) => Promise<boolean>;
}

export function createTerminalJobsState(
  workspacePath: string | null,
  terminalSnapshot: TerminalWorkspaceSnapshot | null,
  terminalLoading: boolean,
  terminalError: string | null,
  terminalMutationPending: TerminalMutationPending,
  terminalMutationError: string | null,
  selectedTerminalSessionId: string | null,
  jobsSnapshot: BackgroundJobWorkspaceSnapshot | null,
  jobsLoading: boolean,
  jobsError: string | null,
  jobsMutationPending: BackgroundJobMutationPending,
  jobsMutationError: string | null,
  selectedBackgroundJobId: string | null,
  runningJobCount: number,
  selectTerminalSession: (sessionId: string) => void,
  selectBackgroundJob: (jobId: string) => void,
  refreshTerminal: () => Promise<boolean>,
  createTerminalSession: () => Promise<boolean>,
  submitTerminalInput: (sessionId: string, input: string) => Promise<boolean>,
  resizeTerminalSession: (sessionId: string, columns: number, rows: number) => Promise<boolean>,
  stopTerminalSession: (sessionId: string) => Promise<boolean>,
  closeTerminalSession: (sessionId: string) => Promise<boolean>,
  refreshJobs: () => Promise<boolean>,
  startBackgroundJob: (command: string) => Promise<boolean>,
  stopBackgroundJob: (jobId: string) => Promise<boolean>,
): TerminalJobsState {
  return {
    workspacePath,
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
    runningJobCount,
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
  };
}
