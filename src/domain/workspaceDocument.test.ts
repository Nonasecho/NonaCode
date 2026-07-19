import { describe, expect, it } from 'vitest';
import type { FileTreeSnapshot } from './fileTree';
import {
  classifyEditableWorkspaceDocumentName,
  classifyWorkspaceDocumentName,
  cloneSaveWorkspaceDocumentResult,
  cloneWorkspaceDocument,
  saveWorkspaceDocumentInput,
  saveWorkspaceDocumentResultValidationError,
  workspaceDocumentUtf8Size,
  workspaceDocumentValidationError,
  type WorkspaceDocument,
} from './workspaceDocument';

const document: WorkspaceDocument = {
  workspacePath: '/work',
  nodeId: 'readme',
  path: '/work/README.md',
  name: 'README.md',
  kind: 'markdown',
  mimeType: 'text/markdown',
  language: 'markdown',
  encoding: 'utf-8',
  editable: true,
  content: '# Hello',
  image: null,
  revision: 2,
  modifiedAt: '2026-07-19T00:00:00.000Z',
  sizeBytes: 7,
};

const snapshot: FileTreeSnapshot = {
  workspacePath: '/work',
  separator: '/',
  revision: 3,
  root: {
    id: 'root',
    workspacePath: '/work',
    parentPath: null,
    path: '/work',
    name: 'work',
    kind: 'directory',
    modifiedAt: '2026-07-18T00:00:00.000Z',
    sizeBytes: null,
    children: [{
      id: 'readme',
      workspacePath: '/work',
      parentPath: '/work',
      path: '/work/README.md',
      name: 'README.md',
      kind: 'file',
      modifiedAt: document.modifiedAt,
      sizeBytes: document.sizeBytes,
      children: [],
    }],
  },
};

describe('workspace document domain', () => {
  it('classifies Markdown, code, text, images, and unsupported names', () => {
    expect(classifyWorkspaceDocumentName('README.md')).toMatchObject({ kind: 'markdown', editable: true });
    expect(classifyWorkspaceDocumentName('App.tsx')).toMatchObject({
      kind: 'code',
      language: 'typescriptreact',
      mimeType: 'text/typescript',
    });
    expect(classifyWorkspaceDocumentName('workspace.toml')).toMatchObject({ kind: 'code', language: 'toml' });
    expect(classifyWorkspaceDocumentName('notes.txt')).toMatchObject({ kind: 'text', language: 'plaintext' });
    expect(classifyWorkspaceDocumentName('history-search.PNG')).toMatchObject({ kind: 'image', editable: false });
    expect(classifyWorkspaceDocumentName('archive.bin')).toMatchObject({ kind: 'unsupported', editable: false });
  });

  it('keeps runtime-created files editable even when their extension is unknown', () => {
    expect(classifyEditableWorkspaceDocumentName('draft.custom')).toEqual({
      kind: 'text',
      mimeType: 'text/plain',
      language: 'plaintext',
      encoding: 'utf-8',
      editable: true,
    });
  });

  it('calculates UTF-8 byte sizes instead of JavaScript string length', () => {
    expect(workspaceDocumentUtf8Size('NonaCode')).toBe(8);
    expect(workspaceDocumentUtf8Size('你好')).toBe(6);
    expect(workspaceDocumentUtf8Size('🙂')).toBe(4);
  });

  it('clones editable and image documents without shared nested state', () => {
    const clone = cloneWorkspaceDocument(document);
    expect(clone).toEqual(document);
    expect(clone).not.toBe(document);

    const image: WorkspaceDocument = {
      ...document,
      nodeId: 'image',
      path: '/work/history-search.png',
      name: 'history-search.png',
      kind: 'image',
      mimeType: 'image/png',
      language: null,
      encoding: null,
      editable: false,
      content: null,
      image: { src: '/mock/history-search.png', alt: 'History search', width: 1440, height: 900 },
      sizeBytes: 113_198,
    };
    const imageClone = cloneWorkspaceDocument(image);
    expect(imageClone.image).not.toBe(image.image);
    imageClone.image!.alt = 'Changed';
    expect(image.image?.alt).toBe('History search');
  });

  it('validates identity, presentation, content shape, and UTF-8 size', () => {
    expect(workspaceDocumentValidationError(document, {
      workspacePath: '/work',
      nodeId: 'readme',
      path: '/work/README.md',
    })).toBeNull();
    expect(workspaceDocumentValidationError({ ...document, workspacePath: '/other' }, { workspacePath: '/work' }))
      .toMatch(/workspace/i);
    expect(workspaceDocumentValidationError({ ...document, kind: 'code' })).toMatch(/presentation/i);
    expect(workspaceDocumentValidationError({ ...document, sizeBytes: 99 })).toMatch(/UTF-8/i);
    expect(workspaceDocumentValidationError({ ...document, content: null })).toMatch(/UTF-8/i);
  });

  it('validates a detached atomic save result against document and tree metadata', () => {
    const input = saveWorkspaceDocumentInput('/work', 'readme', '/work/README.md', 1, '# Hello');
    const result = { workspacePath: '/work', document, snapshot };
    expect(saveWorkspaceDocumentResultValidationError(result, input)).toBeNull();

    const clone = cloneSaveWorkspaceDocumentResult(result);
    expect(clone).toEqual(result);
    expect(clone.document).not.toBe(document);
    expect(clone.snapshot).not.toBe(snapshot);

    expect(saveWorkspaceDocumentResultValidationError({
      ...result,
      document: { ...document, revision: 3 },
    }, input)).toMatch(/revision/i);
    expect(saveWorkspaceDocumentResultValidationError({
      ...result,
      snapshot: {
        ...snapshot,
        root: { ...snapshot.root, children: [{ ...snapshot.root.children[0], sizeBytes: 99 }] },
      },
    }, input)).toMatch(/metadata/i);
  });
});
