import type {
  BackgroundJob,
  BackgroundJobMutationInput,
  BackgroundJobWorkspaceSnapshot,
  CloseTerminalSessionInput,
  CreateTerminalSessionInput,
  ProcessOutputKind,
  ResizeTerminalSessionInput,
  StartBackgroundJobInput,
  StopBackgroundJobInput,
  StopTerminalSessionInput,
  SubmitTerminalInputInput,
  TerminalJobsWorkspaceState,
  TerminalMutationInput,
  TerminalSession,
  TerminalWorkspaceSnapshot,
} from '../domain/terminalJobs';
import {
  BACKGROUND_JOB_MAX_COUNT,
  TERMINAL_OUTPUT_MAX_LINES,
  TERMINAL_SESSION_MAX_COUNT,
  backgroundJobCapabilities,
  backgroundJobLoadInputValidationError,
  backgroundJobMutationValidationError,
  backgroundJobWorkspaceSnapshotValidationError,
  backgroundJobWorkspaceStateValidationError,
  cloneBackgroundJobWorkspaceSnapshot,
  cloneBackgroundJobWorkspaceState,
  cloneTerminalJobsWorkspaceState,
  cloneTerminalWorkspaceSnapshot,
  cloneTerminalWorkspaceState,
  terminalCapabilities,
  terminalLoadInputValidationError,
  terminalMutationValidationError,
  terminalWorkspaceSnapshotValidationError,
  terminalWorkspaceStateValidationError,
} from '../domain/terminalJobs';
import { AppError } from '../shared/types';
import {
  createTerminalJobsFixture,
  terminalCommandRecipes,
  type TerminalCommandRecipeLine,
} from './fixtures/terminalJobsFixtures';

type TerminalJobsFixtureFactory = (workspacePath: string) => TerminalJobsWorkspaceState;

export class MockTerminalJobsStore {
  private readonly workspaceStates = new Map<string, TerminalJobsWorkspaceState>();
  private generation = 0;

  constructor(
    private readonly fixtureFactory: TerminalJobsFixtureFactory = createTerminalJobsFixture,
  ) {}

  getGeneration(): number {
    return this.generation;
  }

  assertGeneration(expected: number): void {
    if (expected !== this.generation) {
      throw new AppError('VALIDATION_ERROR', 'Terminal and Background Job state changed during the operation');
    }
  }

  readTerminal(workspacePath: string): TerminalWorkspaceSnapshot {
    const inputError = terminalLoadInputValidationError({ workspacePath });
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    return this.projectTerminal(workspacePath, this.stateFor(workspacePath));
  }

  readJobs(workspacePath: string): BackgroundJobWorkspaceSnapshot {
    const inputError = backgroundJobLoadInputValidationError({ workspacePath });
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    return this.projectJobs(workspacePath, this.stateFor(workspacePath));
  }

  createSession(
    input: CreateTerminalSessionInput,
    sessionId: string,
    timestamp: string,
  ): TerminalWorkspaceSnapshot {
    return this.mutateTerminal(input, (current) => {
      if (current.sessions.length >= TERMINAL_SESSION_MAX_COUNT) {
        throw new AppError('VALIDATION_ERROR', 'Terminal session capacity has been reached');
      }
      const nextNumber = nextTerminalSessionNumber(current.sessions);
      current.sessions.push({
        id: sessionId,
        label: `Terminal ${nextNumber}`,
        status: 'running',
        columns: 100,
        rows: 28,
        createdAt: timestamp,
        updatedAt: timestamp,
        exitedAt: null,
        exitCode: null,
        lines: [{
          sequence: 1,
          kind: 'system',
          text: 'Mock terminal session created; no host process was started.',
          timestamp,
        }],
      });
    });
  }

  submitInput(input: SubmitTerminalInputInput, timestamp: string): TerminalWorkspaceSnapshot {
    return this.mutateTerminal(input, (current) => {
      const session = requireRunningSession(current.sessions, input.sessionId);
      appendTerminalLine(session, 'input', input.input, timestamp);
      const recipe = terminalCommandRecipes.find((candidate) => candidate.command === input.input);
      if (recipe) {
        recipe.output.forEach((line) => appendRecipeLine(session, line, timestamp));
        if (recipe.terminalStatus) {
          session.status = recipe.terminalStatus;
          session.exitedAt = timestamp;
          session.exitCode = recipe.exitCode ?? (recipe.terminalStatus === 'exited' ? 0 : 1);
        }
      } else {
        appendTerminalLine(
          session,
          'stderr',
          'No deterministic Mock recipe matched this input; no host command was executed.',
          timestamp,
        );
      }
      session.updatedAt = timestamp;
    });
  }

