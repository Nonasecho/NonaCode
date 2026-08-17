import type {
  GitChangeStatus,
  GitReviewCapabilities,
  ScmCapabilities,
} from '../../domain/workspaceGit';

export interface GitFileRecordFixture {
  nodeId: string;
  path: string;
  binary: boolean;
  content: string | null;
  sizeBytes: number;
}

export type GitBaselineOverrideFixture =
  | {
      action: 'remove';
      nodeId: string;
    }
  | {
      action: 'upsert';
      nodeId: string;
      path?: string;
      binary?: boolean;
      content?: string | null;
      sizeBytes?: number;
    }
  | {
      action: 'add';
      record: GitFileRecordFixture;
    };

export interface GitBranchFixture {
  name: string;
  current: boolean;
  upstream: string | null;
  ahead: number;
  behind: number;
  headCommit: string;
}

export interface GitCommitChangeFixture {
  id: string;
  nodeId: string | null;
  status: Exclude<GitChangeStatus, 'untracked' | 'conflicted'>;
  oldPath: string | null;
  path: string;
  binary: boolean;
  beforeContent: string | null;
  afterContent: string | null;
  beforeSizeBytes: number;
  afterSizeBytes: number;
}

export interface GitCommitFixture {
  hash: string;
  parentHashes: string[];
  branchName: string;
  authorName: string;
  authoredAt: string;
  subject: string;
  changes: GitCommitChangeFixture[];
}

export interface GitRepositoryFixture {
  workspacePath: string;
  repository: boolean;
  currentBranch: string | null;
  branches: GitBranchFixture[];
  headOverrides: GitBaselineOverrideFixture[];
  indexOverrides: GitBaselineOverrideFixture[];
  conflictNodeIds: string[];
  commits: GitCommitFixture[];
}

const DEFAULT_WORKSPACE = '/mock/workspace';
const POSIX_WORKSPACE = '/home/user/projects/posix-project';
const WINDOWS_WORKSPACE = 'D:\\code\\WindowsProject';
const LEGACY_WORKSPACE = '/home/user/projects/legacy-project';

const DEFAULT_README_HEAD = [
  '# NonaCode Mock Workspace',
  '',
  'This workspace demonstrates typed Mock product surfaces.',
  '',
  '- [x] Workspace catalog',
  '- [ ] File editor',
  '',
].join('\n');

const DEFAULT_README_INDEX = [
  '# NonaCode Mock Workspace',
  '',
  'This workspace demonstrates the shared **strict Markdown** preview.',
  '',
  '- [x] Workspace-scoped file tree',
  '- [ ] Explicit document save',
  '',
].join('\n');

const DEFAULT_AGENTS_HEAD = [
  '{',
  '  "defaultModel": "gpt-5",',
  '  "reviewMode": "strict",',
  '  "maxParallelAgents": 1',
  '}',
  '',
].join('\n');

const DEFAULT_AGENTS_INDEX = [
  '{',
  '  "defaultModel": "gpt-5",',
  '  "reviewMode": "strict",',
  '  "maxParallelAgents": 2',
  '}',
  '',
].join('\n');

const DELETED_CHANGELOG = [
  '# Changelog',
  '',
  '- Added deterministic workspace fixtures.',
  '- Added typed adapter boundaries.',
  '',
].join('\n');

const WINDOWS_HEAD_SOURCE = [
  "export const workspaceRecoveryDescription = 'Short recovery copy before the long-path review update.';",
  '',
  'export function recoverWorkspace(path: string) {',
  '  return { path, recovered: false };',
  '}',
  '',
].join('\n');

export const mockScmCapabilities: ScmCapabilities = {
  source: 'mock-scenario',
  access: 'read-write',
  persistence: 'memory',
};

export const mockGitReviewCapabilities: GitReviewCapabilities = {
  source: 'mock-scenario',
  reviewState: 'memory',
  comments: 'deferred',
};

