import type {
  HistoryMessage,
  HistoryMessageSegment,
  HistorySearchPage,
  HistorySearchResult,
  HistorySearchSnippet,
} from '../../domain/historySearch';
import { initialConversationCatalogFixture } from './conversationFixtures';

export const historyMessageFixture: HistoryMessage[] = [
  message('message-architecture-user-1', '/mock/workspace', 'conversation-architecture', 'user', '请解释项目架构和 typed adapter 边界。', '2026-07-17T08:00:00.000Z', 1),
  message('message-architecture-assistant-2', '/mock/workspace', 'conversation-architecture', 'assistant', 'Typed adapter 会隔离 UI 与 transport 数据。', '2026-07-17T08:00:10.000Z', 2),
  message('message-architecture-user-3', '/mock/workspace', 'conversation-architecture', 'user', 'workspace adapter 和 pipeline adapter 应该如何拆分？', '2026-07-17T08:01:00.000Z', 3),
  message('message-architecture-assistant-4', '/mock/workspace', 'conversation-architecture', 'assistant', '两个 adapter 共享 domain contract，但 controller 分别处理竞态。', '2026-07-17T08:01:10.000Z', 4),
  message('message-untracked-user-1', '/mock/workspace', 'conversation-untracked-file', 'user', '为什么还有个未跟踪的文件？', '2026-07-17T09:00:00.000Z', 1),
  message('message-untracked-assistant-2', '/mock/workspace', 'conversation-untracked-file', 'assistant', '可以先检查 git status 和生成目录。', '2026-07-17T09:00:10.000Z', 2),
  message('message-untracked-user-3', '/mock/workspace', 'conversation-untracked-file', 'user', '请确认这个文件不是 adapter 生成的。', '2026-07-17T09:01:00.000Z', 3),
  message('message-pipeline-user-1', '/mock/workspace', 'conversation-pipeline', 'user', '复核 pipeline adapter 的 snake_case mapper。', '2026-07-17T10:00:00.000Z', 1),
  message('message-pipeline-assistant-2', '/mock/workspace', 'conversation-pipeline', 'assistant', 'Pipeline adapter 映射已覆盖非法 enum。', '2026-07-17T10:00:10.000Z', 2),
  message('message-pipeline-user-3', '/mock/workspace', 'conversation-pipeline', 'user', 'adapter 创建流程失败时应该停止后续 command。', '2026-07-17T10:01:00.000Z', 3),
  message('message-tests-user-1', '/mock/workspace', 'conversation-test-gate', 'user', 'hardcoding guard 和 adapter 测试都通过了吗？', '2026-07-16T14:00:00.000Z', 1),
  message('message-tests-assistant-2', '/mock/workspace', 'conversation-test-gate', 'assistant', '当前 baseline 没有新增 adapter finding。', '2026-07-16T14:00:10.000Z', 2),
  message('message-long-user-1', '/mock/workspace', 'conversation-long-title', 'user', '这个很长的标题也要能通过历史搜索定位。', '2026-07-16T08:00:00.000Z', 1),
  message('message-posix-user-1', '/home/user/projects/posix-project', 'conversation-posix-notes', 'user', 'POSIX workspace 的 adapter 记录必须隔离。', '2026-07-16T10:00:00.000Z', 1),
  message('message-posix-assistant-2', '/home/user/projects/posix-project', 'conversation-posix-notes', 'assistant', '不会返回其他 workspace 的结果。', '2026-07-16T10:00:10.000Z', 2),
];

export function conversationTitleFixture(conversationId: string): string {
  for (const workspace of initialConversationCatalogFixture) {
    const conversation = workspace.conversations.find((item) => item.id === conversationId);
    if (conversation) {
      return conversation.title;
    }
  }
  return conversationId;
}

export function createHistorySearchResultFixture(
  messageValue: HistoryMessage,
  snippet: HistorySearchSnippet,
): HistorySearchResult {
  return {
    messageId: messageValue.id,
    conversationId: messageValue.conversationId,
    conversationTitle: conversationTitleFixture(messageValue.conversationId),
    role: 'user',
    createdAt: messageValue.createdAt,
    snippet: { ...snippet },
    locator: {
      conversationId: messageValue.conversationId,
      messageId: messageValue.id,
      sequence: messageValue.sequence,
    },
  };
}

export function createHistorySearchPageFixture(
  workspacePath: string,
  query: string,
  conversationId: string | null,
  items: readonly HistorySearchResult[],
  nextCursor: string | null,
  total: number,
): HistorySearchPage {
  return {
    workspacePath,
    query,
    conversationId,
    items: items.map(cloneSearchResult),
    nextCursor,
    total,
  };
}

export function createHistoryMessageSegmentFixture(
  workspacePath: string,
  conversationId: string,
  targetMessageId: string,
  messages: readonly HistoryMessage[],
): HistoryMessageSegment {
  return {
    workspacePath,
    conversationId,
    conversationTitle: conversationTitleFixture(conversationId),
    targetMessageId,
    messages: messages.map((item) => ({ ...item })),
  };
}

function message(
  id: string,
  workspacePath: string,
  conversationId: string,
  role: HistoryMessage['role'],
  content: string,
  createdAt: string,
  sequence: number,
): HistoryMessage {
  return { id, workspacePath, conversationId, role, content, createdAt, sequence };
}

function cloneSearchResult(result: HistorySearchResult): HistorySearchResult {
  return {
    ...result,
    snippet: { ...result.snippet },
    locator: { ...result.locator },
  };
}
