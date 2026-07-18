import type { ChatMessage, ChatTranscriptPage } from '../../domain/chatTranscript';

export const chatMessageFixture: ChatMessage[] = [
  message('message-architecture-user-1', '/mock/workspace', 'conversation-architecture', 'user', '请解释项目架构和 typed adapter 边界。', '2026-07-17T08:00:00.000Z', 1),
  message('message-architecture-assistant-2', '/mock/workspace', 'conversation-architecture', 'assistant', 'Typed adapter 会隔离 UI 与 transport 数据。', '2026-07-17T08:00:10.000Z', 2),
  message('message-architecture-user-3', '/mock/workspace', 'conversation-architecture', 'user', 'workspace adapter 和 pipeline adapter 应该如何拆分？', '2026-07-17T08:01:00.000Z', 3),
  message('message-architecture-assistant-4', '/mock/workspace', 'conversation-architecture', 'assistant', '两个 adapter 共享 domain contract，但 controller 分别处理竞态。', '2026-07-17T08:01:10.000Z', 4),
  message('message-architecture-user-5', '/mock/workspace', 'conversation-architecture', 'user', '把边界整理成一份可执行的说明，并给出最小代码示例。', '2026-07-17T08:02:00.000Z', 5),
  message(
    'message-architecture-assistant-6',
    '/mock/workspace',
    'conversation-architecture',
    'assistant',
    `## 边界清单

| 层 | 职责 | 不应知道 |
| --- | --- | --- |
| UI | 展示与交互 | transport 字段 |
| Contract | domain 输入输出 | 具体运行时 |
| Service | 数据获取与验证 | React 状态 |

- [x] domain 使用 camelCase
- [x] controller 丢弃迟到结果
- [ ] 真实 transport 留给后续任务

\`\`\`typescript
export interface TranscriptService {
  listMessages(input: TranscriptInput): Promise<TranscriptPage>;
}
\`\`\`

更多背景可查看 [React Markdown 文档](https://github.com/remarkjs/react-markdown)。`,
    '2026-07-17T08:02:10.000Z',
    6,
  ),
  message('message-architecture-user-7', '/mock/workspace', 'conversation-architecture', 'user', '用公式说明分页窗口如何保持稳定。', '2026-07-17T08:03:00.000Z', 7),
  message(
    'message-architecture-assistant-8',
    '/mock/workspace',
    'conversation-architecture',
    'assistant',
    `设消息总数为 $n$，页大小为 $k$，当前窗口起点为 $s$。

$$
s = \\max(0, n-k), \\qquad W = [s,n)
$$

加载旧页时使用上一个 $s$ 作为新的排他终点，因此两个窗口不会重叠。`,
    '2026-07-17T08:03:10.000Z',
    8,
  ),
  message('message-architecture-user-9', '/mock/workspace', 'conversation-architecture', 'user', '再画一张从 fixture 到界面的数据流图。', '2026-07-17T08:04:00.000Z', 9),
  message(
    'message-architecture-assistant-10',
    '/mock/workspace',
    'conversation-architecture',
    'assistant',
    `\`\`\`mermaid
flowchart LR
  F[Typed fixture] --> S[Mock service]
  S --> C[Controller]
  C --> P[Transcript panel]
  P --> R[Rich renderer]
\`\`\``,
    '2026-07-17T08:04:10.000Z',
    10,
  ),
  message('message-architecture-user-11', '/mock/workspace', 'conversation-architecture', 'user', '最后附上当前桌面状态，便于对照界面。', '2026-07-17T08:05:00.000Z', 11),
  message(
    'message-architecture-assistant-12',
    '/mock/workspace',
    'conversation-architecture',
    'assistant',
    `这是 C02 的确定性桌面截图：

![NonaCode 历史搜索界面](/mock/history-search.png)

不安全链接保持不可点击：[blocked](javascript:alert('blocked'))。`,
    '2026-07-17T08:05:10.000Z',
    12,
  ),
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

export function createChatTranscriptPageFixture(
  workspacePath: string,
  conversationId: string,
  items: readonly ChatMessage[],
  olderCursor: string | null,
  total: number,
): ChatTranscriptPage {
  return {
    workspacePath,
    conversationId,
    items: items.map(cloneChatMessage),
    olderCursor,
    total,
  };
}

function cloneChatMessage(value: ChatMessage): ChatMessage {
  return { ...value };
}

function message(
  id: string,
  workspacePath: string,
  conversationId: string,
  role: ChatMessage['role'],
  content: string,
  createdAt: string,
  sequence: number,
): ChatMessage {
  return { id, workspacePath, conversationId, role, content, createdAt, sequence };
}
