import { describe, expect, it } from 'vitest';
import { MockTerminalJobsStore } from './MockTerminalJobsStore';

const timestamp = '2026-07-18T00:00:00.000Z';

describe('MockTerminalJobsStore', () => {
  it('returns detached rich/default-empty workspace-isolated snapshots', () => {
    const store = new MockTerminalJobsStore();
    const terminal = store.readTerminal('/mock/workspace');
    const jobs = store.readJobs('/mock/workspace');
    expect(terminal.sessions).toHaveLength(2);
    expect(jobs.jobs.map((job) => job.status)).toEqual(['running', 'succeeded', 'failed']);
    terminal.sessions[0].lines[0].text = 'changed';
    jobs.jobs[0].logs[0].text = 'changed';
    expect(store.readTerminal('/mock/workspace').sessions[0].lines[0].text).not.toBe('changed');
    expect(store.readJobs('/mock/workspace').jobs[0].logs[0].text).not.toBe('changed');
    expect(store.readTerminal('/workspace/empty').sessions).toEqual([]);
    expect(store.readJobs('/workspace/empty').jobs).toEqual([]);
    expect(() => store.readTerminal(' /workspace ')).toThrow('trimmed');
  });

  it('applies every Terminal mutation with deterministic output, exit, and close fallback data', () => {
    const store = new MockTerminalJobsStore();
    let snapshot = store.readTerminal('/workspace');
    snapshot = store.createSession({
      action: 'create-session',
      workspacePath: '/workspace',
      expectedRevision: snapshot.revision,
    }, 'terminal-1', timestamp);
    expect(snapshot.sessions[0]).toMatchObject({ id: 'terminal-1', status: 'running' });
    expect(snapshot.sessions[0].lines[0].kind).toBe('system');

    snapshot = store.submitInput({
      action: 'submit-input',
      workspacePath: '/workspace',
      expectedRevision: snapshot.revision,
      sessionId: 'terminal-1',
      input: 'unknown-command',
    }, timestamp);
    expect(snapshot.sessions[0].lines.at(-1)).toMatchObject({ kind: 'stderr' });

    snapshot = store.resizeSession({
      action: 'resize-session',
      workspacePath: '/workspace',
      expectedRevision: snapshot.revision,
      sessionId: 'terminal-1',
      columns: 140,
      rows: 40,
    }, timestamp);
    expect(snapshot.sessions[0]).toMatchObject({ columns: 140, rows: 40 });

    snapshot = store.stopSession({
      action: 'stop-session',
      workspacePath: '/workspace',
      expectedRevision: snapshot.revision,
      sessionId: 'terminal-1',
    }, timestamp);
    expect(snapshot.sessions[0]).toMatchObject({ status: 'exited', exitCode: 130, exitedAt: timestamp });
    expect(snapshot.sessions[0].lines.at(-1)?.text).toContain('130');

    snapshot = store.closeSession({
      action: 'close-session',
      workspacePath: '/workspace',
      expectedRevision: snapshot.revision,
      sessionId: 'terminal-1',
    });
    expect(snapshot.sessions).toEqual([]);
    expect(snapshot.revision).toBe(6);
  });

  it('uses fixture-owned recipes and rejects input or resize after exit atomically', () => {
    const store = new MockTerminalJobsStore();
    let snapshot = store.createSession({
      action: 'create-session',
      workspacePath: '/workspace',
      expectedRevision: 1,
    }, 'terminal-1', timestamp);
    snapshot = store.submitInput({
      action: 'submit-input',
      workspacePath: '/workspace',
      expectedRevision: snapshot.revision,
      sessionId: 'terminal-1',
      input: 'mock-fail',
    }, timestamp);
    expect(snapshot.sessions[0]).toMatchObject({ status: 'failed', exitCode: 1 });
    const before = store.readTerminal('/workspace');
    expect(() => store.submitInput({
      action: 'submit-input',
      workspacePath: '/workspace',
      expectedRevision: before.revision,
      sessionId: 'terminal-1',
      input: 'help',
    }, timestamp)).toThrow('not running');
    expect(() => store.resizeSession({
      action: 'resize-session',
      workspacePath: '/workspace',
      expectedRevision: before.revision,
      sessionId: 'terminal-1',
      columns: 100,
      rows: 28,
    }, timestamp)).toThrow('not running');
    expect(store.readTerminal('/workspace')).toEqual(before);
  });

  it('keeps generated session labels unique after closing a non-final session', () => {
    const store = new MockTerminalJobsStore();
    let snapshot = store.readTerminal('/mock/workspace');
    snapshot = store.createSession({
      action: 'create-session',
      workspacePath: '/mock/workspace',
      expectedRevision: snapshot.revision,
    }, 'terminal-3', timestamp);
    snapshot = store.closeSession({
      action: 'close-session',
      workspacePath: '/mock/workspace',
      expectedRevision: snapshot.revision,
      sessionId: 'terminal-fixture-build',
    });
    snapshot = store.createSession({
      action: 'create-session',
      workspacePath: '/mock/workspace',
      expectedRevision: snapshot.revision,
    }, 'terminal-4', timestamp);

    expect(snapshot.sessions.map((session) => session.label)).toEqual([
      'Terminal 1',
      'Terminal 3',
      'Terminal 4',
    ]);
  });

  it('starts and stops simulated jobs while keeping Terminal and Job revisions independent', () => {
    const store = new MockTerminalJobsStore();
    const terminalBefore = store.readTerminal('/workspace');
    let jobs = store.startJob({
      action: 'start-job',
      workspacePath: '/workspace',
      expectedRevision: 1,
      command: 'pnpm test --run',
    }, 'background-job-1', timestamp);
    expect(jobs.jobs[0]).toMatchObject({ id: 'background-job-1', status: 'running' });
    expect(store.readTerminal('/workspace')).toEqual(terminalBefore);

    const jobsBeforeTerminalMutation = store.readJobs('/workspace');
    store.createSession({
      action: 'create-session',
      workspacePath: '/workspace',
      expectedRevision: terminalBefore.revision,
    }, 'terminal-1', timestamp);
    expect(store.readJobs('/workspace')).toEqual(jobsBeforeTerminalMutation);

    jobs = store.stopJob({
      action: 'stop-job',
      workspacePath: '/workspace',
      expectedRevision: jobs.revision,
      jobId: 'background-job-1',
    }, timestamp);
    expect(jobs.jobs[0]).toMatchObject({ status: 'stopped', exitCode: 130, finishedAt: timestamp });
    expect(jobs.jobs[0].logs.at(-1)?.text).toContain('130');
  });

  it('rejects stale revisions, unknown targets, and invalid status transitions atomically', () => {
    const store = new MockTerminalJobsStore();
    const terminalBefore = store.readTerminal('/mock/workspace');
    const jobsBefore = store.readJobs('/mock/workspace');
    expect(() => store.closeSession({
      action: 'close-session',
      workspacePath: '/mock/workspace',
      expectedRevision: 99,
      sessionId: 'terminal-fixture-main',
    })).toThrow('stale');
    expect(() => store.stopSession({
      action: 'stop-session',
      workspacePath: '/mock/workspace',
      expectedRevision: terminalBefore.revision,
      sessionId: 'terminal-missing',
    }, timestamp)).toThrow('not found');
    expect(() => store.stopJob({
      action: 'stop-job',
      workspacePath: '/mock/workspace',
      expectedRevision: jobsBefore.revision,
      jobId: 'job-fixture-success',
    }, timestamp)).toThrow('not running');
    expect(store.readTerminal('/mock/workspace')).toEqual(terminalBefore);
    expect(store.readJobs('/mock/workspace')).toEqual(jobsBefore);
  });

  it('invalidates in-flight generations and restores fixtures on reset', () => {
    const store = new MockTerminalJobsStore();
    const generation = store.getGeneration();
    store.readTerminal('/workspace');
    store.startJob({
      action: 'start-job',
      workspacePath: '/workspace',
      expectedRevision: 1,
      command: 'status',
    }, 'job-1', timestamp);
    store.reset();
    expect(() => store.assertGeneration(generation)).toThrow('changed during the operation');
    expect(store.readTerminal('/workspace').sessions).toEqual([]);
    expect(store.readJobs('/workspace').jobs).toEqual([]);
  });
});
