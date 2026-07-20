import { describe, expect, it, vi } from 'vitest';
import type { BackgroundJobService } from '../../contracts/BackgroundJobService';
import type { TerminalService } from '../../contracts/TerminalService';
import type {
  BackgroundJobWorkspaceSnapshot,
  TerminalWorkspaceSnapshot,
} from '../../domain/terminalJobs';
import { backgroundJobCapabilities, terminalCapabilities } from '../../domain/terminalJobs';
import { MockTerminalJobsStore } from '../../mocks/MockTerminalJobsStore';
import { TerminalJobsController } from './TerminalJobsController';

function snapshots() {
  const terminalStore = new MockTerminalJobsStore();
  const terminal = terminalStore.readTerminal('/workspace');
  const createdTerminal = terminalStore.createSession({
    action: 'create-session',
    workspacePath: '/workspace',
    expectedRevision: terminal.revision,
  }, 'terminal-1', '2026-07-18T00:00:00.000Z');
  const jobsStore = new MockTerminalJobsStore();
  const jobs = jobsStore.readJobs('/workspace');
  const startedJobs = jobsStore.startJob({
    action: 'start-job',
    workspacePath: '/workspace',
    expectedRevision: jobs.revision,
    command: 'status',
  }, 'job-1', '2026-07-18T00:00:00.000Z');
  return { terminal, createdTerminal, jobs, startedJobs };
}

function services(overrides: {
  terminal?: Partial<TerminalService>;
  jobs?: Partial<BackgroundJobService>;
} = {}) {
  const data = snapshots();
  const terminal: TerminalService = {
    getCapabilities: () => ({ ...terminalCapabilities }),
    loadSessions: vi.fn().mockResolvedValue(data.terminal),
    createSession: vi.fn().mockResolvedValue(data.createdTerminal),
    submitInput: vi.fn(),
    resizeSession: vi.fn(),
    stopSession: vi.fn(),
    closeSession: vi.fn(),
    ...overrides.terminal,
  };
  const jobs: BackgroundJobService = {
    getCapabilities: () => ({ ...backgroundJobCapabilities }),
    loadJobs: vi.fn().mockResolvedValue(data.jobs),
    startJob: vi.fn().mockResolvedValue(data.startedJobs),
    stopJob: vi.fn(),
    ...overrides.jobs,
  };
  return { terminal, jobs, data };
}

describe('TerminalJobsController', () => {
  it('owns the active workspace, validates current snapshots, and returns detached values', async () => {
    const fixture = services();
    const controller = new TerminalJobsController(fixture.terminal, fixture.jobs);
    await expect(controller.refreshTerminal()).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    controller.setActiveWorkspace(' /workspace ');
    const terminal = await controller.refreshTerminal();
    const jobs = await controller.refreshJobs();
    if (!terminal || !jobs) throw new Error('Expected current snapshots');
    terminal.sessions.push({} as never);
    jobs.jobs.push({} as never);
    expect(fixture.data.terminal.sessions).toEqual([]);
    expect(fixture.data.jobs.jobs).toEqual([]);
    expect(fixture.terminal.loadSessions).toHaveBeenCalledWith({ workspacePath: '/workspace' });
    expect(fixture.jobs.loadJobs).toHaveBeenCalledWith({ workspacePath: '/workspace' });
  });

  it('rejects malformed or mismatched current adapter output', async () => {
    const data = snapshots();
    const fixture = services({
      terminal: {
        loadSessions: vi.fn().mockResolvedValue({ ...data.terminal, revision: 0 }),
      },
      jobs: {
        loadJobs: vi.fn().mockResolvedValue({ ...data.jobs, workspacePath: '/other' }),
      },
    });
    const controller = new TerminalJobsController(fixture.terminal, fixture.jobs);
    controller.setActiveWorkspace('/workspace');
    await expect(controller.refreshTerminal()).rejects.toMatchObject({ code: 'IPC_ERROR' });
    await expect(controller.refreshJobs()).rejects.toMatchObject({ code: 'IPC_ERROR' });
  });

  it('keeps Terminal and Job epochs independent while each mutation invalidates its own older read', async () => {
    const data = snapshots();
    const terminalRead = deferred<TerminalWorkspaceSnapshot>();
    const jobRead = deferred<BackgroundJobWorkspaceSnapshot>();
    const fixture = services({
      terminal: {
        loadSessions: vi.fn().mockImplementation(() => terminalRead.promise),
        createSession: vi.fn().mockResolvedValue(data.createdTerminal),
      },
      jobs: {
        loadJobs: vi.fn().mockImplementation(() => jobRead.promise),
      },
    });
    const controller = new TerminalJobsController(fixture.terminal, fixture.jobs);
    controller.setActiveWorkspace('/workspace');
    const staleTerminalRead = controller.refreshTerminal();
    const currentJobRead = controller.refreshJobs();
    const mutation = controller.createSession({
      action: 'create-session',
      workspacePath: '/workspace',
      expectedRevision: 1,
    });
    terminalRead.resolve(data.terminal);
    jobRead.resolve(data.jobs);
    await expect(staleTerminalRead).resolves.toBeNull();
    await expect(currentJobRead).resolves.toMatchObject({ revision: 1 });
    await expect(mutation).resolves.toMatchObject({ revision: 2 });
  });

  it('drops late success and failure after workspace replacement or cancellation', async () => {
    const terminalRead = deferred<TerminalWorkspaceSnapshot>();
    const jobRead = deferred<BackgroundJobWorkspaceSnapshot>();
    const fixture = services({
      terminal: { loadSessions: vi.fn().mockImplementation(() => terminalRead.promise) },
      jobs: { loadJobs: vi.fn().mockImplementation(() => jobRead.promise) },
    });
    const controller = new TerminalJobsController(fixture.terminal, fixture.jobs);
    controller.setActiveWorkspace('/workspace');
    const staleTerminal = controller.refreshTerminal();
    const staleJobs = controller.refreshJobs();
    controller.setActiveWorkspace('/other');
    terminalRead.reject(new Error('late terminal failure'));
    jobRead.resolve({ ...fixture.data.jobs, workspacePath: '/workspace' });
    await expect(staleTerminal).resolves.toBeNull();
    await expect(staleJobs).resolves.toBeNull();
  });

  it('rejects wrong-scope mutations before calling either service', async () => {
    const fixture = services();
    const controller = new TerminalJobsController(fixture.terminal, fixture.jobs);
    controller.setActiveWorkspace('/other');
    await expect(controller.createSession({
      action: 'create-session',
      workspacePath: '/workspace',
      expectedRevision: 1,
    })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(controller.startJob({
      action: 'start-job',
      workspacePath: '/workspace',
      expectedRevision: 1,
      command: 'status',
    })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(fixture.terminal.createSession).not.toHaveBeenCalled();
    expect(fixture.jobs.startJob).not.toHaveBeenCalled();
  });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}