  resizeSession(input: ResizeTerminalSessionInput, timestamp: string): TerminalWorkspaceSnapshot {
    return this.mutateTerminal(input, (current) => {
      const session = requireRunningSession(current.sessions, input.sessionId);
      session.columns = input.columns;
      session.rows = input.rows;
      session.updatedAt = timestamp;
    });
  }

  stopSession(input: StopTerminalSessionInput, timestamp: string): TerminalWorkspaceSnapshot {
    return this.mutateTerminal(input, (current) => {
      const session = requireRunningSession(current.sessions, input.sessionId);
      appendTerminalLine(
        session,
        'system',
        'Mock terminal session stopped with deterministic exit code 130.',
        timestamp,
      );
      session.status = 'exited';
      session.updatedAt = timestamp;
      session.exitedAt = timestamp;
      session.exitCode = 130;
    });
  }

  closeSession(input: CloseTerminalSessionInput): TerminalWorkspaceSnapshot {
    return this.mutateTerminal(input, (current) => {
      requireSession(current.sessions, input.sessionId);
      current.sessions = current.sessions.filter((session) => session.id !== input.sessionId);
    });
  }

  startJob(
    input: StartBackgroundJobInput,
    jobId: string,
    timestamp: string,
  ): BackgroundJobWorkspaceSnapshot {
    return this.mutateJobs(input, (current) => {
      if (current.jobs.length >= BACKGROUND_JOB_MAX_COUNT) {
        throw new AppError('VALIDATION_ERROR', 'Background Job capacity has been reached');
      }
      current.jobs.unshift({
        id: jobId,
        command: input.command,
        status: 'running',
        createdAt: timestamp,
        updatedAt: timestamp,
        finishedAt: null,
        exitCode: null,
        logs: [{
          sequence: 1,
          kind: 'system',
          text: 'Simulated Background Job started in session memory; no host process was started.',
          timestamp,
        }],
      });
    });
  }

  stopJob(input: StopBackgroundJobInput, timestamp: string): BackgroundJobWorkspaceSnapshot {
    return this.mutateJobs(input, (current) => {
      const job = requireRunningJob(current.jobs, input.jobId);
      appendJobLog(
        job,
        'system',
        'Simulated Background Job stopped with deterministic exit code 130.',
        timestamp,
      );
      job.status = 'stopped';
      job.updatedAt = timestamp;
      job.finishedAt = timestamp;
      job.exitCode = 130;
    });
  }

  reset(): void {
    this.generation += 1;
    this.workspaceStates.clear();
  }

  private mutateTerminal(
    input: TerminalMutationInput,
    apply: (state: TerminalJobsWorkspaceState['terminal']) => void,
  ): TerminalWorkspaceSnapshot {
    const inputError = terminalMutationValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const workspace = this.stateFor(input.workspacePath);
    if (workspace.terminal.revision !== input.expectedRevision) {
      throw new AppError('VALIDATION_ERROR', 'Terminal revision is stale');
    }
    const next = cloneTerminalWorkspaceState(workspace.terminal);
    apply(next);
    const changed = !terminalStatesEqual(next, workspace.terminal);
    if (changed) next.revision = workspace.terminal.revision + 1;
    const stateError = terminalWorkspaceStateValidationError(next);
    if (stateError) throw new AppError('VALIDATION_ERROR', stateError);
    const snapshot = this.projectTerminal(input.workspacePath, {
      terminal: next,
      jobs: workspace.jobs,
    });
    if (changed) {
      this.workspaceStates.set(input.workspacePath, {
        terminal: cloneTerminalWorkspaceState(next),
        jobs: workspace.jobs,
      });
    }
    return cloneTerminalWorkspaceSnapshot(snapshot);
  }

  private mutateJobs(
    input: BackgroundJobMutationInput,
    apply: (state: TerminalJobsWorkspaceState['jobs']) => void,
  ): BackgroundJobWorkspaceSnapshot {
    const inputError = backgroundJobMutationValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const workspace = this.stateFor(input.workspacePath);
    if (workspace.jobs.revision !== input.expectedRevision) {
      throw new AppError('VALIDATION_ERROR', 'Background Job revision is stale');
    }
    const next = cloneBackgroundJobWorkspaceState(workspace.jobs);
    apply(next);
    const changed = !jobStatesEqual(next, workspace.jobs);
    if (changed) next.revision = workspace.jobs.revision + 1;
    const stateError = backgroundJobWorkspaceStateValidationError(next);
    if (stateError) throw new AppError('VALIDATION_ERROR', stateError);
    const snapshot = this.projectJobs(input.workspacePath, {
      terminal: workspace.terminal,
      jobs: next,
    });
    if (changed) {
      this.workspaceStates.set(input.workspacePath, {
        terminal: workspace.terminal,
        jobs: cloneBackgroundJobWorkspaceState(next),
      });
    }
    return cloneBackgroundJobWorkspaceSnapshot(snapshot);
  }