export const initialGitRepositoryFixtures: readonly GitRepositoryFixture[] = [
  {
    workspacePath: DEFAULT_WORKSPACE,
    repository: true,
    currentBranch: 'feature/workspace-review',
    branches: [
      branch('feature/workspace-review', true, 'origin/feature/workspace-review', 3, 1, 'f4c3b2a1908d7766554433221100ffeeddccbbaa'),
      branch('main', false, 'origin/main', 0, 0, '9e82d74433aabbccddeeff001122334455667788'),
      branch('release/0.1', false, 'origin/release/0.1', 1, 0, '61ad0844aabbccddeeff00112233445566778899'),
    ],
    headOverrides: [
      upsert('file-root-readme', { content: DEFAULT_README_HEAD }),
      upsert('file-config-agents', { content: DEFAULT_AGENTS_HEAD }),
      upsert('file-asset-overview', { path: '/mock/workspace/assets/workspace-overview.png' }),
      remove('file-root-archive'),
      add(textRecord('git-deleted-changelog', '/mock/workspace/CHANGELOG.md', DELETED_CHANGELOG)),
    ],
    indexOverrides: [
      upsert('file-root-readme', { content: DEFAULT_README_INDEX }),
      upsert('file-config-agents', { content: DEFAULT_AGENTS_INDEX }),
      remove('file-root-archive'),
      add(textRecord('git-deleted-changelog', '/mock/workspace/CHANGELOG.md', DELETED_CHANGELOG)),
    ],
    conflictNodeIds: ['file-config-agents'],
    commits: [
      commit(
        'f4c3b2a1908d7766554433221100ffeeddccbbaa',
        ['c2b4e61e55aa66bb77cc88dd99ee001122334455'],
        'feature/workspace-review',
        '林墨',
        '2026-07-18T16:20:00.000Z',
        'Add workspace review shell',
        [
          textCommitChange(
            'commit-f4c3-app-shell',
            'file-app-shell',
            'modified',
            null,
            '/mock/workspace/src/app/AppShell.tsx',
            "export function AppShell() {\n  return <main>NonaCode</main>;\n}\n",
            "export function AppShell() {\n  return <main data-view=\"workbench\">NonaCode</main>;\n}\n",
          ),
          textCommitChange(
            'commit-f4c3-review-notes',
            'git-history-review-notes',
            'added',
            null,
            '/mock/workspace/docs/review-notes.md',
            null,
            '# Review notes\n\n- Inspect every changed file.\n',
          ),
        ],
      ),
      commit(
        'c2b4e61e55aa66bb77cc88dd99ee001122334455',
        ['9e82d74433aabbccddeeff001122334455667788'],
        'feature/workspace-review',
        'Avery Chen',
        '2026-07-18T12:05:00.000Z',
        'Seed deterministic workspace documents',
        [
          textCommitChange(
            'commit-c2b4-readme',
            'file-root-readme',
            'modified',
            null,
            '/mock/workspace/README.md',
            '# NonaCode\n',
            DEFAULT_README_HEAD,
          ),
        ],
      ),
      commit(
        '9e82d74433aabbccddeeff001122334455667788',
        ['72a9f1002233445566778899aabbccddeeff0011'],
        'main',
        'Nora Sun',
        '2026-07-17T18:30:00.000Z',
        'Establish typed workspace boundaries',
        [
          textCommitChange(
            'commit-9e82-workspace',
            'file-domain-workspace',
            'added',
            null,
            '/mock/workspace/src/domain/workspace.ts',
            null,
            "export type WorkspaceStatus = 'available' | 'missing';\n",
          ),
        ],
      ),
      commit(
        '61ad0844aabbccddeeff00112233445566778899',
        ['9e82d74433aabbccddeeff001122334455667788'],
        'release/0.1',
        'Mina Park',
        '2026-07-18T08:10:00.000Z',
        'Prepare 0.1 release notes',
        [
          textCommitChange(
            'commit-61ad-release',
            'git-history-release-notes',
            'added',
            null,
            '/mock/workspace/RELEASE.md',
            null,
            '# 0.1\n\nInitial deterministic Mock release.\n',
          ),
        ],
      ),
    ],
  },
  {
    workspacePath: POSIX_WORKSPACE,
    repository: true,
    currentBranch: 'main',
    branches: [
      branch('main', true, 'origin/main', 0, 0, 'aa1133557799bbddeeff0022446688aaccee0011'),
      branch('docs/update', false, 'origin/docs/update', 1, 0, 'bb22446688aaccee001133557799bbddeeff0022'),
    ],
    headOverrides: [],
    indexOverrides: [],
    conflictNodeIds: [],
    commits: [
      commit(
        'aa1133557799bbddeeff0022446688aaccee0011',
        ['883311557799bbddeeff0022446688aaccee0044'],
        'main',
        'Jordan Lee',
        '2026-07-18T10:00:00.000Z',
        'Keep POSIX workspace green',
        [
          textCommitChange(
            'commit-aa11-index',
            'file-posix-index',
            'modified',
            null,
            '/home/user/projects/posix-project/src/index.ts',
            'export const greeting = "Hello";\n',
            'export function greet(name: string): string {\n  return "Hello, " + name;\n}\n',
          ),
        ],
      ),
      commit(
        'bb22446688aaccee001133557799bbddeeff0022',
        ['aa1133557799bbddeeff0022446688aaccee0011'],
        'docs/update',
        'Jordan Lee',
        '2026-07-18T11:40:00.000Z',
        'Clarify POSIX fixture purpose',
        [
          textCommitChange(
            'commit-bb22-readme',
            'file-posix-readme',
            'modified',
            null,
            '/home/user/projects/posix-project/README.md',
            '# POSIX Project\n',
            '# POSIX Project\n\nDeterministic slash-path fixture.\n',
          ),
        ],
      ),
    ],
  },
  {
    workspacePath: WINDOWS_WORKSPACE,
    repository: true,
    currentBranch: 'feature/windows-recovery',
    branches: [
      branch('feature/windows-recovery', true, 'origin/feature/windows-recovery', 2, 0, 'cc33557799bbddeeff001122446688aaccee0033'),
      branch('main', false, 'origin/main', 0, 2, 'dd446688aaccee00112233557799bbddeeff0044'),
    ],
    headOverrides: [
      upsert('file-windows-long', { content: WINDOWS_HEAD_SOURCE }),
    ],
    indexOverrides: [
      upsert('file-windows-long', { content: WINDOWS_HEAD_SOURCE }),
    ],
    conflictNodeIds: [],
    commits: [
      commit(
        'cc33557799bbddeeff001122446688aaccee0033',
        ['dd446688aaccee00112233557799bbddeeff0044'],
        'feature/windows-recovery',
        '王晴',
        '2026-07-18T15:15:00.000Z',
        'Add Windows recovery panel',
        [
          textCommitChange(
            'commit-cc33-windows',
            'file-windows-long',
            'modified',
            null,
            'D:\\code\\WindowsProject\\src\\features\\workspace-management\\components\\WorkspaceSelectionAndRecoveryPanelWithLongName.tsx',
            WINDOWS_HEAD_SOURCE,
            "export const recovery = 'Windows workspace recovery';\n",
          ),
        ],
      ),
      commit(
        'dd446688aaccee00112233557799bbddeeff0044',
        [],
        'main',
        '王晴',
        '2026-07-17T14:00:00.000Z',
        'Initialize Windows workspace',
        [
          textCommitChange(
            'commit-dd44-readme',
            'file-windows-readme',
            'added',
            null,
            'D:\\code\\WindowsProject\\README.md',
            null,
            '# Windows Project\n',
          ),
        ],
      ),
    ],
  },
  {
    workspacePath: LEGACY_WORKSPACE,
    repository: false,
    currentBranch: null,
    branches: [],
    headOverrides: [],
    indexOverrides: [],
    conflictNodeIds: [],
    commits: [],
  },
];

