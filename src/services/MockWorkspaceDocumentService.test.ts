import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { findFileTreeNode } from '../domain/fileTree';
import { workspaceDocumentScopeInput } from '../domain/workspaceDocument';
import { MockWorkspaceFileStore } from '../mocks/MockWorkspaceFileStore';
import { ScenarioRuntime } from '../mocks/scenarioRuntime';
import { AppError } from '../shared/types';
import { MockWorkspaceDocumentService } from './MockWorkspaceDocumentService';

describe('MockWorkspaceDocumentService', () => {
  let runtime: ScenarioRuntime;
  let store: MockWorkspaceFileStore;
  let service: MockWorkspaceDocumentService;

  beforeEach(() => {
    vi.useFakeTimers();
    runtime = new ScenarioRuntime();
    store = new MockWorkspaceFileStore();
    service = new MockWorkspaceDocumentService(runtime, store);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('advertises explicit Mock-only document capabilities and loads detached kinds', async () => {
    expect(service.capabilities).toEqual({
      source: 'mock-scenario',
      persistence: 'memory',
      save: 'explicit',
    });
    const pending = service.load(workspaceDocumentScopeInput(
      '/mock/workspace',
      'file-root-readme',
      '/mock/workspace/README.md',
    ));
    await vi.advanceTimersByTimeAsync(50);
    const document = await pending;
    expect(document).toMatchObject({ kind: 'markdown', editable: true, revision: 1 });
    document.content = 'outside mutation';

    const secondPending = service.load(workspaceDocumentScopeInput(
      '/mock/workspace',
      'file-root-readme',
      '/mock/workspace/README.md',
    ));
    await vi.advanceTimersByTimeAsync(50);
    expect((await secondPending).content).not.toBe('outside mutation');
    expect(runtime.getEvents()).toEqual(['workspaceDocument.load', 'workspaceDocument.load']);
  });

  it('saves through the shared store with deterministic event, time, and atomic tree metadata', async () => {
    const loadPending = service.load(workspaceDocumentScopeInput(
      '/mock/workspace',
      'file-root-readme',
      '/mock/workspace/README.md',
    ));
    await vi.advanceTimersByTimeAsync(50);
    const document = await loadPending;
    runtime.step(5_000);

    const savePending = service.save({
      workspacePath: document.workspacePath,
      nodeId: document.nodeId,
      path: document.path,
      baseRevision: document.revision,
      content: '# Saved',
    });
    await vi.advanceTimersByTimeAsync(100);
    const saved = await savePending;
    expect(saved.document).toMatchObject({
      content: '# Saved',
      revision: 2,
      modifiedAt: '2026-07-18T00:00:05.000Z',
      sizeBytes: 7,
    });
    expect(saved.snapshot.revision).toBe(2);
    expect(findFileTreeNode(saved.snapshot.root, document.path)).toMatchObject({
      sizeBytes: 7,
      modifiedAt: '2026-07-18T00:00:05.000Z',
    });
    expect(runtime.getEvents()).toEqual(['workspaceDocument.load', 'workspaceDocument.save']);
  });

  it('surfaces independent injected load/save errors without mutating canonical state', async () => {
    const loadError = new AppError('NETWORK_ERROR', 'document unavailable');
    runtime.injectError('workspaceDocument.load', loadError);
    await expect(service.load(workspaceDocumentScopeInput(
      '/mock/workspace',
      'file-root-readme',
      '/mock/workspace/README.md',
    ))).rejects.toBe(loadError);
    runtime.clearError('workspaceDocument.load');

    const before = store.loadDocument('/mock/workspace', 'file-root-readme', '/mock/workspace/README.md');
    const saveError = new AppError('NETWORK_ERROR', 'save unavailable');
    runtime.injectError('workspaceDocument.save', saveError);
    await expect(service.save({
      workspacePath: before.workspacePath,
      nodeId: before.nodeId,
      path: before.path,
      baseRevision: before.revision,
      content: 'not saved',
    })).rejects.toBe(saveError);
    expect(store.loadDocument(before.workspacePath, before.nodeId, before.path)).toEqual(before);
  });

  it('resets both canonical documents and trees while default instances remain isolated', async () => {
    const second = new MockWorkspaceDocumentService(runtime);
    const document = store.loadDocument('/mock/workspace', 'file-root-readme', '/mock/workspace/README.md');
    const savePending = service.save({
      workspacePath: document.workspacePath,
      nodeId: document.nodeId,
      path: document.path,
      baseRevision: document.revision,
      content: 'local change',
    });
    await vi.advanceTimersByTimeAsync(100);
    await savePending;

    const isolatedPending = second.load(workspaceDocumentScopeInput(
      '/mock/workspace',
      document.nodeId,
      document.path,
    ));
    await vi.advanceTimersByTimeAsync(50);
    expect((await isolatedPending).content).not.toBe('local change');

    service.reset();
    expect(store.loadTree('/mock/workspace').revision).toBe(1);
    expect(store.loadDocument(document.workspacePath, document.nodeId, document.path).revision).toBe(1);
  });
});
