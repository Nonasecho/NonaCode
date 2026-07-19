import {
  cloneFileTreeSnapshot,
  joinFileTreePath,
  sortFileTreeChildren,
  type FileTreeNode,
  type FileTreeNodeKind,
  type FileTreePathSeparator,
  type FileTreeCapabilities,
  type FileTreeSnapshot,
} from '../../domain/fileTree';
import { workspaceDocumentFixtureSizeBytes } from './workspaceDocumentFixtures';

interface FileTreeNodeSeed {
  id: string;
  name: string;
  kind: FileTreeNodeKind;
  modifiedAt?: string;
  sizeBytes?: number;
  children?: readonly FileTreeNodeSeed[];
}

const FIXTURE_TIME = '2026-07-18T00:00:00.000Z';

export const mockFileTreeCapabilities: FileTreeCapabilities = {
  source: 'mock-scenario',
  persistence: 'memory',
  content: 'deferred',
};

export const initialFileTreeFixtures: readonly FileTreeSnapshot[] = [
  createFileTreeFixture('/mock/workspace', '/', 'file-root-default', 'workspace', [
    directory('file-dir-assets', 'assets', [
      documentFile('file-asset-overview', 'history-search.png'),
    ]),
    directory('file-dir-config', 'config', [
      documentFile('file-config-agents', 'agents.json'),
      documentFile('file-config-workspace', 'workspace.toml'),
    ]),
    directory('file-dir-src', 'src', [
      directory('file-dir-app', 'app', [
        documentFile('file-app-shell', 'AppShell.tsx'),
        documentFile('file-app-services', 'createAppServices.ts'),
      ]),
      directory('file-dir-domain', 'domain', [
        documentFile('file-domain-pipeline', 'pipeline.ts'),
        documentFile('file-domain-workspace', 'workspace.ts'),
      ]),
      documentFile('file-src-main', 'main.tsx'),
    ]),
    documentFile('file-root-archive', 'snapshot.bin'),
    documentFile('file-root-notes', 'notes.txt'),
    documentFile('file-root-package', 'package.json'),
    documentFile('file-root-readme', 'README.md'),
  ]),
  createFileTreeFixture(
    '/home/user/projects/posix-project',
    '/',
    'file-root-posix',
    'posix-project',
    [
      directory('file-posix-src', 'src', [
        documentFile('file-posix-index', 'index.ts'),
      ]),
      directory('file-posix-tests', 'tests', [
        documentFile('file-posix-test', 'index.test.ts'),
      ]),
      documentFile('file-posix-readme', 'README.md'),
    ],
  ),
  createFileTreeFixture(
    'D:\\code\\WindowsProject',
    '\\',
    'file-root-windows',
    'WindowsProject',
    [
      directory('file-windows-src', 'src', [
        directory('file-windows-features', 'features', [
          directory('file-windows-workspace', 'workspace-management', [
            directory('file-windows-components', 'components', [
              documentFile(
                'file-windows-long',
                'WorkspaceSelectionAndRecoveryPanelWithLongName.tsx',
              ),
            ]),
          ]),
        ]),
      ]),
      documentFile('file-windows-readme', 'README.md'),
    ],
  ),
  createFileTreeFixture(
    '/home/user/projects/legacy-project',
    '/',
    'file-root-empty',
    'legacy-project',
    [],
  ),
];

export function cloneInitialFileTreeFixtures(): FileTreeSnapshot[] {
  return initialFileTreeFixtures.map(cloneFileTreeSnapshot);
}

export function createRuntimeFileTreeNodeFixture(
  id: string,
  workspacePath: string,
  parentPath: string,
  path: string,
  name: string,
  kind: FileTreeNodeKind,
  modifiedAt: string,
): FileTreeNode {
  return {
    id,
    workspacePath,
    parentPath,
    path,
    name,
    kind,
    modifiedAt,
    sizeBytes: kind === 'file' ? 0 : null,
    children: [],
  };
}

function createFileTreeFixture(
  workspacePath: string,
  separator: FileTreePathSeparator,
  rootId: string,
  rootName: string,
  children: readonly FileTreeNodeSeed[],
): FileTreeSnapshot {
  const root: FileTreeNode = {
    id: rootId,
    workspacePath,
    parentPath: null,
    path: workspacePath,
    name: rootName,
    kind: 'directory',
    modifiedAt: FIXTURE_TIME,
    sizeBytes: null,
    children: children.map((seed) => createNode(seed, workspacePath, workspacePath, separator)),
  };
  sortRecursively(root, separator);
  return { workspacePath, separator, revision: 1, root };
}

function createNode(
  seed: FileTreeNodeSeed,
  workspacePath: string,
  parentPath: string,
  separator: FileTreePathSeparator,
): FileTreeNode {
  const path = joinFileTreePath(parentPath, seed.name, separator);
  return {
    id: seed.id,
    workspacePath,
    parentPath,
    path,
    name: seed.name,
    kind: seed.kind,
    modifiedAt: seed.modifiedAt ?? FIXTURE_TIME,
    sizeBytes: seed.kind === 'file' ? seed.sizeBytes ?? 0 : null,
    children: (seed.children ?? []).map((child) => createNode(child, workspacePath, path, separator)),
  };
}

function sortRecursively(node: FileTreeNode, separator: FileTreePathSeparator): void {
  for (const child of node.children) sortRecursively(child, separator);
  sortFileTreeChildren(node, separator);
}

function directory(
  id: string,
  name: string,
  children: readonly FileTreeNodeSeed[] = [],
): FileTreeNodeSeed {
  return { id, name, kind: 'directory', children };
}

function file(id: string, name: string, sizeBytes: number): FileTreeNodeSeed {
  return { id, name, kind: 'file', sizeBytes };
}

function documentFile(id: string, name: string): FileTreeNodeSeed {
  return file(id, name, workspaceDocumentFixtureSizeBytes(id));
}
