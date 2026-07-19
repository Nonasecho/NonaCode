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
      file('file-asset-overview', 'product-overview.png', 245_760),
    ]),
    directory('file-dir-config', 'config', [
      file('file-config-agents', 'agents.json', 2_184),
      file('file-config-workspace', 'workspace.toml', 947),
    ]),
    directory('file-dir-src', 'src', [
      directory('file-dir-app', 'app', [
        file('file-app-shell', 'AppShell.tsx', 31_744),
        file('file-app-services', 'createAppServices.ts', 6_842),
      ]),
      directory('file-dir-domain', 'domain', [
        file('file-domain-pipeline', 'pipeline.ts', 8_624),
        file('file-domain-workspace', 'workspace.ts', 3_216),
      ]),
      file('file-src-main', 'main.tsx', 1_392),
    ]),
    file('file-root-readme', 'README.md', 4_096),
    file('file-root-package', 'package.json', 2_731),
  ]),
  createFileTreeFixture(
    '/home/user/projects/posix-project',
    '/',
    'file-root-posix',
    'posix-project',
    [
      directory('file-posix-src', 'src', [
        file('file-posix-index', 'index.ts', 1_024),
      ]),
      directory('file-posix-tests', 'tests', [
        file('file-posix-test', 'index.test.ts', 2_048),
      ]),
      file('file-posix-readme', 'README.md', 768),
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
              file(
                'file-windows-long',
                'WorkspaceSelectionAndRecoveryPanelWithLongName.tsx',
                18_432,
              ),
            ]),
          ]),
        ]),
      ]),
      file('file-windows-readme', 'README.md', 1_536),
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
