import type { BackgroundJobService } from '../../contracts/BackgroundJobService';
import type { TerminalService } from '../../contracts/TerminalService';
import type {
  BackgroundJobMutationInput,
  BackgroundJobWorkspaceSnapshot,
  CloseTerminalSessionInput,
  CreateTerminalSessionInput,
  ResizeTerminalSessionInput,
  StartBackgroundJobInput,
  StopBackgroundJobInput,
  StopTerminalSessionInput,
  SubmitTerminalInputInput,
  TerminalMutationInput,
  TerminalWorkspaceSnapshot,
} from '../../domain/terminalJobs';
import {
  backgroundJobLoadInputValidationError,
  backgroundJobIsRunning,
  backgroundJobWasStopped,
  backgroundJobMutationValidationError,
  backgroundJobWorkspaceSnapshotValidationError,
  cloneBackgroundJobWorkspaceSnapshot,
  cloneTerminalWorkspaceSnapshot,
  terminalLoadInputValidationError,
  terminalMutationValidationError,
  terminalSessionWasStopped,
  terminalWorkspaceSnapshotValidationError,
} from '../../domain/terminalJobs';
import { AppError } from '../../shared/types';

export class TerminalJobsController {
  private activeWorkspacePath: string | null = null;
  private terminalReadEpoch = 0;
  private terminalMutationEpoch = 0;
  private jobsReadEpoch = 0;
  private jobsMutationEpoch = 0;

  constructor(
    private readonly terminalService: TerminalService,
    private readonly backgroundJobService: BackgroundJobService,
  ) {}

  setActiveWorkspace(workspacePath: string | null): void {
    const normalized = workspacePath?.trim() || null;
    if (normalized !== null) {
      const terminalError = terminalLoadInputValidationError({ workspacePath: normalized });
      if (terminalError) throw new AppError('VALIDATION_ERROR', terminalError);
      const jobsError = backgroundJobLoadInputValidationError({ workspacePath: normalized });
      if (jobsError) throw new AppError('VALIDATION_ERROR', jobsError);
    }
    if (normalized === this.activeWorkspacePath) return;
    this.activeWorkspacePath = normalized;
    this.cancelAll();
  }

  cancelAll(): void {
    this.terminalReadEpoch += 1;
    this.terminalMutationEpoch += 1;
    this.jobsReadEpoch += 1;
    this.jobsMutationEpoch += 1;
  }

  async refreshTerminal(): Promise<TerminalWorkspaceSnapshot | null> {
    const workspacePath = this.requireActiveWorkspace();
    const epoch = ++this.terminalReadEpoch;
    try {
      const snapshot = await this.terminalService.loadSessions({ workspacePath });
      if (epoch !== this.terminalReadEpoch || workspacePath !== this.activeWorkspacePath) return null;
      validateTerminalSnapshot(snapshot, workspacePath);
      return cloneTerminalWorkspaceSnapshot(snapshot);
    } catch (error) {
      if (epoch !== this.terminalReadEpoch || workspacePath !== this.activeWorkspacePath) return null;
      throw error;
    }
  }

  createSession(input: CreateTerminalSessionInput): Promise<TerminalWorkspaceSnapshot | null> {
    return this.mutateTerminal(input, (service) => service.createSession(input));
  }

  submitInput(input: SubmitTerminalInputInput): Promise<TerminalWorkspaceSnapshot | null> {
    return this.mutateTerminal(input, (service) => service.submitInput(input));
  }

  resizeSession(input: ResizeTerminalSessionInput): Promise<TerminalWorkspaceSnapshot | null> {
    return this.mutateTerminal(input, (service) => service.resizeSession(input));
  }

  stopSession(input: StopTerminalSessionInput): Promise<TerminalWorkspaceSnapshot | null> {
    return this.mutateTerminal(input, (service) => service.stopSession(input));
  }

  closeSession(input: CloseTerminalSessionInput): Promise<TerminalWorkspaceSnapshot | null> {
    return this.mutateTerminal(input, (service) => service.closeSession(input));
  }

  async refreshJobs(): Promise<BackgroundJobWorkspaceSnapshot | null> {
    const workspacePath = this.requireActiveWorkspace();
    const epoch = ++this.jobsReadEpoch;
    try {
      const snapshot = await this.backgroundJobService.loadJobs({ workspacePath });
      if (epoch !== this.jobsReadEpoch || workspacePath !== this.activeWorkspacePath) return null;
      validateBackgroundJobSnapshot(snapshot, workspacePath);
      return cloneBackgroundJobWorkspaceSnapshot(snapshot);
    } catch (error) {
      if (epoch !== this.jobsReadEpoch || workspacePath !== this.activeWorkspacePath) return null;
      throw error;
    }
  }

  startJob(input: StartBackgroundJobInput): Promise<BackgroundJobWorkspaceSnapshot | null> {
    return this.mutateJobs(input, (service) => service.startJob(input));
  }

  stopJob(input: StopBackgroundJobInput): Promise<BackgroundJobWorkspaceSnapshot | null> {
    return this.mutateJobs(input, (service) => service.stopJob(input));
  }

  private async mutateTerminal(
    input: TerminalMutationInput,
    execute: (service: TerminalService) => Promise<TerminalWorkspaceSnapshot>,
  ): Promise<TerminalWorkspaceSnapshot | null> {
    const inputError = terminalMutationValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    this.assertActiveScope(input.workspacePath);
    const epoch = ++this.terminalMutationEpoch;
    this.terminalReadEpoch += 1;
    try {
      const snapshot = await execute(this.terminalService);
      if (epoch !== this.terminalMutationEpoch || input.workspacePath !== this.activeWorkspacePath) return null;
      validateTerminalMutationSnapshot(snapshot, input);
      return cloneTerminalWorkspaceSnapshot(snapshot);
    } catch (error) {
      if (epoch !== this.terminalMutationEpoch || input.workspacePath !== this.activeWorkspacePath) return null;
      throw error;
    }
  }

