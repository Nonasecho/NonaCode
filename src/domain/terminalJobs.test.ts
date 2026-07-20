import { describe, expect, it } from 'vitest';
import { createTerminalJobsFixture } from '../mocks/fixtures/terminalJobsFixtures';
import {
  backgroundJobMutationValidationError,
  backgroundJobStatusLabel,
  backgroundJobWorkspaceSnapshotValidationError,
  cloneBackgroundJobWorkspaceSnapshot,
  cloneTerminalWorkspaceSnapshot,
  processOutputKindLabel,
  runningBackgroundJobCount,
  terminalCapabilities,
  terminalMutationValidationError,
  terminalSessionStatusLabel,
  terminalWorkspaceSnapshotValidationError,
  type BackgroundJobWorkspaceSnapshot,
  type TerminalWorkspaceSnapshot,
} from './terminalJobs';

function snapshots() {
  const fixture = createTerminalJobsFixture('/mock/workspace');
  const terminal: TerminalWorkspaceSnapshot = {
    workspacePath: '/mock/workspace',
    revision: fixture.terminal.revision,
    capabilities: { ...terminalCapabilities },
    sessions: fixture.terminal.sessions,
  };
  const jobs: BackgroundJobWorkspaceSnapshot = {
    workspacePath: '/mock/workspace',
    revision: fixture.jobs.revision,
    capabilities: {
      adapter: 'mock-scenario',
      execution: 'simulated',
      persistence: 'session-only',
      hostExecution: 'disabled',
      scope: 'workspace',
    },
    jobs: fixture.jobs.jobs,
  };
  return { terminal, jobs };
}

describe('terminalJobs domain', () => {
  it('validates complete snapshots, status invariants, and contiguous output', () => {
    const { terminal, jobs } = snapshots();
    expect(terminalWorkspaceSnapshotValidationError(terminal)).toBeNull();
    expect(backgroundJobWorkspaceSnapshotValidationError(jobs)).toBeNull();
    expect(terminalWorkspaceSnapshotValidationError({
      ...terminal,
      sessions: [{ ...terminal.sessions[0], status: 'running', exitCode: 0 }],
    })).toContain('exit metadata');
    expect(terminalWorkspaceSnapshotValidationError({
      ...terminal,
      sessions: [{
        ...terminal.sessions[0],
        lines: [{ ...terminal.sessions[0].lines[0], sequence: 2 }],
      }],
    })).toContain('contiguous');
    expect(backgroundJobWorkspaceSnapshotValidationError({
      ...jobs,
      jobs: [{ ...jobs.jobs[0], status: 'succeeded', finishedAt: null, exitCode: null }],
    })).toContain('exit metadata');
    expect(backgroundJobWorkspaceSnapshotValidationError({
      ...jobs,
      capabilities: { ...jobs.capabilities, execution: 'native' },
    })).toContain('capabilities');
  });

  it('validates every mutation boundary and dimension/command bounds', () => {
    expect(terminalMutationValidationError({
      action: 'create-session',
      workspacePath: '/workspace',
      expectedRevision: 1,
    })).toBeNull();
    expect(terminalMutationValidationError({
      action: 'submit-input',
      workspacePath: '/workspace',
      expectedRevision: 1,
      sessionId: 'terminal-1',
      input: ' status ',
    })).toContain('input');
    expect(terminalMutationValidationError({
      action: 'resize-session',
      workspacePath: '/workspace',
      expectedRevision: 1,
      sessionId: 'terminal-1',
      columns: 20,
      rows: 28,
    })).toContain('columns');
    expect(backgroundJobMutationValidationError({
      action: 'start-job',
      workspacePath: '/workspace',
      expectedRevision: 1,
      command: '',
    })).toContain('command');
    expect(backgroundJobMutationValidationError({
      action: 'stop-job',
      workspacePath: '/workspace',
      expectedRevision: 0,
      jobId: 'job-1',
    })).toContain('revision');
  });

  it('returns detached projections and typed presentation labels', () => {
    const { terminal, jobs } = snapshots();
    const terminalClone = cloneTerminalWorkspaceSnapshot(terminal);
    const jobsClone = cloneBackgroundJobWorkspaceSnapshot(jobs);
    terminalClone.sessions[0].lines[0].text = 'changed';
    jobsClone.jobs[0].logs[0].text = 'changed';
    expect(terminal.sessions[0].lines[0].text).not.toBe('changed');
    expect(jobs.jobs[0].logs[0].text).not.toBe('changed');
    expect(runningBackgroundJobCount(jobs)).toBe(1);
    expect(processOutputKindLabel('stderr')).toBe('诊断');
    expect(terminalSessionStatusLabel('exited')).toBe('已退出');
    expect(backgroundJobStatusLabel('stopped')).toBe('已停止');
  });
});
