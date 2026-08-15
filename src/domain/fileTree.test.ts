import { describe, expect, it } from 'vitest';
import {
  cloneFileTreeSnapshot,
  compareFileTreeNodes,
  fileTreeBaseName,
  fileTreeNameValidationError,
  fileTreeParentPath,
  fileTreeSiblingKey,
  fileTreeSnapshotValidationError,
  findFileTreeNode,
  joinFileTreePath,
  resolveWorkspaceFilePath,
  type FileTreeNode,
  type FileTreeSnapshot,
} from './fileTree';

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
    modifiedAt: '2026-07-19T00:00:00.000Z',
    sizeBytes: null,
    children: [
      node('dir', '/work', '/work/src', 'src', 'directory'),
      node('file', '/work', '/work/README.md', 'README.md', 'file', 12),
    ],
  },
};

describe('file tree domain', () => {
  it('joins, splits, and derives POSIX and Windows paths without host assumptions', () => {
    expect(joinFileTreePath('/work/src', 'App.tsx', '/')).toBe('/work/src/App.tsx');
    expect(fileTreeBaseName('/work/src/App.tsx', '/')).toBe('App.tsx');
    expect(fileTreeParentPath('/work/src/App.tsx', '/')).toBe('/work/src');
    expect(fileTreeParentPath('/work', '/')).toBe('/');

    expect(joinFileTreePath('D:\\code\\App', 'src', '\\')).toBe('D:\\code\\App\\src');
    expect(fileTreeBaseName('D:\\code\\App\\src', '\\')).toBe('src');
    expect(fileTreeParentPath('D:\\code\\App\\src', '\\')).toBe('D:\\code\\App');
    expect(fileTreeParentPath('D:\\', '\\')).toBeNull();
  });

  it('resolves multi-segment workspace-relative paths onto the file-tree root', () => {
    expect(resolveWorkspaceFilePath('C:\\project', 'src/main.ts', '\\')).toBe('C:\\project\\src\\main.ts');
    expect(resolveWorkspaceFilePath('E:/repo/', 'a/b/c.txt', '/')).toBe('E:/repo/a/b/c.txt');
    // Empty relative path collapses onto the trimmed root.
    expect(resolveWorkspaceFilePath('C:\\project\\', '', '\\')).toBe('C:\\project');
  });


  it.each(['', '  ', '.', '..', 'src/app', 'src\\app', 'D:temp'])('rejects invalid single-segment names: %s', (name) => {
    expect(fileTreeNameValidationError(name, '\\')).not.toBeNull();
  });

  it('uses case-sensitive POSIX and case-insensitive Windows sibling keys', () => {
    expect(fileTreeSiblingKey('Readme.md', '/')).not.toBe(fileTreeSiblingKey('README.md', '/'));
    expect(fileTreeSiblingKey('Readme.md', '\\')).toBe(fileTreeSiblingKey('README.md', '\\'));
  });

  it('orders directories before files and then by stable path-style name', () => {
    const file = node('file', '/work', '/work/a.txt', 'a.txt', 'file', 1);
    const directory = node('directory', '/work', '/work/z', 'z', 'directory');
    expect([file, directory].sort((left, right) => compareFileTreeNodes(left, right, '/'))).toEqual([
      directory,
      file,
    ]);
  });

  it('clones nested snapshots and finds nodes without sharing mutation', () => {
    const clone = cloneFileTreeSnapshot(snapshot);
    expect(clone).toEqual(snapshot);
    expect(clone.root).not.toBe(snapshot.root);
    clone.root.children[0].name = 'changed';
    expect(findFileTreeNode(snapshot.root, '/work/src')?.name).toBe('src');
  });

  it('validates workspace ownership, parent paths, uniqueness, files, and ordering', () => {
    expect(fileTreeSnapshotValidationError(snapshot, '/work')).toBeNull();
    expect(fileTreeSnapshotValidationError({ ...snapshot, workspacePath: '/other' }, '/work')).toMatch(/workspace/);

    const duplicate = cloneFileTreeSnapshot(snapshot);
    duplicate.root.children[1].id = duplicate.root.children[0].id;
    expect(fileTreeSnapshotValidationError(duplicate)).toMatch(/IDs/);

    const badParent = cloneFileTreeSnapshot(snapshot);
    badParent.root.children[0].parentPath = '/other';
    expect(fileTreeSnapshotValidationError(badParent)).toMatch(/parent/);

    const childOnFile = cloneFileTreeSnapshot(snapshot);
    childOnFile.root.children[1].children.push(node('nested', '/work', '/work/README.md/nested', 'nested', 'file', 1));
    expect(fileTreeSnapshotValidationError(childOnFile)).toMatch(/cannot have children/);

    const reversed = cloneFileTreeSnapshot(snapshot);
    reversed.root.children.reverse();
    expect(fileTreeSnapshotValidationError(reversed)).toMatch(/ordering/);
  });
});

function node(
  id: string,
  workspacePath: string,
  path: string,
  name: string,
  kind: FileTreeNode['kind'],
  sizeBytes: number | null = null,
): FileTreeNode {
  return {
    id,
    workspacePath,
    parentPath: fileTreeParentPath(path, workspacePath.includes('\\') ? '\\' : '/'),
    path,
    name,
    kind,
    modifiedAt: '2026-07-19T00:00:00.000Z',
    sizeBytes: kind === 'file' ? sizeBytes ?? 0 : null,
    children: [],
  };
}
