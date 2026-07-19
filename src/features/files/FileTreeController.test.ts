import { describe, expect, it, vi } from 'vitest';
import type { FileTreeService } from '../../contracts/FileTreeService';
import {
  cloneFileTreeSnapshot,
  type FileTreeMutationResult,
  type FileTreeSnapshot,
} from '../../domain/fileTree';
import { AppError } from '../../shared/types';
import { FileTreeController } from './FileTreeController';

const snapshot: FileTreeSnapshot = {
  workspacePath: '/work',
  separator: '/',
  revision: 1,
  root: {
    id: 'root',
    workspacePath: '/work',
    parentPath: null,
    path: '/work',
    name: 'work',
    kind: 'directory',
    modifiedAt: '2026-07-18T00:00:00.000Z',
    sizeBytes: null,
    children: [
      {
        id: 'file',
        workspacePath: '/work',
        parentPath: '/work',
        path: '/work/README.md',
        name: 'README.md',
        kind: 'file',
        modifiedAt: '2026-07-18T00:00:00.000Z',
        sizeBytes: 12,
        children: [],
      },
    ],
  },
};

const mutation: FileTreeMutationResult = {
  workspacePath: '/work',
  snapshot,
  selectedPath: '/work/README.md',
};

function createService(overrides: Partial<FileTreeService> = {}): FileTreeService {
  return {
    capabilities: {
      source: 'mock-scenario',
      persistence: 'memory',
      content: 'deferred',
    },
    load: vi.fn().mockResolvedValue(snapshot),
    refresh: vi.fn().mockResolvedValue(snapshot),
    create: vi.fn().mockResolvedValue(mutation),
    rename: vi.fn().mockResolvedValue(mutation),
    delete: vi.fn().mockResolvedValue({ ...mutation, selectedPath: '/work' }),
    ...overrides,
  };
}

