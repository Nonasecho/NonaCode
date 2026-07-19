import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { findFileTreeNode } from '../domain/fileTree';
import { ScenarioRuntime } from '../mocks/scenarioRuntime';
import { AppError } from '../shared/types';
import { MockFileTreeService } from './MockFileTreeService';

describe('MockFileTreeService', () => {
  let runtime: ScenarioRuntime;
  let service: MockFileTreeService;

  beforeEach(() => {
    vi.useFakeTimers();
    runtime = new ScenarioRuntime();
    service = new MockFileTreeService(runtime);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('advertises Mock-only in-memory capabilities', () => {
    expect(service.capabilities).toEqual({
      source: 'mock-scenario',
      persistence: 'memory',
      content: 'deferred',
    });
  });

  it('loads detached nested and empty workspace snapshots', async () => {
    const firstPending = service.load({ workspacePath: '/mock/workspace' });
    await vi.advanceTimersByTimeAsync(50);
    const first = await firstPending;
    expect(findFileTreeNode(first.root, '/mock/workspace/src/app/AppShell.tsx')).toMatchObject({
      kind: 'file',
    });
    expect(findFileTreeNode(first.root, '/mock/workspace/src/app/AppShell.tsx')?.sizeBytes).toBeGreaterThan(0);

    first.root.children[0].name = 'outside mutation';
    const secondPending = service.load({ workspacePath: '/mock/workspace' });
    await vi.advanceTimersByTimeAsync(50);
    const second = await secondPending;
    expect(second.root.children[0].name).not.toBe('outside mutation');

    const emptyPending = service.load({ workspacePath: '/home/user/projects/legacy-project' });
    await vi.advanceTimersByTimeAsync(50);
    await expect(emptyPending).resolves.toMatchObject({ root: { children: [] } });
    expect(runtime.getEvents()).toEqual(['fileTree.load', 'fileTree.load', 'fileTree.load']);
  });

  it('creates files and folders with runtime identity, timestamps, sorting, and one revision', async () => {
    runtime.step(5_000);
    const folderPending = service.create({
      workspacePath: '/mock/workspace',
      parentPath: '/mock/workspace',
      kind: 'directory',
      name: 'docs',
    });
    await vi.advanceTimersByTimeAsync(100);
    const folderResult = await folderPending;
    expect(folderResult).toMatchObject({
      workspacePath: '/mock/workspace',
      selectedPath: '/mock/workspace/docs',
      snapshot: { revision: 2 },
    });
    expect(findFileTreeNode(folderResult.snapshot.root, folderResult.selectedPath)).toMatchObject({
      id: 'mock-folder-1',
      modifiedAt: '2026-07-18T00:00:05.000Z',
      children: [],
    });
    findFileTreeNode(folderResult.snapshot.root, folderResult.selectedPath)!.name = 'outside mutation';
    const detachedPending = service.load({ workspacePath: '/mock/workspace' });
    await vi.advanceTimersByTimeAsync(50);
    expect(findFileTreeNode((await detachedPending).root, '/mock/workspace/docs')?.name).toBe('docs');

    const filePending = service.create({
      workspacePath: '/mock/workspace',
      parentPath: '/mock/workspace/docs',
      kind: 'file',
      name: 'notes.md',
    });
    await vi.advanceTimersByTimeAsync(100);
    const fileResult = await filePending;
    expect(fileResult.snapshot.revision).toBe(3);
    expect(findFileTreeNode(fileResult.snapshot.root, fileResult.selectedPath)).toMatchObject({
      id: 'mock-file-2',
      sizeBytes: 0,
    });
  });

  it('creates the first child in an empty available workspace', async () => {
    const pending = service.create({
      workspacePath: '/home/user/projects/legacy-project',
      parentPath: '/home/user/projects/legacy-project',
      kind: 'directory',
      name: 'restored',
    });
    await vi.advanceTimersByTimeAsync(100);
    const result = await pending;
    expect(result).toMatchObject({
      selectedPath: '/home/user/projects/legacy-project/restored',
      snapshot: { revision: 2 },
    });
    expect(result.snapshot.root.children).toHaveLength(1);
  });

  it('enforces path-style sibling collisions while keeping POSIX case-sensitive', async () => {
    const posixPending = service.create({
      workspacePath: '/mock/workspace',
      parentPath: '/mock/workspace',
      kind: 'file',
      name: 'readme.md',
    });
    await vi.advanceTimersByTimeAsync(100);
    await expect(posixPending).resolves.toMatchObject({ selectedPath: '/mock/workspace/readme.md' });

    const windowsPending = settle(service.create({
      workspacePath: 'D:\\code\\WindowsProject',
      parentPath: 'D:\\code\\WindowsProject',
      kind: 'file',
      name: 'readme.md',
    }));
    await vi.advanceTimersByTimeAsync(100);
    expectAppError(await windowsPending, 'VALIDATION_ERROR');
  });

  it('rejects invalid parents, names, and unknown workspaces without committing state', async () => {
    const fileParent = settle(service.create({
      workspacePath: '/mock/workspace',
      parentPath: '/mock/workspace/README.md',
      kind: 'file',
      name: 'nested.txt',
    }));
    await vi.advanceTimersByTimeAsync(100);
    expectAppError(await fileParent, 'VALIDATION_ERROR');

    const invalidName = settle(service.create({
      workspacePath: '/mock/workspace',
      parentPath: '/mock/workspace',
      kind: 'file',
      name: '../escape',
    }));
    await vi.advanceTimersByTimeAsync(100);
    expectAppError(await invalidName, 'VALIDATION_ERROR');

    const missing = settle(service.load({ workspacePath: '/missing' }));
    await vi.advanceTimersByTimeAsync(50);
    expectAppError(await missing, 'NOT_FOUND');

    const loadPending = service.load({ workspacePath: '/mock/workspace' });
    await vi.advanceTimersByTimeAsync(50);
    await expect(loadPending).resolves.toMatchObject({ revision: 1 });
  });

  it('renames directories recursively while retaining descendant identity', async () => {
    const beforePending = service.load({ workspacePath: '/mock/workspace' });
    await vi.advanceTimersByTimeAsync(50);
    const before = await beforePending;
    const descendantId = findFileTreeNode(before.root, '/mock/workspace/src/app/AppShell.tsx')?.id;

    runtime.step(10_000);
    const renamePending = service.rename({
      workspacePath: '/mock/workspace',
      path: '/mock/workspace/src',
      name: 'source',
    });
    await vi.advanceTimersByTimeAsync(100);
    const result = await renamePending;
    expect(result).toMatchObject({ selectedPath: '/mock/workspace/source', snapshot: { revision: 2 } });
    expect(findFileTreeNode(result.snapshot.root, '/mock/workspace/src')).toBeNull();
    expect(findFileTreeNode(result.snapshot.root, '/mock/workspace/source')).toMatchObject({
      modifiedAt: '2026-07-18T00:00:10.000Z',
    });
    expect(findFileTreeNode(result.snapshot.root, '/mock/workspace/source/app/AppShell.tsx')?.id).toBe(descendantId);
  });

  it('rejects root rename and sibling rename collisions', async () => {
    const rootRename = settle(service.rename({
      workspacePath: '/mock/workspace',
      path: '/mock/workspace',
      name: 'other',
    }));
    await vi.advanceTimersByTimeAsync(100);
    expectAppError(await rootRename, 'VALIDATION_ERROR');

    const collision = settle(service.rename({
      workspacePath: '/mock/workspace',
      path: '/mock/workspace/package.json',
      name: 'README.md',
    }));
    await vi.advanceTimersByTimeAsync(100);
    expectAppError(await collision, 'VALIDATION_ERROR');
  });

  it('deletes a directory recursively and selects its former parent', async () => {
    const deletePending = service.delete({
      workspacePath: '/mock/workspace',
      path: '/mock/workspace/src',
    });
    await vi.advanceTimersByTimeAsync(100);
    const result = await deletePending;
    expect(result).toMatchObject({ selectedPath: '/mock/workspace', snapshot: { revision: 2 } });
    expect(findFileTreeNode(result.snapshot.root, '/mock/workspace/src')).toBeNull();
    expect(findFileTreeNode(result.snapshot.root, '/mock/workspace/src/app/AppShell.tsx')).toBeNull();

    const rootDelete = settle(service.delete({
      workspacePath: '/mock/workspace',
      path: '/mock/workspace',
    }));
    await vi.advanceTimersByTimeAsync(100);
    expectAppError(await rootDelete, 'VALIDATION_ERROR');
  });

  it('uses independent injected operation errors without changing canonical revision', async () => {
    const injected = new AppError('NETWORK_ERROR', 'refresh unavailable');
    runtime.injectError('fileTree.refresh', injected);
    await expect(service.refresh({ workspacePath: '/mock/workspace' })).rejects.toBe(injected);
    runtime.clearError('fileTree.refresh');

    const loadPending = service.load({ workspacePath: '/mock/workspace' });
    await vi.advanceTimersByTimeAsync(50);
    await expect(loadPending).resolves.toMatchObject({ revision: 1 });
    expect(runtime.getEvents()).toEqual(['fileTree.refresh', 'fileTree.load']);
  });

  it('resets canonical fixtures and keeps service instances isolated', async () => {
    const second = new MockFileTreeService(runtime);
    const createPending = service.create({
      workspacePath: '/mock/workspace',
      parentPath: '/mock/workspace',
      kind: 'file',
      name: 'local.txt',
    });
    await vi.advanceTimersByTimeAsync(100);
    await createPending;

    const secondPending = second.load({ workspacePath: '/mock/workspace' });
    await vi.advanceTimersByTimeAsync(50);
    expect(findFileTreeNode((await secondPending).root, '/mock/workspace/local.txt')).toBeNull();

    service.reset();
    const resetPending = service.load({ workspacePath: '/mock/workspace' });
    await vi.advanceTimersByTimeAsync(50);
    const reset = await resetPending;
    expect(reset.revision).toBe(1);
    expect(findFileTreeNode(reset.root, '/mock/workspace/local.txt')).toBeNull();
  });
});

async function settle<T>(
  promise: Promise<T>,
): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> {
  try {
    return { ok: true, value: await promise };
  } catch (error) {
    return { ok: false, error };
  }
}

function expectAppError(
  result: { ok: boolean; error?: unknown },
  code: AppError['code'],
): void {
  expect(result.ok).toBe(false);
  expect(result.error).toBeInstanceOf(AppError);
  expect((result.error as AppError).code).toBe(code);
}
