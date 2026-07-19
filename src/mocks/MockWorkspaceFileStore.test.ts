import { describe, expect, it } from 'vitest';
import { findFileTreeNode } from '../domain/fileTree';
import {
  MAX_WORKSPACE_DOCUMENT_BYTES,
  workspaceDocumentUtf8Size,
} from '../domain/workspaceDocument';
import { AppError } from '../shared/types';
import { initialFileTreeFixtures } from './fixtures/fileTreeFixtures';
import { initialWorkspaceDocumentFixtures } from './fixtures/workspaceDocumentFixtures';
import { MockWorkspaceFileStore } from './MockWorkspaceFileStore';

describe('MockWorkspaceFileStore', () => {
  it('validates referentially aligned tree and document fixtures for every file node', () => {
    const store = new MockWorkspaceFileStore();
    for (const fixture of initialWorkspaceDocumentFixtures) {
      const snapshot = store.loadTree(fixture.workspacePath);
      const node = findNodeById(snapshot.root, fixture.nodeId);
      expect(node).toMatchObject({ kind: 'file' });
      const document = store.loadDocument(fixture.workspacePath, fixture.nodeId, node!.path);
      expect(document).toMatchObject({
        workspacePath: fixture.workspacePath,
        nodeId: fixture.nodeId,
        path: node!.path,
        name: node!.name,
        sizeBytes: node!.sizeBytes,
        modifiedAt: node!.modifiedAt,
      });
    }
  });

  it('enumerates path-sorted detached documents from the canonical saved workspace state', () => {
    const store = new MockWorkspaceFileStore();
    const documents = store.loadDocuments('/mock/workspace');
    const expectedCount = initialWorkspaceDocumentFixtures.filter(
      (fixture) => fixture.workspacePath === '/mock/workspace',
    ).length;

    expect(documents).toHaveLength(expectedCount);
    expect(documents.map((document) => document.path)).toEqual(
      documents.map((document) => document.path).sort(),
    );

    documents[0].name = 'outside mutation';
    if (documents[0].content !== null) documents[0].content = 'outside mutation';
    expect(store.loadDocuments('/mock/workspace')[0]).not.toMatchObject({
      name: 'outside mutation',
      content: 'outside mutation',
    });

    const created = store.create({
      workspacePath: '/mock/workspace',
      parentPath: '/mock/workspace',
      kind: 'file',
      name: '00-runtime.md',
    }, 'runtime-enumerated-file', '2026-07-19T00:30:00.000Z');
    expect(store.loadDocuments('/mock/workspace')).toEqual(expect.arrayContaining([
      expect.objectContaining({
        nodeId: 'runtime-enumerated-file',
        path: created.selectedPath,
        content: '',
      }),
    ]));
  });

  it('rejects missing, duplicate, and non-file document fixture identities', () => {
    const missing = initialWorkspaceDocumentFixtures.filter((fixture) => fixture.nodeId !== 'file-root-readme');
    expect(() => new MockWorkspaceFileStore(initialFileTreeFixtures, missing)).toThrow(/no workspace document fixture/i);

    expect(() => new MockWorkspaceFileStore(initialFileTreeFixtures, [
      ...initialWorkspaceDocumentFixtures,
      initialWorkspaceDocumentFixtures[0],
    ])).toThrow(/duplicate workspace document fixture/i);

    expect(() => new MockWorkspaceFileStore(initialFileTreeFixtures, [{
      ...initialWorkspaceDocumentFixtures[0],
      nodeId: 'file-dir-assets',
    }])).toThrow(/no file node/i);
  });

  it('creates empty editable file content and retains it by stable node ID after rename', () => {
    const store = new MockWorkspaceFileStore();
    const created = store.create({
      workspacePath: '/mock/workspace',
      parentPath: '/mock/workspace',
      kind: 'file',
      name: 'draft.custom',
    }, 'runtime-file', '2026-07-19T01:00:00.000Z');
    expect(created.snapshot.revision).toBe(2);
    const initial = store.loadDocument('/mock/workspace', 'runtime-file', created.selectedPath);
    expect(initial).toMatchObject({
      kind: 'text',
      editable: true,
      content: '',
      sizeBytes: 0,
      revision: 1,
    });

    const renamed = store.rename({
      workspacePath: '/mock/workspace',
      path: created.selectedPath,
      name: 'draft.md',
    }, '2026-07-19T01:00:01.000Z');
    const afterRename = store.loadDocument('/mock/workspace', 'runtime-file', renamed.selectedPath);
    expect(afterRename).toMatchObject({
      nodeId: 'runtime-file',
      name: 'draft.md',
      kind: 'markdown',
      content: '',
      revision: 1,
      modifiedAt: '2026-07-19T01:00:01.000Z',
    });
  });

  it('recursively deletes descendant documents without touching siblings', () => {
    const store = new MockWorkspaceFileStore();
    const deleted = store.delete({
      workspacePath: '/mock/workspace',
      path: '/mock/workspace/src',
    });
    expect(deleted.snapshot.revision).toBe(2);
    expect(() => store.loadDocument(
      '/mock/workspace',
      'file-app-shell',
      '/mock/workspace/src/app/AppShell.tsx',
    )).toThrowError(AppError);
    expect(store.loadDocument(
      '/mock/workspace',
      'file-root-readme',
      '/mock/workspace/README.md',
    ).kind).toBe('markdown');
  });

  it('atomically saves content, document revision, tree revision, size, and time', () => {
    const store = new MockWorkspaceFileStore();
    const beforeTree = store.loadTree('/mock/workspace');
    const before = store.loadDocument(
      '/mock/workspace',
      'file-root-readme',
      '/mock/workspace/README.md',
    );
    const content = '# 已保存\n\nMock editor';
    const saved = store.save({
      workspacePath: '/mock/workspace',
      nodeId: before.nodeId,
      path: before.path,
      baseRevision: before.revision,
      content,
    }, '2026-07-19T02:00:00.000Z');
    expect(saved.document).toMatchObject({
      content,
      revision: before.revision + 1,
      modifiedAt: '2026-07-19T02:00:00.000Z',
      sizeBytes: workspaceDocumentUtf8Size(content),
    });
    expect(saved.snapshot.revision).toBe(beforeTree.revision + 1);
    expect(findFileTreeNode(saved.snapshot.root, before.path)).toMatchObject({
      id: before.nodeId,
      sizeBytes: workspaceDocumentUtf8Size(content),
      modifiedAt: '2026-07-19T02:00:00.000Z',
    });

    saved.document.content = 'outside mutation';
    findFileTreeNode(saved.snapshot.root, before.path)!.sizeBytes = 99;
    expect(store.loadDocument('/mock/workspace', before.nodeId, before.path).content).toBe(content);
    expect(findFileTreeNode(store.loadTree('/mock/workspace').root, before.path)?.sizeBytes)
      .toBe(workspaceDocumentUtf8Size(content));
  });

  it('rejects stale, oversized, image, unsupported, directory, and mismatched identity saves atomically', () => {
    const store = new MockWorkspaceFileStore();
    const before = store.loadTree('/mock/workspace');
    const readme = store.loadDocument('/mock/workspace', 'file-root-readme', '/mock/workspace/README.md');

    expectAppError(() => store.save({
      workspacePath: '/mock/workspace',
      nodeId: readme.nodeId,
      path: readme.path,
      baseRevision: readme.revision + 1,
      content: 'stale',
    }, '2026-07-19T03:00:00.000Z'), 'VALIDATION_ERROR');
    expectAppError(() => store.save({
      workspacePath: '/mock/workspace',
      nodeId: readme.nodeId,
      path: readme.path,
      baseRevision: readme.revision,
      content: 'x'.repeat(MAX_WORKSPACE_DOCUMENT_BYTES + 1),
    }, '2026-07-19T03:00:00.000Z'), 'VALIDATION_ERROR');
    expectAppError(() => store.save({
      workspacePath: '/mock/workspace',
      nodeId: readme.nodeId,
      path: readme.path,
      baseRevision: readme.revision,
      content: 42 as never,
    }, '2026-07-19T03:00:00.000Z'), 'VALIDATION_ERROR');
    expectAppError(() => store.save({
      workspacePath: '/mock/workspace',
      nodeId: 'file-asset-overview',
      path: '/mock/workspace/assets/history-search.png',
      baseRevision: 1,
      content: 'pixels',
    }, '2026-07-19T03:00:00.000Z'), 'UNSUPPORTED_OPERATION');
    expectAppError(() => store.save({
      workspacePath: '/mock/workspace',
      nodeId: 'file-root-archive',
      path: '/mock/workspace/snapshot.bin',
      baseRevision: 1,
      content: 'binary',
    }, '2026-07-19T03:00:00.000Z'), 'UNSUPPORTED_OPERATION');
    expectAppError(() => store.save({
      workspacePath: '/mock/workspace',
      nodeId: 'file-dir-src',
      path: '/mock/workspace/src',
      baseRevision: 1,
      content: 'directory',
    }, '2026-07-19T03:00:00.000Z'), 'VALIDATION_ERROR');
    expectAppError(() => store.save({
      workspacePath: '/mock/workspace',
      nodeId: 'file-root-package',
      path: readme.path,
      baseRevision: readme.revision,
      content: 'wrong identity',
    }, '2026-07-19T03:00:00.000Z'), 'NOT_FOUND');

    expect(store.loadTree('/mock/workspace')).toEqual(before);
    expect(store.loadDocument('/mock/workspace', readme.nodeId, readme.path)).toEqual(readme);
  });

  it('resets both trees and documents and keeps store instances isolated', () => {
    const first = new MockWorkspaceFileStore();
    const second = new MockWorkspaceFileStore();
    first.delete({ workspacePath: '/mock/workspace', path: '/mock/workspace/README.md' });
    expect(second.loadDocument('/mock/workspace', 'file-root-readme', '/mock/workspace/README.md')).toBeTruthy();

    first.reset();
    expect(first.loadTree('/mock/workspace').revision).toBe(1);
    expect(first.loadDocument('/mock/workspace', 'file-root-readme', '/mock/workspace/README.md')).toBeTruthy();
  });
});

function findNodeById(
  node: ReturnType<MockWorkspaceFileStore['loadTree']>['root'],
  nodeId: string,
): ReturnType<MockWorkspaceFileStore['loadTree']>['root'] | null {
  if (node.id === nodeId) return node;
  for (const child of node.children) {
    const match = findNodeById(child, nodeId);
    if (match) return match;
  }
  return null;
}

function expectAppError(operation: () => unknown, code: AppError['code']): void {
  try {
    operation();
    throw new Error('Expected operation to throw');
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe(code);
  }
}
