import type {
  ProcessOutputKind,
  TerminalJobsWorkspaceState,
  TerminalSessionStatus,
} from '../../domain/terminalJobs';
import {
  cloneTerminalJobsWorkspaceState,
  backgroundJobWorkspaceStateValidationError,
  terminalWorkspaceStateValidationError,
} from '../../domain/terminalJobs';

export interface TerminalCommandRecipeLine {
  kind: Extract<ProcessOutputKind, 'system' | 'stdout' | 'stderr'>;
  text: string;
}

export interface TerminalCommandRecipe {
  command: string;
  output: TerminalCommandRecipeLine[];
  terminalStatus?: Exclude<TerminalSessionStatus, 'running'>;
  exitCode?: number;
}

export const terminalCommandRecipes: readonly TerminalCommandRecipe[] = [
  {
    command: 'help',
    output: [
      { kind: 'stdout', text: 'Available Mock recipes: help, pwd, status, exit, mock-fail.' },
      { kind: 'system', text: 'Recipes update session memory only; no host command is executed.' },
    ],
  },
  {
    command: 'pwd',
    output: [{ kind: 'stdout', text: '/mock/workspace' }],
  },
  {
    command: 'status',
    output: [
      { kind: 'stdout', text: 'terminal=simulated' },
      { kind: 'stdout', text: 'persistence=session-only' },
      { kind: 'stdout', text: 'host-execution=disabled' },
    ],
  },
  {
    command: 'exit',
    output: [{ kind: 'system', text: 'Mock terminal session exited normally.' }],
    terminalStatus: 'exited',
    exitCode: 0,
  },
  {
    command: 'mock-fail',
    output: [{ kind: 'stderr', text: 'The deterministic Mock recipe returned a failure.' }],
    terminalStatus: 'failed',
    exitCode: 1,
  },
] as const;

const richFixture: TerminalJobsWorkspaceState = {
  terminal: {
    revision: 1,
    sessions: [
      {
        id: 'terminal-fixture-main',
        label: 'Terminal 1',
        status: 'running',
        columns: 100,
        rows: 28,
        createdAt: '2026-07-17T23:55:00.000Z',
        updatedAt: '2026-07-17T23:58:00.000Z',
        exitedAt: null,
        exitCode: null,
        lines: [
          {
            sequence: 1,
            kind: 'system',
            text: 'Mock terminal session restored from session memory.',
            timestamp: '2026-07-17T23:55:00.000Z',
          },
          {
            sequence: 2,
            kind: 'stdout',
            text: 'No shell or host process is attached.',
            timestamp: '2026-07-17T23:58:00.000Z',
          },
        ],
      },
      {
        id: 'terminal-fixture-build',
        label: 'Terminal 2',
        status: 'exited',
        columns: 120,
        rows: 32,
        createdAt: '2026-07-17T23:40:00.000Z',
        updatedAt: '2026-07-17T23:45:00.000Z',
        exitedAt: '2026-07-17T23:45:00.000Z',
        exitCode: 0,
        lines: [
          {
            sequence: 1,
            kind: 'system',
            text: 'Mock terminal session created; no host process was started.',
            timestamp: '2026-07-17T23:40:00.000Z',
          },
          {
            sequence: 2,
            kind: 'input',
            text: 'status',
            timestamp: '2026-07-17T23:44:00.000Z',
          },
          {
            sequence: 3,
            kind: 'stdout',
            text: 'terminal=simulated',
            timestamp: '2026-07-17T23:44:00.000Z',
          },
          {
            sequence: 4,
            kind: 'system',
            text: 'Mock terminal session exited normally.',
            timestamp: '2026-07-17T23:45:00.000Z',
          },
        ],
      },
    ],
  },
  jobs: {
    revision: 1,
    jobs: [
      {
        id: 'job-fixture-running',
        command: 'pnpm test --run',
        status: 'running',
        createdAt: '2026-07-17T23:50:00.000Z',
        updatedAt: '2026-07-17T23:50:00.000Z',
        finishedAt: null,
        exitCode: null,
        logs: [
          {
            sequence: 1,
            kind: 'system',
            text: 'Simulated Background Job started in session memory.',
            timestamp: '2026-07-17T23:50:00.000Z',
          },
          {
            sequence: 2,
            kind: 'stdout',
            text: 'Waiting in the deterministic running state.',
            timestamp: '2026-07-17T23:50:00.000Z',
          },
        ],
      },
      {
        id: 'job-fixture-success',
        command: 'pnpm check:hardcoding',
        status: 'succeeded',
        createdAt: '2026-07-17T23:30:00.000Z',
        updatedAt: '2026-07-17T23:31:00.000Z',
        finishedAt: '2026-07-17T23:31:00.000Z',
        exitCode: 0,
        logs: [
          {
            sequence: 1,
            kind: 'system',
            text: 'Simulated Background Job completed successfully.',
            timestamp: '2026-07-17T23:31:00.000Z',
          },
        ],
      },
      {
        id: 'job-fixture-failed',
        command: 'pnpm mock:failure',
        status: 'failed',
        createdAt: '2026-07-17T23:20:00.000Z',
        updatedAt: '2026-07-17T23:21:00.000Z',
        finishedAt: '2026-07-17T23:21:00.000Z',
        exitCode: 1,
        logs: [
          {
            sequence: 1,
            kind: 'stderr',
            text: 'The fixture-owned simulated job failed.',
            timestamp: '2026-07-17T23:21:00.000Z',
          },
        ],
      },
    ],
  },
};

export function createTerminalJobsFixture(workspacePath: string): TerminalJobsWorkspaceState {
  const fixture = workspacePath === '/mock/workspace'
    ? richFixture
    : { terminal: { revision: 1, sessions: [] }, jobs: { revision: 1, jobs: [] } };
  const terminalError = terminalWorkspaceStateValidationError(fixture.terminal);
  if (terminalError) throw new Error(terminalError);
  const jobsError = backgroundJobWorkspaceStateValidationError(fixture.jobs);
  if (jobsError) throw new Error(jobsError);
  return cloneTerminalJobsWorkspaceState(fixture);
}
