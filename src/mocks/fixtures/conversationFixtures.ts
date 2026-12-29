import type {
  ConversationGitBinding,
  ConversationPage,
  ConversationSummary,
} from '../../domain/conversation';

export interface ConversationWorkspaceFixture {
  workspacePath: string;
  activeConversationId: string | null;
  conversations: ConversationSummary[];
}

export interface ConversationStoreFixture {
  activeConversationId: string | null;
  conversations: ConversationSummary[];
}

export const DEFAULT_CONVERSATION_TITLE = '新建会话';
export const DEFAULT_CONVERSATION_PREVIEW = '从这里开始新的工作记录';

export const initialConversationCatalogFixture: ConversationWorkspaceFixture[] = [
  {
    workspacePath: '/mock/workspace',
    activeConversationId: 'conversation-architecture',
    conversations: [
      {
        id: 'conversation-architecture',
        workspacePath: '/mock/workspace',
        title: 'Project Architecture Overview',
        preview: '梳理当前模块边界与后续拆分顺序',
        createdAt: '2026-07-17T08:00:00.000Z',
        updatedAt: '2026-07-18T00:00:00.000Z',
        pinned: true,
        unreadCount: 0,
        shareState: 'private',
      },
      {
        id: 'conversation-untracked-file',
        workspacePath: '/mock/workspace',
        title: '为什么还有个未跟踪的文件',
        preview: '检查工作区状态并定位生成来源',
        createdAt: '2026-07-17T09:00:00.000Z',
        updatedAt: '2026-07-17T23:20:00.000Z',
        pinned: false,
        unreadCount: 2,
        shareState: 'shared',
      },
      {
        id: 'conversation-pipeline',
        workspacePath: '/mock/workspace',
        title: 'Pipeline Ledger adapter follow-up',
        preview: '复核 typed mapper 与 workspace 竞态保护',
        createdAt: '2026-07-17T10:00:00.000Z',
        updatedAt: '2026-07-17T22:10:00.000Z',
        pinned: false,
        unreadCount: 0,
        shareState: 'private',
      },
      {
        id: 'conversation-test-gate',
        workspacePath: '/mock/workspace',
        title: '前端测试门禁与 hardcoding baseline',
        preview: '确认现有规则没有新增或过期条目',
        createdAt: '2026-07-16T14:00:00.000Z',
        updatedAt: '2026-07-17T18:30:00.000Z',
        pinned: false,
        unreadCount: 0,
        shareState: 'private',
      },
      {
        id: 'conversation-long-title',
        workspacePath: '/mock/workspace',
        title: '一次很长的会话标题用于验证侧栏动态文本不会挤压菜单和状态图标',
        preview: '长标题仍应保持稳定行高与可访问名称',
        createdAt: '2026-07-16T08:00:00.000Z',
        updatedAt: '2026-07-17T12:00:00.000Z',
        pinned: false,
        unreadCount: 1,
        shareState: 'private',
      },
    ],
  },
  {
    workspacePath: '/home/user/projects/posix-project',
    activeConversationId: 'conversation-posix-notes',
    conversations: [
      {
        id: 'conversation-posix-notes',
        workspacePath: '/home/user/projects/posix-project',
        title: 'POSIX workspace notes',
        preview: '该目录拥有独立的会话状态',
        createdAt: '2026-07-16T10:00:00.000Z',
        updatedAt: '2026-07-17T19:00:00.000Z',
        pinned: false,
        unreadCount: 0,
        shareState: 'private',
      },
    ],
  },
  {
    workspacePath: 'D:\\code\\WindowsProject',
    activeConversationId: null,
    conversations: [],
  },
];

export function createConversationStoreFixture(
  activeConversationId: string | null,
  conversations: readonly ConversationSummary[],
): ConversationStoreFixture {
  return {
    activeConversationId,
    conversations: conversations.map((conversation) => ({ ...conversation })),
  };
}

export function createEmptyConversationStoreFixture(): ConversationStoreFixture {
  return createConversationStoreFixture(null, []);
}

export function createConversationPageFixture(
  workspacePath: string,
  items: readonly ConversationSummary[],
  activeConversationId: string | null,
  nextCursor: string | null,
  total: number,
): ConversationPage {
  return {
    workspacePath,
    items: items.map((conversation) => ({ ...conversation })),
    activeConversationId,
    nextCursor,
    total,
  };
}

export function createConversationFixture(
  id: string,
  workspacePath: string,
  title: string,
  now: string,
  preview: string = DEFAULT_CONVERSATION_PREVIEW,
): ConversationSummary {
  return {
    id,
    workspacePath,
    title,
    preview,
    createdAt: now,
    updatedAt: now,
    pinned: false,
    unreadCount: 0,
    shareState: 'private',
  };
}

export function createLocalGitBindingFixture(
  workspacePath: string,
  conversationId: string,
): ConversationGitBinding {
  return {
    conversationId,
    workspacePath,
    gitAvailable: true,
    mode: 'local',
    activePath: workspacePath,
    worktreePath: null,
    branchName: 'main',
    baseBranch: null,
    dirtyCount: 0,
    existsOnDisk: true,
    updatedAt: null,
  };
}

export function createWorktreeGitBindingFixture(
  workspacePath: string,
  conversationId: string,
  worktreePath: string,
  branchName: string,
  nowIso: string,
): ConversationGitBinding {
  return {
    conversationId,
    workspacePath,
    gitAvailable: true,
    mode: 'worktree',
    activePath: worktreePath,
    worktreePath,
    branchName,
    baseBranch: 'main',
    dirtyCount: 0,
    existsOnDisk: true,
    updatedAt: nowIso,
  };
}