describe('FileTreeController', () => {
  it('exposes detached adapter capabilities', () => {
    const service = createService();
    const capabilities = new FileTreeController(service).getCapabilities();
    expect(capabilities).toEqual(service.capabilities);
    expect(capabilities).not.toBe(service.capabilities);
  });

  it('rejects reads and mutations outside the active workspace', async () => {
    const service = createService();
    const controller = new FileTreeController(service);
    controller.setActiveWorkspacePath('/work');

    await expect(controller.load({ workspacePath: '/other' })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    } satisfies Partial<AppError>);
    await expect(controller.create({
      workspacePath: '/other',
      parentPath: '/other',
      kind: 'file',
      name: 'x.txt',
    })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(service.load).not.toHaveBeenCalled();
    expect(service.create).not.toHaveBeenCalled();
  });

  it('returns validated detached current reads and delegates refresh separately', async () => {
    const service = createService();
    const controller = new FileTreeController(service);
    controller.setActiveWorkspacePath('/work');

    const loaded = await controller.load({ workspacePath: '/work' });
    expect(loaded).toEqual(snapshot);
    expect(loaded).not.toBe(snapshot);
    expect(loaded?.root).not.toBe(snapshot.root);
    await expect(controller.refresh({ workspacePath: '/work' })).resolves.toEqual(snapshot);
    expect(service.load).toHaveBeenCalledOnce();
    expect(service.refresh).toHaveBeenCalledOnce();
  });

  it('drops stale read success and failure after replacement or workspace switching', async () => {
    let resolveFirst!: (value: FileTreeSnapshot) => void;
    let rejectSecond!: (reason: Error) => void;
    const service = createService({
      load: vi.fn()
        .mockImplementationOnce(() => new Promise<FileTreeSnapshot>((resolve) => { resolveFirst = resolve; }))
        .mockImplementationOnce(() => new Promise<FileTreeSnapshot>((_, reject) => { rejectSecond = reject; })),
    });
    const controller = new FileTreeController(service);
    controller.setActiveWorkspacePath('/work');

    const first = controller.load({ workspacePath: '/work' });
    const second = controller.load({ workspacePath: '/work' });
    resolveFirst(snapshot);
    controller.setActiveWorkspacePath('/other');
    rejectSecond(new Error('late read failure'));

    await expect(first).resolves.toBeNull();
    await expect(second).resolves.toBeNull();
  });

  it('rejects current read output with invalid scope or tree invariants', async () => {
    const wrongScope = { ...cloneFileTreeSnapshot(snapshot), workspacePath: '/other' };
    const controller = new FileTreeController(createService({ load: vi.fn().mockResolvedValue(wrongScope) }));
    controller.setActiveWorkspacePath('/work');
    await expect(controller.load({ workspacePath: '/work' })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });

    const invalidTree = cloneFileTreeSnapshot(snapshot);
    invalidTree.root.children[0].parentPath = '/other';
    const second = new FileTreeController(createService({ load: vi.fn().mockResolvedValue(invalidTree) }));
    second.setActiveWorkspacePath('/work');
    await expect(second.load({ workspacePath: '/work' })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('returns detached mutation results with a valid deterministic next selection', async () => {
    const service = createService();
    const controller = new FileTreeController(service);
    controller.setActiveWorkspacePath('/work');

    const result = await controller.rename({ workspacePath: '/work', path: '/work/README.md', name: 'README.md' });
    expect(result).toEqual(mutation);
    expect(result).not.toBe(mutation);
    expect(result?.snapshot).not.toBe(snapshot);
    expect(service.rename).toHaveBeenCalledOnce();
  });

  it.each([
    ['result workspace', { ...mutation, workspacePath: '/other' }],
    ['snapshot workspace', { ...mutation, snapshot: { ...snapshot, workspacePath: '/other' } }],
    ['next selection', { ...mutation, selectedPath: '/work/missing.txt' }],
  ])('rejects invalid mutation output: %s', async (_case, invalidResult) => {
    const controller = new FileTreeController(createService({
      create: vi.fn().mockResolvedValue(invalidResult),
    }));
    controller.setActiveWorkspacePath('/work');
    await expect(controller.create({
      workspacePath: '/work',
      parentPath: '/work',
      kind: 'file',
      name: 'README.md',
    })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('drops stale mutation success and failure after replacement or workspace switching', async () => {
    let resolveFirst!: (value: FileTreeMutationResult) => void;
    let rejectSecond!: (reason: Error) => void;
    const service = createService({
      create: vi.fn()
        .mockImplementationOnce(() => new Promise<FileTreeMutationResult>((resolve) => { resolveFirst = resolve; }))
        .mockImplementationOnce(() => new Promise<FileTreeMutationResult>((_, reject) => { rejectSecond = reject; })),
    });
    const controller = new FileTreeController(service);
    controller.setActiveWorkspacePath('/work');
    const input = { workspacePath: '/work', parentPath: '/work', kind: 'file' as const, name: 'x.txt' };

    const first = controller.create(input);
    const second = controller.create({ ...input, name: 'y.txt' });
    resolveFirst(mutation);
    controller.setActiveWorkspacePath('/other');
    rejectSecond(new Error('late mutation failure'));

    await expect(first).resolves.toBeNull();
    await expect(second).resolves.toBeNull();
  });

  it('keeps read and mutation epochs independent', async () => {
    let resolveRead!: (value: FileTreeSnapshot) => void;
    let resolveMutation!: (value: FileTreeMutationResult) => void;
    const controller = new FileTreeController(createService({
      load: vi.fn().mockImplementation(() => new Promise<FileTreeSnapshot>((resolve) => { resolveRead = resolve; })),
      delete: vi.fn().mockImplementation(() => new Promise<FileTreeMutationResult>((resolve) => { resolveMutation = resolve; })),
    }));
    controller.setActiveWorkspacePath('/work');

    const read = controller.load({ workspacePath: '/work' });
    const deletion = controller.delete({ workspacePath: '/work', path: '/work/README.md' });
    resolveRead(snapshot);
    resolveMutation({ ...mutation, selectedPath: '/work' });

    await expect(read).resolves.toEqual(snapshot);
    await expect(deletion).resolves.toMatchObject({ selectedPath: '/work' });
  });
});