export function cloneInitialGitRepositoryFixtures(): GitRepositoryFixture[] {
  return initialGitRepositoryFixtures.map(cloneGitRepositoryFixture);
}

export function cloneGitRepositoryFixture(fixture: GitRepositoryFixture): GitRepositoryFixture {
  return {
    ...fixture,
    branches: fixture.branches.map((branchFixture) => ({ ...branchFixture })),
    headOverrides: fixture.headOverrides.map(cloneOverride),
    indexOverrides: fixture.indexOverrides.map(cloneOverride),
    conflictNodeIds: [...fixture.conflictNodeIds],
    commits: fixture.commits.map((commitFixture) => ({
      ...commitFixture,
      parentHashes: [...commitFixture.parentHashes],
      changes: commitFixture.changes.map((change) => ({ ...change })),
    })),
  };
}

function branch(
  name: string,
  current: boolean,
  upstream: string | null,
  ahead: number,
  behind: number,
  headCommit: string,
): GitBranchFixture {
  return { name, current, upstream, ahead, behind, headCommit };
}

function commit(
  hash: string,
  parentHashes: string[],
  branchName: string,
  authorName: string,
  authoredAt: string,
  subject: string,
  changes: GitCommitChangeFixture[],
): GitCommitFixture {
  return { hash, parentHashes, branchName, authorName, authoredAt, subject, changes };
}

function textCommitChange(
  id: string,
  nodeId: string | null,
  status: GitCommitChangeFixture['status'],
  oldPath: string | null,
  path: string,
  beforeContent: string | null,
  afterContent: string | null,
): GitCommitChangeFixture {
  return {
    id,
    nodeId,
    status,
    oldPath,
    path,
    binary: false,
    beforeContent,
    afterContent,
    beforeSizeBytes: beforeContent === null ? 0 : new TextEncoder().encode(beforeContent).byteLength,
    afterSizeBytes: afterContent === null ? 0 : new TextEncoder().encode(afterContent).byteLength,
  };
}

function upsert(
  nodeId: string,
  override: Omit<Extract<GitBaselineOverrideFixture, { action: 'upsert' }>, 'action' | 'nodeId'>,
): GitBaselineOverrideFixture {
  return { action: 'upsert', nodeId, ...override };
}

function remove(nodeId: string): GitBaselineOverrideFixture {
  return { action: 'remove', nodeId };
}

function add(record: GitFileRecordFixture): GitBaselineOverrideFixture {
  return { action: 'add', record };
}

function textRecord(nodeId: string, path: string, content: string): GitFileRecordFixture {
  return {
    nodeId,
    path,
    binary: false,
    content,
    sizeBytes: new TextEncoder().encode(content).byteLength,
  };
}

function cloneOverride(override: GitBaselineOverrideFixture): GitBaselineOverrideFixture {
  return override.action === 'add'
    ? { action: 'add', record: { ...override.record } }
    : { ...override };
}