  private async mutateJobs(
    input: BackgroundJobMutationInput,
    execute: (service: BackgroundJobService) => Promise<BackgroundJobWorkspaceSnapshot>,
  ): Promise<BackgroundJobWorkspaceSnapshot | null> {
    const inputError = backgroundJobMutationValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    this.assertActiveScope(input.workspacePath);
    const epoch = ++this.jobsMutationEpoch;
    this.jobsReadEpoch += 1;
    try {
      const snapshot = await execute(this.backgroundJobService);
      if (epoch !== this.jobsMutationEpoch || input.workspacePath !== this.activeWorkspacePath) return null;
      validateBackgroundJobMutationSnapshot(snapshot, input);
      return cloneBackgroundJobWorkspaceSnapshot(snapshot);
    } catch (error) {
      if (epoch !== this.jobsMutationEpoch || input.workspacePath !== this.activeWorkspacePath) return null;
      throw error;
    }
  }

  private requireActiveWorkspace(): string {
    if (!this.activeWorkspacePath) {
      throw new AppError('VALIDATION_ERROR', 'Terminal and Background Jobs require an active workspace');
    }
    return this.activeWorkspacePath;
  }

  private assertActiveScope(workspacePath: string): void {
    if (!this.activeWorkspacePath || workspacePath !== this.activeWorkspacePath) {
      throw new AppError(
        'VALIDATION_ERROR',
        'Terminal or Background Job input does not match the active workspace',
      );
    }
  }
}

function validateTerminalSnapshot(
  snapshot: TerminalWorkspaceSnapshot,
  workspacePath: string,
): void {
  const error = terminalWorkspaceSnapshotValidationError(snapshot);
  if (error) throw new AppError('IPC_ERROR', error);
  if (snapshot.workspacePath !== workspacePath) {
    throw new AppError('IPC_ERROR', 'Terminal result workspace is invalid');
  }
}

function validateTerminalMutationSnapshot(
  snapshot: TerminalWorkspaceSnapshot,
  input: TerminalMutationInput,
): void {
  validateTerminalSnapshot(snapshot, input.workspacePath);
  const allowsNoop = input.action === 'resize-session';
  if (
    snapshot.revision !== input.expectedRevision + 1
    && (!allowsNoop || snapshot.revision !== input.expectedRevision)
  ) {
    throw new AppError('IPC_ERROR', 'Terminal result revision is invalid');
  }
  switch (input.action) {
    case 'create-session':
      if (snapshot.sessions.length === 0) {
        throw new AppError('IPC_ERROR', 'Terminal result does not contain the created session');
      }
      return;
    case 'submit-input': {
      const session = snapshot.sessions.find((candidate) => candidate.id === input.sessionId);
      if (!session || !session.lines.some((line) => line.kind === 'input' && line.text === input.input)) {
        throw new AppError('IPC_ERROR', 'Terminal result does not contain the submitted input');
      }
      return;
    }
    case 'resize-session': {
      const session = snapshot.sessions.find((candidate) => candidate.id === input.sessionId);
      if (!session || session.columns !== input.columns || session.rows !== input.rows) {
        throw new AppError('IPC_ERROR', 'Terminal result dimensions do not match the resize');
      }
      return;
    }
    case 'stop-session': {
      const session = snapshot.sessions.find((candidate) => candidate.id === input.sessionId);
      if (!session || !terminalSessionWasStopped(session)) {
        throw new AppError('IPC_ERROR', 'Terminal result does not contain the stopped session');
      }
      return;
    }
    case 'close-session':
      if (snapshot.sessions.some((candidate) => candidate.id === input.sessionId)) {
        throw new AppError('IPC_ERROR', 'Terminal result still contains the closed session');
      }
      return;
    default:
      return assertNever(input);
  }
}

function validateBackgroundJobSnapshot(
  snapshot: BackgroundJobWorkspaceSnapshot,
  workspacePath: string,
): void {
  const error = backgroundJobWorkspaceSnapshotValidationError(snapshot);
  if (error) throw new AppError('IPC_ERROR', error);
  if (snapshot.workspacePath !== workspacePath) {
    throw new AppError('IPC_ERROR', 'Background Job result workspace is invalid');
  }
}

function validateBackgroundJobMutationSnapshot(
  snapshot: BackgroundJobWorkspaceSnapshot,
  input: BackgroundJobMutationInput,
): void {
  validateBackgroundJobSnapshot(snapshot, input.workspacePath);
  if (snapshot.revision !== input.expectedRevision + 1) {
    throw new AppError('IPC_ERROR', 'Background Job result revision is invalid');
  }
  switch (input.action) {
    case 'start-job':
      if (!snapshot.jobs.some((job) => job.command === input.command && backgroundJobIsRunning(job))) {
        throw new AppError('IPC_ERROR', 'Background Job result does not contain the started job');
      }
      return;
    case 'stop-job': {
      const job = snapshot.jobs.find((candidate) => candidate.id === input.jobId);
      if (!job || !backgroundJobWasStopped(job)) {
        throw new AppError('IPC_ERROR', 'Background Job result does not contain the stopped job');
      }
      return;
    }
    default:
      return assertNever(input);
  }
}

function assertNever(value: never): never {
  throw new AppError('IPC_ERROR', `Unhandled Terminal/Background Job result: ${String(value)}`);
}
