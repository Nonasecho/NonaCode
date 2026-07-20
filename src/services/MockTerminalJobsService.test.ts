import { describe, expect, it, vi } from 'vitest';
import { MockTerminalJobsStore } from '../mocks/MockTerminalJobsStore';
import { ScenarioRuntime, type ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { MockTerminalJobsService } from './MockTerminalJobsService';

function createService(runtime: ScenarioRuntimeLike = new ScenarioRuntime()) {
  const store = new MockTerminalJobsStore();
  const service = new MockTerminalJobsService(runtime, store);
  return { store, service };
}

describe('MockTerminalJobsService', () => {
  it('uses deterministic IDs/time and content-free operation events', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const { service } = createService(runtime);
    let terminal = await service.createSession({
      action: 'create-session',
      workspacePath: '/workspace',
      expectedRevision: 1,
    });
    terminal = await service.submitInput({
      action: 'submit-input',
      workspacePath: '/workspace',
      expectedRevision: terminal.revision,
      sessionId: terminal.sessions[0].id,
      input: 'Sensitive terminal input',
    });
    const jobs = await service.startJob({
      action: 'start-job',
      workspacePath: '/workspace',
      expectedRevision: 1,
      command: 'Sensitive background command',
    });
    expect(terminal.sessions[0]).toMatchObject({
      id: 'terminal-session-1',
      createdAt: '2026-07-18T00:00:00.000Z',
    });
    expect(jobs.jobs[0]).toMatchObject({
      id: 'background-job-2',
      createdAt: '2026-07-18T00:00:00.000Z',
    });
    expect(runtime.getEvents()).toEqual([
      'terminal.create-session',
      'terminal.submit-input',
      'background-jobs.start-job',
    ]);
    const events = JSON.stringify(runtime.getEvents());
    expect(events).not.toContain('/workspace');
    expect(events).not.toContain('Sensitive');
  });

  it('clones authored inputs before delay and returns detached snapshots', async () => {
    const runtime = new DeferredRuntime();
    runtime.useImmediateDelay();
    const { service } = createService(runtime);
    const input = {
      action: 'start-job',
      workspacePath: '/workspace',
      expectedRevision: 1,
      command: 'original command',
    } as const;
    runtime.deferNextDelay();
    const pending = service.startJob(input);
    (input as { command: string }).command = 'changed after call';
    runtime.resolveDelay();
    const snapshot = await pending;
    expect(snapshot.jobs[0].command).toBe('original command');
    snapshot.jobs[0].command = 'changed outside service';
    runtime.useImmediateDelay();
    expect((await service.loadJobs({ workspacePath: '/workspace' })).jobs[0].command).toBe('original command');
  });

  it('keeps canonical state unchanged on injected errors without echoing authored content', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const { service, store } = createService(runtime);
    runtime.injectError('background-jobs.start-job', new Error('simulated start failure'));
    await expect(service.startJob({
      action: 'start-job',
      workspacePath: '/workspace',
      expectedRevision: 1,
      command: 'private command text',
    })).rejects.toThrow('simulated start failure');
    expect(store.readJobs('/workspace')).toMatchObject({ revision: 1, jobs: [] });
    expect(JSON.stringify(runtime.getEvents())).not.toContain('private command text');
  });

  it('rejects delayed Terminal and Job work after reset', async () => {
    const terminalRuntime = new DeferredRuntime();
    const terminalFixture = createService(terminalRuntime);
    const terminalRead = terminalFixture.service.loadSessions({ workspacePath: '/workspace' });
    terminalFixture.service.reset();
    terminalRuntime.resolveDelay();
    await expect(terminalRead).rejects.toThrow('changed during the operation');

    const jobRuntime = new DeferredRuntime();
    const jobFixture = createService(jobRuntime);
    const jobMutation = jobFixture.service.startJob({
      action: 'start-job',
      workspacePath: '/workspace',
      expectedRevision: 1,
      command: 'status',
    });
    jobFixture.service.reset();
    jobRuntime.resolveDelay();
    await expect(jobMutation).rejects.toThrow('changed during the operation');
    jobRuntime.useImmediateDelay();
    expect((await jobFixture.service.loadJobs({ workspacePath: '/workspace' })).jobs).toEqual([]);
  });
});

class DeferredRuntime implements ScenarioRuntimeLike {
  private resolver: (() => void) | null = null;
  private immediate = false;
  private events: string[] = [];
  private id = 0;

  now(): number { return new Date('2026-07-18T00:00:00.000Z').getTime(); }
  isoNow(): string { return '2026-07-18T00:00:00.000Z'; }
  nextId(prefix: string): string { this.id += 1; return `${prefix}-${this.id}`; }
  delay(): Promise<void> {
    if (this.immediate) return Promise.resolve();
    return new Promise((resolve) => { this.resolver = resolve; });
  }
  reset(): void {}
  step(): void {}
  injectError(): void {}
  clearError(): void {}
  maybeThrow(): void {}
  logEvent(event: string): void { this.events.push(event); }
  getEvents(): readonly string[] { return [...this.events]; }
  resolveDelay(): void { this.resolver?.(); this.resolver = null; }
  useImmediateDelay(): void { this.immediate = true; }
  deferNextDelay(): void { this.immediate = false; }
}
