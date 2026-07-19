import { describe, expect, it, vi } from 'vitest';
import type { WorkspaceDocumentService } from '../../contracts/WorkspaceDocumentService';
import { MockWorkspaceFileStore } from '../../mocks/MockWorkspaceFileStore';
import type {
  SaveWorkspaceDocumentResult,
  WorkspaceDocument,
} from '../../domain/workspaceDocument';
import { AppError } from '../../shared/types';
import { WorkspaceDocumentController } from './WorkspaceDocumentController';

const store = new MockWorkspaceFileStore();
const document = store.loadDocument('/mock/workspace', 'file-root-readme', '/mock/workspace/README.md');
const saved = store.save({
  workspacePath: document.workspacePath,
  nodeId: document.nodeId,
  path: document.path,
  baseRevision: document.revision,
  content: '# Saved',
}, '2026-07-19T00:00:00.000Z');

function createService(overrides: Partial<WorkspaceDocumentService> = {}): WorkspaceDocumentService {
  return {
    capabilities: {
      source: 'mock-scenario',
      persistence: 'memory',
      save: 'explicit',
    },
    load: vi.fn().mockResolvedValue(document),
    save: vi.fn().mockResolvedValue(saved),
    ...overrides,
  };
}

describe('WorkspaceDocumentController', () => {
  it('exposes detached capabilities and active selection state', () => {
    const service = createService();
    const controller = new WorkspaceDocumentController(service);
    const capabilities = controller.getCapabilities();
    expect(capabilities).toEqual(service.capabilities);
    expect(capabilities).not.toBe(service.capabilities);

    controller.setActiveSelection('/mock/workspace', { nodeId: document.nodeId, path: document.path });
    expect(controller.isActiveSelection('/mock/workspace', document.nodeId, document.path)).toBe(true);
    expect(controller.isActiveSelection('/other', document.nodeId, document.path)).toBe(false);
  });

  it('rejects load and save outside the active selected file without calling the service', async () => {
    const service = createService();
    const controller = new WorkspaceDocumentController(service);
    controller.setActiveSelection('/mock/workspace', { nodeId: document.nodeId, path: document.path });
    await expect(controller.load({
      workspacePath: '/other',
      nodeId: document.nodeId,
      path: document.path,
    })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' } satisfies Partial<AppError>);
    await expect(controller.save({
      workspacePath: document.workspacePath,
      nodeId: 'other-node',
      path: document.path,
      baseRevision: document.revision,
      content: 'x',
    })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(service.load).not.toHaveBeenCalled();
    expect(service.save).not.toHaveBeenCalled();
  });

  it('returns detached validated current load and save results', async () => {
    const controller = new WorkspaceDocumentController(createService());
    controller.setActiveSelection(document.workspacePath, { nodeId: document.nodeId, path: document.path });
    const loaded = await controller.load(document);
    expect(loaded).toEqual(document);
    expect(loaded).not.toBe(document);

    const result = await controller.save({
      workspacePath: document.workspacePath,
      nodeId: document.nodeId,
      path: document.path,
      baseRevision: document.revision,
      content: '# Saved',
    });
    expect(result).toEqual(saved);
    expect(result).not.toBe(saved);
    expect(result?.document).not.toBe(saved.document);
    expect(result?.snapshot).not.toBe(saved.snapshot);
  });

  it('drops replaced load success and selection-switch load failure', async () => {
    let resolveFirst!: (value: WorkspaceDocument) => void;
    let rejectSecond!: (reason: Error) => void;
    const service = createService({
      load: vi.fn()
        .mockImplementationOnce(() => new Promise<WorkspaceDocument>((resolve) => { resolveFirst = resolve; }))
        .mockImplementationOnce(() => new Promise<WorkspaceDocument>((_, reject) => { rejectSecond = reject; })),
    });
    const controller = new WorkspaceDocumentController(service);
    controller.setActiveSelection(document.workspacePath, { nodeId: document.nodeId, path: document.path });
    const first = controller.load(document);
    const second = controller.load(document);
    resolveFirst(document);
    controller.setActiveSelection(document.workspacePath, { nodeId: 'other', path: '/mock/workspace/package.json' });
    rejectSecond(new Error('late load failure'));
    await expect(first).resolves.toBeNull();
    await expect(second).resolves.toBeNull();
  });

  it('drops replaced save success and workspace-switch save failure', async () => {
    let resolveFirst!: (value: SaveWorkspaceDocumentResult) => void;
    let rejectSecond!: (reason: Error) => void;
    const service = createService({
      save: vi.fn()
        .mockImplementationOnce(() => new Promise<SaveWorkspaceDocumentResult>((resolve) => { resolveFirst = resolve; }))
        .mockImplementationOnce(() => new Promise<SaveWorkspaceDocumentResult>((_, reject) => { rejectSecond = reject; })),
    });
    const controller = new WorkspaceDocumentController(service);
    controller.setActiveSelection(document.workspacePath, { nodeId: document.nodeId, path: document.path });
    const input = {
      workspacePath: document.workspacePath,
      nodeId: document.nodeId,
      path: document.path,
      baseRevision: document.revision,
      content: '# Saved',
    };
    const first = controller.save(input);
    const second = controller.save(input);
    resolveFirst(saved);
    controller.setActiveSelection('/other', null);
    rejectSecond(new Error('late save failure'));
    await expect(first).resolves.toBeNull();
    await expect(second).resolves.toBeNull();
  });

  it('keeps load and save epochs independent', async () => {
    let resolveLoad!: (value: WorkspaceDocument) => void;
    let resolveSave!: (value: SaveWorkspaceDocumentResult) => void;
    const controller = new WorkspaceDocumentController(createService({
      load: vi.fn().mockImplementation(() => new Promise<WorkspaceDocument>((resolve) => { resolveLoad = resolve; })),
      save: vi.fn().mockImplementation(() => new Promise<SaveWorkspaceDocumentResult>((resolve) => { resolveSave = resolve; })),
    }));
    controller.setActiveSelection(document.workspacePath, { nodeId: document.nodeId, path: document.path });
    const load = controller.load(document);
    const save = controller.save({
      workspacePath: document.workspacePath,
      nodeId: document.nodeId,
      path: document.path,
      baseRevision: document.revision,
      content: '# Saved',
    });
    resolveLoad(document);
    resolveSave(saved);
    await expect(load).resolves.toEqual(document);
    await expect(save).resolves.toEqual(saved);
  });

  it.each([
    ['load workspace', { ...document, workspacePath: '/other' }],
    ['load node', { ...document, nodeId: 'other' }],
    ['load presentation', { ...document, kind: 'code' as const }],
  ])('rejects invalid current load output: %s', async (_case, invalid) => {
    const controller = new WorkspaceDocumentController(createService({
      load: vi.fn().mockResolvedValue(invalid),
    }));
    controller.setActiveSelection(document.workspacePath, { nodeId: document.nodeId, path: document.path });
    await expect(controller.load(document)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it.each([
    ['workspace', { ...saved, workspacePath: '/other' }],
    ['revision', { ...saved, document: { ...saved.document, revision: 99 } }],
    ['tree node', {
      ...saved,
      snapshot: {
        ...saved.snapshot,
        root: {
          ...saved.snapshot.root,
          children: saved.snapshot.root.children.filter((node) => node.id !== 'file-root-readme'),
        },
      },
    }],
  ])('rejects invalid current save output: %s', async (_case, invalid) => {
    const controller = new WorkspaceDocumentController(createService({
      save: vi.fn().mockResolvedValue(invalid),
    }));
    controller.setActiveSelection(document.workspacePath, { nodeId: document.nodeId, path: document.path });
    await expect(controller.save({
      workspacePath: document.workspacePath,
      nodeId: document.nodeId,
      path: document.path,
      baseRevision: document.revision,
      content: '# Saved',
    })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });
});
