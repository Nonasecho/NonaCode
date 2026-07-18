import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../shared/types';
import { ScenarioRuntime } from '../mocks/scenarioRuntime';
import { MockWorkspaceService } from './MockWorkspaceService';

/**
 * Helper: wraps a promise that may reject into one that always resolves
 * to the result, preventing unhandled rejections when timers need to
 * advance before the test inspects the result.
 */
async function settle<T>(promise: Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> {
  try {
    const value = await promise;
    return { ok: true, value };
  } catch (error) {
    return { ok: false, error };
  }
}

function expectRejected(result: { ok: boolean; error?: unknown }, code: string) {
  expect(result.ok).toBe(false);
  const error = result.error as AppError;
  expect(error).toBeInstanceOf(AppError);
  expect(error.code).toBe(code);
}

describe('MockWorkspaceService', () => {
  let runtime: ScenarioRuntime;
  let service: MockWorkspaceService;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-18T00:00:00.000Z'));
    runtime = new ScenarioRuntime();
    service = new MockWorkspaceService(runtime);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // ── list ──────────────────────────────────────────────────────

  it('returns the initial catalog with default, managed, history, and missing workspaces', async () => {
    const pending = service.list();
    await vi.advanceTimersByTimeAsync(50);
    const catalog = await pending;

    expect(catalog.projects).toHaveLength(5);
    expect(catalog.activePath).toBe('/mock/workspace');

    const kinds = catalog.projects.map((p) => p.kind);
    expect(kinds).toContain('default');
    expect(kinds).toContain('managed');
    expect(kinds).toContain('history');

    const statuses = catalog.projects.map((p) => p.status);
    expect(statuses).toContain('available');
    expect(statuses).toContain('missing');
  });

  it('returns a detached copy on every call', async () => {
    const pending1 = service.list();
    await vi.advanceTimersByTimeAsync(50);
    const cat1 = await pending1;

    const pending2 = service.list();
    await vi.advanceTimersByTimeAsync(50);
    const cat2 = await pending2;

    expect(cat1).not.toBe(cat2);
    expect(cat1.projects).not.toBe(cat2.projects);
    expect(cat1.projects[0]).not.toBe(cat2.projects[0]);
  });

  it('logs events for each operation', async () => {
    const pending = service.list();
    await vi.advanceTimersByTimeAsync(50);
    await pending;

    expect(runtime.getEvents()).toContain('workspace.list');
  });

  // ── add: Windows/POSIX paths ─────────────────────────────────

  it('creates a workspace from a POSIX path', async () => {
    const pending = service.add('/home/user/projects/new-thing');
    await vi.advanceTimersByTimeAsync(100);
    const catalog = await pending;

    const added = catalog.projects.find((p) => p.path === '/home/user/projects/new-thing');
    expect(added).toBeDefined();
    expect(added!.name).toBe('new-thing');
    expect(added!.kind).toBe('managed');
    expect(added!.status).toBe('available');
    expect(added!.id).toBe('mock-ws-1');
    expect(added!.lastOpenedAt).toBe('2026-07-18T00:00:00.000Z');
  });

  it('creates a workspace from a Windows drive path', async () => {
    const pending = service.add('D:\\code\\WinProject');
    await vi.advanceTimersByTimeAsync(100);
    const catalog = await pending;

    const added = catalog.projects.find((p) => p.path === 'D:\\code\\WinProject');
    expect(added).toBeDefined();
    expect(added!.name).toBe('WinProject');
  });

  it('sets the newly added workspace as active', async () => {
    const pending = service.add('/proj/new');
    await vi.advanceTimersByTimeAsync(100);
    const catalog = await pending;

    expect(catalog.activePath).toBe('/proj/new');
  });

  // ── add: duplicate ───────────────────────────────────────────

  it('rejects duplicate add with VALIDATION_ERROR', async () => {
    const settled = settle(service.add('/mock/workspace'));
    await vi.advanceTimersByTimeAsync(100);
    expectRejected(await settled, 'VALIDATION_ERROR');
  });

  // ── remove: default rejection ────────────────────────────────

  it('rejects removing the default workspace', async () => {
    const settled = settle(service.remove('/mock/workspace'));
    await vi.advanceTimersByTimeAsync(100);
    expectRejected(await settled, 'VALIDATION_ERROR');
  });

  // ── remove: not found ────────────────────────────────────────

  it('rejects removing a non-existent workspace', async () => {
    const settled = settle(service.remove('/no/such/path'));
    await vi.advanceTimersByTimeAsync(100);
    expectRejected(await settled, 'NOT_FOUND');
  });

  // ── remove: managed workspace ─────────────────────────────────

  it('removes a managed workspace and keeps the active if different', async () => {
    const removePending = service.remove('/home/user/projects/posix-project');
    await vi.advanceTimersByTimeAsync(100);
    const catalog = await removePending;

    expect(catalog.projects.find((p) => p.path === '/home/user/projects/posix-project')).toBeUndefined();
    expect(catalog.activePath).toBe('/mock/workspace');
  });

  it('falls back to first available when removing the active workspace', async () => {
    // Make posix-project active first
    const setActivePending = service.setActive('/home/user/projects/posix-project');
    await vi.advanceTimersByTimeAsync(50);
    await setActivePending;

    // Now remove it
    const removePending = service.remove('/home/user/projects/posix-project');
    await vi.advanceTimersByTimeAsync(100);
    const catalog = await removePending;

    expect(catalog.activePath).toBe('/mock/workspace');
  });

  // ── setActive: missing rejection ──────────────────────────────

  it('rejects setting active on a missing workspace', async () => {
    const settled = settle(service.setActive('/home/user/projects/deleted-project'));
    await vi.advanceTimersByTimeAsync(50);
    expectRejected(await settled, 'VALIDATION_ERROR');
  });

  // ── setActive: not found ───────────────────────────────────────

  it('rejects setting active on a non-existent path', async () => {
    const settled = settle(service.setActive('/no/such/path'));
    await vi.advanceTimersByTimeAsync(50);
    expectRejected(await settled, 'NOT_FOUND');
  });

  // ── setActive: available workspace ────────────────────────────

  it('sets active on an available workspace', async () => {
    const pending = service.setActive('/home/user/projects/posix-project');
    await vi.advanceTimersByTimeAsync(50);
    const catalog = await pending;

    expect(catalog.activePath).toBe('/home/user/projects/posix-project');
  });

  // ── refresh ───────────────────────────────────────────────────

  it('refresh returns the current catalog snapshot', async () => {
    const pending = service.refresh();
    await vi.advanceTimersByTimeAsync(100);
    const catalog = await pending;

    expect(catalog.projects).toHaveLength(5);
    expect(catalog.activePath).toBe('/mock/workspace');
  });

  // ── error injection ──────────────────────────────────────────

  it('throws injected errors for specific operations', async () => {
    const error = new AppError('NETWORK_ERROR', 'Injected failure');
    runtime.injectError('workspace.list', error);

    await expect(service.list()).rejects.toBe(error);

    expect(runtime.getEvents()).toContain('workspace.list');

    // Clear and verify normal operation resumes
    runtime.clearError('workspace.list');
    const pending2 = service.list();
    await vi.advanceTimersByTimeAsync(50);
    await expect(pending2).resolves.toBeDefined();
  });

  // ── failure recovery: add failure preserves existing selection ─

  it('preserves existing active workspace after add failure', async () => {
    const beforePending = service.list();
    await vi.advanceTimersByTimeAsync(50);
    const before = await beforePending;

    runtime.injectError('workspace.add', new AppError('NETWORK_ERROR', 'add failed'));

    await expect(service.add('/proj/fail')).rejects.toThrow();

    runtime.clearError('workspace.add');
    const afterPending = service.list();
    await vi.advanceTimersByTimeAsync(50);
    const after = await afterPending;

    expect(after.activePath).toBe(before.activePath);
    expect(after.projects).toHaveLength(before.projects.length);
  });

  // ── failure recovery: remove failure preserves existing selection ─

  it('preserves existing active workspace after remove failure', async () => {
    const beforePending = service.list();
    await vi.advanceTimersByTimeAsync(50);
    const before = await beforePending;

    runtime.injectError('workspace.remove', new AppError('NETWORK_ERROR', 'remove failed'));

    await expect(service.remove('/home/user/projects/posix-project')).rejects.toThrow();

    runtime.clearError('workspace.remove');
    const afterPending = service.list();
    await vi.advanceTimersByTimeAsync(50);
    const after = await afterPending;

    expect(after.activePath).toBe(before.activePath);
    expect(after.projects).toHaveLength(before.projects.length);
  });

  // ── failure recovery: refresh failure ─────────────────────────

  it('preserves existing catalog after refresh failure', async () => {
    runtime.injectError('workspace.refresh', new AppError('NETWORK_ERROR', 'refresh failed'));

    await expect(service.refresh()).rejects.toThrow();

    runtime.clearError('workspace.refresh');
    const afterPending = service.refresh();
    await vi.advanceTimersByTimeAsync(100);
    const after = await afterPending;

    expect(after.projects).toHaveLength(5);
    expect(after.activePath).toBe('/mock/workspace');
  });

  // ── seeded IDs ────────────────────────────────────────────────

  it('produces sequential seeded IDs', async () => {
    const add1 = service.add('/proj/a');
    await vi.advanceTimersByTimeAsync(100);
    await add1;

    const add2 = service.add('/proj/b');
    await vi.advanceTimersByTimeAsync(100);
    await add2;

    const listPending = service.list();
    await vi.advanceTimersByTimeAsync(50);
    const list = await listPending;

    const a = list.projects.find((p) => p.path === '/proj/a');
    const b = list.projects.find((p) => p.path === '/proj/b');
    expect(a!.id).toBe('mock-ws-1');
    expect(b!.id).toBe('mock-ws-2');
  });

  // ── history workspace in catalog ──────────────────────────────

  it('includes a history workspace in the initial catalog', async () => {
    const pending = service.list();
    await vi.advanceTimersByTimeAsync(50);
    const catalog = await pending;

    const history = catalog.projects.find((p) => p.kind === 'history');
    expect(history).toBeDefined();
    expect(history!.status).toBe('available');
    expect(history!.lastOpenedAt).toBe('2026-07-17T12:00:00.000Z');
  });

  // ── missing workspace in catalog ──────────────────────────────

  it('includes a missing workspace in the initial catalog', async () => {
    const pending = service.list();
    await vi.advanceTimersByTimeAsync(50);
    const catalog = await pending;

    const missing = catalog.projects.find((p) => p.status === 'missing');
    expect(missing).toBeDefined();
    expect(missing!.kind).toBe('managed');
  });
});