  private stateFor(workspacePath: string): TerminalJobsWorkspaceState {
    const existing = this.workspaceStates.get(workspacePath);
    if (existing) return existing;
    const fixture = this.fixtureFactory(workspacePath);
    const terminalError = terminalWorkspaceStateValidationError(fixture.terminal);
    if (terminalError) throw new Error(terminalError);
    const jobsError = backgroundJobWorkspaceStateValidationError(fixture.jobs);
    if (jobsError) throw new Error(jobsError);
    this.workspaceStates.set(workspacePath, cloneTerminalJobsWorkspaceState(fixture));
    return this.workspaceStates.get(workspacePath)!;
  }

  private projectTerminal(
    workspacePath: string,
    state: TerminalJobsWorkspaceState,
  ): TerminalWorkspaceSnapshot {
    const snapshot: TerminalWorkspaceSnapshot = {
      workspacePath,
      revision: state.terminal.revision,
      capabilities: { ...terminalCapabilities },
      sessions: state.terminal.sessions.map((session) => ({
        ...session,
        lines: session.lines.map((line) => ({ ...line })),
      })),
    };
    const error = terminalWorkspaceSnapshotValidationError(snapshot);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    return cloneTerminalWorkspaceSnapshot(snapshot);
  }

  private projectJobs(
    workspacePath: string,
    state: TerminalJobsWorkspaceState,
  ): BackgroundJobWorkspaceSnapshot {
    const snapshot: BackgroundJobWorkspaceSnapshot = {
      workspacePath,
      revision: state.jobs.revision,
      capabilities: { ...backgroundJobCapabilities },
      jobs: state.jobs.jobs.map((job) => ({
        ...job,
        logs: job.logs.map((line) => ({ ...line })),
      })),
    };
    const error = backgroundJobWorkspaceSnapshotValidationError(snapshot);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    return cloneBackgroundJobWorkspaceSnapshot(snapshot);
  }
}

function appendRecipeLine(
  session: TerminalSession,
  line: TerminalCommandRecipeLine,
  timestamp: string,
): void {
  appendTerminalLine(session, line.kind, line.text, timestamp);
}

function nextTerminalSessionNumber(sessions: TerminalSession[]): number {
  const highest = sessions.reduce((currentHighest, session) => {
    const match = /^Terminal ([1-9]\d*)$/.exec(session.label);
    return match ? Math.max(currentHighest, Number(match[1])) : currentHighest;
  }, 0);
  return highest + 1;
}

function appendTerminalLine(
  session: TerminalSession,
  kind: ProcessOutputKind,
  text: string,
  timestamp: string,
): void {
  if (session.lines.length >= TERMINAL_OUTPUT_MAX_LINES) {
    throw new AppError('VALIDATION_ERROR', 'Terminal output capacity has been reached');
  }
  session.lines.push({ sequence: session.lines.length + 1, kind, text, timestamp });
}

function appendJobLog(
  job: BackgroundJob,
  kind: ProcessOutputKind,
  text: string,
  timestamp: string,
): void {
  job.logs.push({ sequence: job.logs.length + 1, kind, text, timestamp });
}

function requireSession(sessions: TerminalSession[], sessionId: string): TerminalSession {
  const session = sessions.find((candidate) => candidate.id === sessionId);
  if (!session) throw new AppError('NOT_FOUND', 'Terminal session was not found');
  return session;
}

function requireRunningSession(sessions: TerminalSession[], sessionId: string): TerminalSession {
  const session = requireSession(sessions, sessionId);
  if (session.status !== 'running') {
    throw new AppError('VALIDATION_ERROR', 'Terminal session is not running');
  }
  return session;
}

function requireRunningJob(jobs: BackgroundJob[], jobId: string): BackgroundJob {
  const job = jobs.find((candidate) => candidate.id === jobId);
  if (!job) throw new AppError('NOT_FOUND', 'Background Job was not found');
  if (job.status !== 'running') throw new AppError('VALIDATION_ERROR', 'Background Job is not running');
  return job;
}

function terminalStatesEqual(
  left: TerminalJobsWorkspaceState['terminal'],
  right: TerminalJobsWorkspaceState['terminal'],
): boolean {
  return JSON.stringify(left.sessions) === JSON.stringify(right.sessions);
}

function jobStatesEqual(
  left: TerminalJobsWorkspaceState['jobs'],
  right: TerminalJobsWorkspaceState['jobs'],
): boolean {
  return JSON.stringify(left.jobs) === JSON.stringify(right.jobs);
}
