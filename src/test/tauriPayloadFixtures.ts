import type { HealthStatusIpcDto } from '../adapters/tauri/ipc/health';
import type {
  ConversationDeleteResultIpcDto,
  ConversationPageIpcDto,
  ConversationSummaryIpcDto,
} from '../adapters/tauri/ipc/conversation';
import type {
  PipelineDetailIpcDto,
  PipelineLifecycleMutationResultIpcDto,
  PipelineLifecycleSnapshotIpcDto,
  PipelineSummaryIpcDto,
} from '../adapters/tauri/ipc/pipeline';
import type { WorkspaceCatalogIpcDto } from '../adapters/tauri/ipc/workspace';
import type {
  ChatMessageIpcDto,
  ChatTranscriptPageIpcDto,
} from '../adapters/tauri/ipc/chatTranscript';
import type {
  HistorySearchPageDto,
  HistoryMessageSegmentDto,
} from '../adapters/tauri/ipc/historySearch';
import type { FileTreeMutationResultIpcDto, FileTreeSnapshotIpcDto } from '../adapters/tauri/ipc/fileTree';
import type {
  SaveWorkspaceDocumentResultIpcDto,
  WorkspaceDocumentIpcDto,
} from '../adapters/tauri/ipc/workspaceDocument';
import type {
  GitHistorySnapshotIpcDto,
  ScmWorkspaceSnapshotIpcDto,
} from '../adapters/tauri/ipc/scm';
import type {
  GitFileDiffIpcDto,
  GitReviewStateIpcDto,
} from '../adapters/tauri/ipc/gitReview';
import type {
  ChatComposerConfigurationIpcDto,
  CreateAndSendMessageResultIpcDto,
  SendMessageResultIpcDto,
} from '../adapters/tauri/ipc/chatComposer';
import type {
  ChatTurnQueueClaimResultIpcDto,
  ChatTurnQueueEnqueueResultIpcDto,
  ChatTurnQueueSnapshotIpcDto,
} from '../adapters/tauri/ipc/chatTurnQueue';
import type {
  ChatStreamingResultIpcDto,
  ChatToolDecisionResultIpcDto,
  ChatToolScopeStateIpcDto,
  StreamEventIpcDto,
} from '../adapters/tauri/ipc/chatStreaming';
import type {
  ChatContextCompactionResultIpcDto,
  ChatContextCompactionUpdateIpcDto,
  ChatContextScopeStateIpcDto,
} from '../adapters/tauri/ipc/chatContext';
import type { MessageBusSnapshotIpcDto } from '../adapters/tauri/ipc/messageBus';
import type { TodoSnapshotIpcDto } from '../adapters/tauri/ipc/todo';

export function createHealthPayload(): HealthStatusIpcDto {
  return {
    app: 'NonaCode',
    data_dir: 'C:/data',
    chat_history_db: 'ok',
    config_db: 'ok',
    memory_index_db: 'ok',
    memory_root: 'C:/memory',
    memory_global_dir: 'C:/memory/global',
    memory_projects_dir: 'C:/memory/projects',
    ledger_db: 'ok',
    chat_history_user_version: 1,
    config_user_version: 2,
    memory_index_user_version: 3,
    chat_history_table_count: 4,
    memory_entry_count: 5,
    memory_limits: {
      max_body_bytes: 10,
      max_daily_body_bytes: 20,
      daily_near_limit_bytes: 18,
      max_scope_entries: 30,
      default_daily_retention_days: 40,
      recent_days_limit: 7,
    },
  };
}

export function createWorkspacePayload(): WorkspaceCatalogIpcDto {
  return {
    projects: [
      {
        id: 'workspace-1',
        name: 'NonaCode',
        path: 'D:/code/NonaCode',
        kind: 'managed',
        status: 'available',
        lastOpenedAt: null,
      },
    ],
    activePath: 'D:/code/NonaCode',
  };
}

export function createConversationSummaryPayload(): ConversationSummaryIpcDto {
  return {
    id: 'conversation-1',
    workspacePath: 'D:/code/NonaCode',
    title: '新建会话',
    preview: '从这里开始新的工作记录',
    createdAt: '2026-07-26T00:00:00+00:00',
    updatedAt: '2026-07-26T00:00:00+00:00',
    pinned: false,
    unreadCount: 0,
    shareState: 'private',
  };
}

export function createConversationPagePayload(): ConversationPageIpcDto {
  return {
    workspacePath: 'D:/code/NonaCode',
    items: [createConversationSummaryPayload()],
    activeConversationId: 'conversation-1',
    nextCursor: null,
    total: 1,
  };
}

export function createConversationDeleteResultPayload(): ConversationDeleteResultIpcDto {
  return {
    removedConversationId: 'conversation-1',
    activeConversationId: null,
  };
}

export function createChatUserMessagePayload(): ChatMessageIpcDto {
  return {
    id: 'message-1',
    workspacePath: 'D:/code/NonaCode',
    conversationId: 'conversation-1',
    role: 'user',
    content: 'How does the adapter map payloads?',
    createdAt: '2026-07-26T00:00:00+00:00',
    sequence: 1,
  };
}

export function createChatAssistantMessagePayload(): ChatMessageIpcDto {
  return {
    id: 'message-2',
    workspacePath: 'D:/code/NonaCode',
    conversationId: 'conversation-1',
    role: 'assistant',
    content: 'Through the runtime mapper.',
    createdAt: '2026-07-26T00:00:05+00:00',
    sequence: 2,
    assistant: {
      triggerMessageId: 'message-1',
      runId: 'run-1',
      attempt: 1,
      status: 'completed',
      thinking: 'Considering the transcript contract.',
      modelId: 'gpt-5-codex',
      modeId: 'agent',
      usage: { inputTokens: 10, outputTokens: 20, totalTokens: 30, elapsedMs: 1200 },
      startedAt: '2026-07-26T00:00:01+00:00',
      updatedAt: '2026-07-26T00:00:05+00:00',
      endedAt: '2026-07-26T00:00:05+00:00',
      error: null,
      toolCalls: [
        {
          id: 'call-1',
          assistantMessageId: 'message-2',
          runId: 'run-1',
          attempt: 1,
          tool: { id: 'fs.read', label: 'Read', description: 'Read a file' },
          inputFields: [{ name: 'path', label: 'Path', value: 'README.md', sensitive: false }],
          approvalReason: 'Reads workspace data',
          status: 'succeeded',
          requestedAt: '2026-07-26T00:00:02+00:00',
          decidedAt: '2026-07-26T00:00:02+00:00',
          startedAt: '2026-07-26T00:00:03+00:00',
          endedAt: '2026-07-26T00:00:04+00:00',
          result: { kind: 'success', summary: 'ok', output: null, error: null, durationMs: 40 },
        },
      ],
    },
  };
}

export function createChatTranscriptPagePayload(): ChatTranscriptPageIpcDto {
  return {
    workspacePath: 'D:/code/NonaCode',
    conversationId: 'conversation-1',
    items: [createChatUserMessagePayload(), createChatAssistantMessagePayload()],
    olderCursor: null,
    total: 2,
  };
}

export function createPipelineSummaryPayload(): PipelineSummaryIpcDto {
  return {
    pipeline_id: 'pipeline-1',
    cwd: 'D:/code/NonaCode',
    task_summary: 'Map contracts',
    pipeline_status: 'running',
    stages_snapshot_json: null,
    created_at: '2026-07-18T00:00:00.000Z',
    finished_at: null,
    last_stage_id: null,
    last_model: null,
    last_outcome: null,
    last_started_at: null,
    entry_count: 2,
  };
}

export function createPipelineDetailPayload(): PipelineDetailIpcDto {
  return {
    pipeline: {
      pipeline_id: 'pipeline-1',
      cwd: 'D:/code/NonaCode',
      task_summary: 'Map contracts',
      pipeline_status: 'running',
      stages_snapshot_json: null,
      created_at: '2026-07-18T00:00:00.000Z',
      finished_at: null,
    },
    entries: [
      {
        id: 1,
        pipeline_id: 'pipeline-1',
        stage_id: 'intake',
        subagent_run_id: null,
        provider_id: null,
        model: null,
        started_at: '2026-07-18T00:00:01.000Z',
        ended_at: null,
        outcome: 'running',
        summary: null,
        retry_count: 0,
      },
    ],
    has_more: false,
  };
}

export function createPipelineLifecycleSnapshotPayload(
  overrides: Partial<PipelineLifecycleSnapshotIpcDto> = {},
): PipelineLifecycleSnapshotIpcDto {
  return {
    workspacePath: 'D:/code/NonaCode',
    pipelineId: 'pipeline-1',
    phase: 'executing',
    revision: 1,
    activeStageId: 'intake',
    availableActions: ['complete-stage'],
    rejectionReason: null,
    appliedAt: null,
    ...overrides,
  };
}

export function createPipelineLifecycleMutationResultPayload(
  overrides: Partial<PipelineLifecycleMutationResultIpcDto> = {},
): PipelineLifecycleMutationResultIpcDto {
  const detail = createPipelineDetailPayload();
  const lifecycle = createPipelineLifecycleSnapshotPayload({ revision: 2 });
  return {
    workspacePath: 'D:/code/NonaCode',
    summary: {
      pipeline_id: detail.pipeline.pipeline_id,
      cwd: detail.pipeline.cwd,
      task_summary: detail.pipeline.task_summary,
      pipeline_status: detail.pipeline.pipeline_status,
      stages_snapshot_json: detail.pipeline.stages_snapshot_json,
      created_at: detail.pipeline.created_at,
      finished_at: detail.pipeline.finished_at,
      last_stage_id: detail.entries.at(-1)?.stage_id ?? null,
      last_model: null,
      last_outcome: detail.entries.at(-1)?.outcome ?? null,
      last_started_at: detail.entries.at(-1)?.started_at ?? null,
      entry_count: detail.entries.length,
    },
    detail,
    lifecycle,
    ...overrides,
  };
}

export function createHistorySearchPagePayload(): HistorySearchPageDto {
  return {
    workspacePath: 'D:/code/NonaCode',
    query: 'test query',
    conversationId: 'conversation-1',
    items: [
      {
        messageId: 'msg-1',
        conversationId: 'conversation-1',
        conversationTitle: 'Test Conversation',
        role: 'user',
        createdAt: '2026-07-26T00:00:00Z',
        snippet: {
          text: 'Hello world test query example',
          matchStart: 12,
          matchEnd: 22,
        },
        locator: {
          conversationId: 'conversation-1',
          messageId: 'msg-1',
          sequence: 0,
        },
      },
    ],
    nextCursor: '3',
    total: 10,
  };
}

export function createHistoryMessageSegmentPayload(): HistoryMessageSegmentDto {
  return {
    workspacePath: 'D:/code/NonaCode',
    conversationId: 'conversation-1',
    conversationTitle: 'Test Conversation',
    targetMessageId: 'msg-2',
    messages: [
      {
        id: 'msg-1',
        workspacePath: 'D:/code/NonaCode',
        conversationId: 'conversation-1',
        role: 'user',
        content: 'Hello',
        createdAt: '2026-07-26T00:00:00Z',
        sequence: 0,
      },
      {
        id: 'msg-2',
        workspacePath: 'D:/code/NonaCode',
        conversationId: 'conversation-1',
        role: 'assistant',
        content: 'Hi there',
        createdAt: '2026-07-26T00:01:00Z',
        sequence: 1,
      },
      {
        id: 'msg-3',
        workspacePath: 'D:/code/NonaCode',
        conversationId: 'conversation-1',
        role: 'user',
        content: 'How are you?',
        createdAt: '2026-07-26T00:02:00Z',
        sequence: 2,
      },
    ],
  };
}

export function createFileTreeSnapshotPayload(): FileTreeSnapshotIpcDto {
  return {
    workspacePath: 'C:/mock/workspace',
    separator: '/',
    revision: 1,
    root: {
      id: 'file-root',
      workspacePath: 'C:/mock/workspace',
      parentPath: null,
      path: 'C:/mock/workspace',
      name: 'workspace',
      kind: 'directory',
      modifiedAt: '2026-07-30T00:00:00.000Z',
      sizeBytes: null,
      children: [
        {
          id: 'file-src',
          workspacePath: 'C:/mock/workspace',
          parentPath: 'C:/mock/workspace',
          path: 'C:/mock/workspace/src',
          name: 'src',
          kind: 'directory',
          modifiedAt: '2026-07-30T00:00:00.000Z',
          sizeBytes: null,
          children: [],
        },
        {
          id: 'file-readme',
          workspacePath: 'C:/mock/workspace',
          parentPath: 'C:/mock/workspace',
          path: 'C:/mock/workspace/readme.md',
          name: 'readme.md',
          kind: 'file',
          modifiedAt: '2026-07-30T00:00:00.000Z',
          sizeBytes: 7,
          children: [],
        },
      ],
    },
  };
}

export function createFileTreeMutationResultPayload(): FileTreeMutationResultIpcDto {
  return {
    workspacePath: 'C:/mock/workspace',
    snapshot: {
      ...createFileTreeSnapshotPayload(),
      revision: 2,
    },
    selectedPath: 'C:/mock/workspace/notes.txt',
  };
}

export function createTextWorkspaceDocumentPayload(): WorkspaceDocumentIpcDto {
  return {
    workspacePath: 'C:/mock/workspace',
    nodeId: 'file-readme',
    path: 'C:/mock/workspace/readme.md',
    name: 'readme.md',
    kind: 'markdown',
    mimeType: 'text/markdown',
    language: 'markdown',
    encoding: 'utf-8',
    editable: true,
    content: '# title',
    image: null,
    revision: 1,
    modifiedAt: '2026-07-30T00:00:00.000Z',
    sizeBytes: 7,
  };
}

export function createUnsupportedWorkspaceDocumentPayload(): WorkspaceDocumentIpcDto {
  return {
    workspacePath: 'C:/mock/workspace',
    nodeId: 'file-image',
    path: 'C:/mock/workspace/logo.png',
    name: 'logo.png',
    kind: 'unsupported',
    mimeType: 'application/octet-stream',
    language: null,
    encoding: null,
    editable: false,
    content: null,
    image: null,
    revision: 1,
    modifiedAt: '2026-07-30T00:00:00.000Z',
    sizeBytes: 0,
  };
}

export function createSaveWorkspaceDocumentResultPayload(): SaveWorkspaceDocumentResultIpcDto {
  const document = {
    ...createTextWorkspaceDocumentPayload(),
    content: '# replaced',
    sizeBytes: 10,
    revision: 2,
    modifiedAt: '2026-07-30T00:00:01.000Z',
  };
  const baseSnapshot = createFileTreeSnapshotPayload();
  const readmeNode = baseSnapshot.root.children[1];
  return {
    workspacePath: 'C:/mock/workspace',
    document,
    snapshot: {
      ...baseSnapshot,
      revision: 2,
      root: {
        ...baseSnapshot.root,
        children: [
          baseSnapshot.root.children[0],
          { ...readmeNode, sizeBytes: 10, modifiedAt: '2026-07-30T00:00:01.000Z' },
        ],
      },
    },
  };
}

export const SCM_FIXTURE_WORKSPACE = '/mock/workspace';
export const SCM_FIXTURE_BRANCH = 'feature/workspace-review';
export const SCM_FIXTURE_HEAD = 'f4c3b2a1908d7766554433221100ffeeddccbbaa';

export function createScmWorkspaceSnapshotPayload(): ScmWorkspaceSnapshotIpcDto {
  return {
    workspacePath: SCM_FIXTURE_WORKSPACE,
    repositoryState: 'ready',
    currentBranch: SCM_FIXTURE_BRANCH,
    inspectedBranch: SCM_FIXTURE_BRANCH,
    branches: [
      {
        name: SCM_FIXTURE_BRANCH,
        kind: 'local',
        current: true,
        upstream: 'origin/feature/workspace-review',
        ahead: 1,
        behind: 0,
        headCommit: SCM_FIXTURE_HEAD,
      },
      {
        name: 'main',
        kind: 'local',
        current: false,
        upstream: 'origin/main',
        ahead: 0,
        behind: 0,
        headCommit: '9e82d74433aabbccddeeff001122334455667788',
      },
      {
        name: 'origin/main',
        kind: 'remote',
        current: false,
        upstream: null,
        ahead: 0,
        behind: 0,
        headCommit: '9e82d74433aabbccddeeff001122334455667788',
      },
    ],
    headCommit: SCM_FIXTURE_HEAD,
    changes: [
      {
        id: 'working:staged:readme',
        nodeId: 'file-root-readme',
        area: 'staged',
        status: 'modified',
        oldPath: null,
        path: '/mock/workspace/README.md',
        binary: false,
        additions: 2,
        deletions: 1,
      },
      {
        id: 'working:untracked:notes',
        nodeId: 'git-untracked-notes',
        area: 'untracked',
        status: 'untracked',
        oldPath: null,
        path: '/mock/workspace/NOTES.md',
        binary: false,
        additions: 1,
        deletions: 0,
      },
    ],
    counts: { staged: 1, unstaged: 0, untracked: 1, conflicted: 0, total: 2 },
    generation: 2,
  };
}

export function createScmNoRepositorySnapshotPayload(): ScmWorkspaceSnapshotIpcDto {
  return {
    workspacePath: SCM_FIXTURE_WORKSPACE,
    repositoryState: 'no-repository',
    currentBranch: null,
    inspectedBranch: null,
    branches: [],
    headCommit: null,
    changes: [],
    counts: { staged: 0, unstaged: 0, untracked: 0, conflicted: 0, total: 0 },
    generation: 0,
  };
}

export function createGitHistorySnapshotPayload(): GitHistorySnapshotIpcDto {
  return {
    workspacePath: SCM_FIXTURE_WORKSPACE,
    branchName: SCM_FIXTURE_BRANCH,
    commits: [
      {
        hash: SCM_FIXTURE_HEAD,
        shortHash: 'f4c3b2a',
        parentHashes: ['c2b4e61e55aa66bb77cc88dd99ee001122334455'],
        branchName: SCM_FIXTURE_BRANCH,
        authorName: '林墨',
        authoredAt: '2026-07-18T16:20:00.000Z',
        subject: 'Add workspace review shell',
        additions: 3,
        deletions: 1,
        // The wire DTO carries a working-tree area; the mapper forces it to
        // 'commit' for the domain. Use 'staged' here to exercise that rewrite.
        changes: [
          {
            id: 'commit-f4c3-app-shell',
            nodeId: 'file-app-shell',
            area: 'staged',
            status: 'modified',
            oldPath: null,
            path: '/mock/workspace/src/app/AppShell.tsx',
            binary: false,
            additions: 3,
            deletions: 1,
          },
        ],
      },
      {
        hash: 'c2b4e61e55aa66bb77cc88dd99ee001122334455',
        shortHash: 'c2b4e61',
        parentHashes: ['9e82d74433aabbccddeeff001122334455667788'],
        branchName: SCM_FIXTURE_BRANCH,
        authorName: 'Avery Chen',
        authoredAt: '2026-07-18T12:05:00.000Z',
        subject: 'Seed deterministic workspace documents',
        additions: 0,
        deletions: 0,
        changes: [],
      },
    ],
    generation: 2,
  };
}

// --- GitReview fixtures -----------------------------------------------------

export const GIT_REVIEW_FIXTURE_TARGET_ID = 'f4c3b2a1908d7766554433221100ffeeddccbbaa';
export const GIT_REVIEW_FIXTURE_CHANGE_ID = 'working:staged:readme';

/**
 * A valid text GitFileDiff payload: one hunk with one context, one addition,
 * and one deletion line. The additions/deletions totals match the hunk so the
 * domain validator passes. message is null because text diffs carry no
 * fallback message.
 */
export function createGitFileDiffPayload(): GitFileDiffIpcDto {
  return {
    workspacePath: SCM_FIXTURE_WORKSPACE,
    branchName: SCM_FIXTURE_BRANCH,
    targetKind: 'working-tree',
    targetId: GIT_REVIEW_FIXTURE_TARGET_ID,
    changeId: GIT_REVIEW_FIXTURE_CHANGE_ID,
    status: 'modified',
    area: 'staged',
    oldPath: null,
    path: '/mock/workspace/README.md',
    binary: false,
    truncated: false,
    message: null,
    additions: 1,
    deletions: 1,
    hunks: [
      {
        header: '@@ -1,2 +1,2 @@',
        lines: [
          { kind: 'context', oldLine: 1, newLine: 1, text: '# Project' },
          { kind: 'deletion', oldLine: 2, newLine: null, text: 'draft' },
          { kind: 'addition', oldLine: null, newLine: 2, text: 'final' },
        ],
      },
    ],
  };
}

/**
 * The simplest valid GitFileDiff: a binary file has no hunks and must carry a
 * non-empty fallback message. Useful when a test only needs a structurally
 * valid diff without reasoning about line-number bookkeeping.
 */
export function createBinaryGitFileDiffPayload(): GitFileDiffIpcDto {
  return {
    workspacePath: SCM_FIXTURE_WORKSPACE,
    branchName: SCM_FIXTURE_BRANCH,
    targetKind: 'commit',
    targetId: GIT_REVIEW_FIXTURE_TARGET_ID,
    changeId: 'commit-f4c3-binary-asset',
    status: 'modified',
    area: 'commit',
    oldPath: null,
    path: '/mock/workspace/logo.png',
    binary: true,
    truncated: false,
    message: 'Binary content is not shown.',
    additions: 0,
    deletions: 0,
    hunks: [],
  };
}

export function createGitReviewStatePayload(): GitReviewStateIpcDto {
  return {
    workspacePath: SCM_FIXTURE_WORKSPACE,
    branchName: SCM_FIXTURE_BRANCH,
    targetKind: 'working-tree',
    targetId: GIT_REVIEW_FIXTURE_TARGET_ID,
    changes: [
      {
        id: GIT_REVIEW_FIXTURE_CHANGE_ID,
        nodeId: GIT_REVIEW_FIXTURE_CHANGE_ID,
        area: 'staged',
        status: 'modified',
        oldPath: null,
        path: 'readme.md',
        binary: false,
        additions: 1,
        deletions: 1,
      },
      {
        id: 'working:staged:notes',
        nodeId: 'working:staged:notes',
        area: 'staged',
        status: 'modified',
        oldPath: null,
        path: 'notes.md',
        binary: false,
        additions: 2,
        deletions: 0,
      },
    ],
    viewedChangeIds: [GIT_REVIEW_FIXTURE_CHANGE_ID],
    viewedChanges: 1,
    totalChanges: 2,
    revision: 3,
  };
}

// --- ChatComposer fixtures ---------------------------------------------------

export const CHAT_COMPOSER_FIXTURE_WORKSPACE = 'D:/code/NonaCode';
export const CHAT_COMPOSER_FIXTURE_CONVERSATION = 'conversation-1';

export function createChatComposerConfigurationPayload(): ChatComposerConfigurationIpcDto {
  return {
    workspacePath: CHAT_COMPOSER_FIXTURE_WORKSPACE,
    conversationId: CHAT_COMPOSER_FIXTURE_CONVERSATION,
    models: [
      {
        id: 'gpt-5-codex',
        providerId: 'openai',
        label: 'GPT-5 Codex',
        description: 'Frontier coding model',
        credentialReady: true,
      },
    ],
    defaultModelId: 'gpt-5-codex',
    modes: [
      { id: 'agent', label: 'Agent', description: 'Acts on the workspace' },
      { id: 'plan', label: 'Plan', description: 'Plans before acting' },
      { id: 'ask', label: 'Ask', description: 'Answers without acting' },
    ],
    workingDirectories: [
      { path: CHAT_COMPOSER_FIXTURE_WORKSPACE, label: 'Root' },
    ],
    attachmentCandidates: [],
    defaultContext: {
      workingDirectory: CHAT_COMPOSER_FIXTURE_WORKSPACE,
      modelId: 'gpt-5-codex',
      modeId: 'agent',
      attachments: [],
    },
  };
}

export function createSendMessageResultPayload(): SendMessageResultIpcDto {
  return {
    workspacePath: CHAT_COMPOSER_FIXTURE_WORKSPACE,
    conversationId: CHAT_COMPOSER_FIXTURE_CONVERSATION,
    message: {
      id: 'composer-message-1',
      workspacePath: CHAT_COMPOSER_FIXTURE_WORKSPACE,
      conversationId: CHAT_COMPOSER_FIXTURE_CONVERSATION,
      role: 'user',
      content: 'How does the composer persist a message?',
      createdAt: '2026-08-13T00:00:00+00:00',
      sequence: 1,
    },
    acceptedContext: {
      workingDirectory: CHAT_COMPOSER_FIXTURE_WORKSPACE,
      modelId: 'gpt-5-codex',
      modeId: 'agent',
      attachments: [],
    },
  };
}

export function createAndSendMessageResultPayload(): CreateAndSendMessageResultIpcDto {
  return {
    conversation: createConversationSummaryPayload(),
    sendResult: createSendMessageResultPayload(),
  };
}

// --- ChatTurnQueue fixtures ---------------------------------------------------

export const CHAT_TURN_QUEUE_FIXTURE_WORKSPACE = 'D:/code/NonaCode';
export const CHAT_TURN_QUEUE_FIXTURE_CONVERSATION = 'conversation-1';

/**
 * A snapshot with one queued turn at position 0. Reused as the inner snapshot
 * for enqueue and claim results so the composite fixtures stay consistent
 * without duplicating the turn shape.
 */
export function createChatTurnQueueSnapshotPayload(): ChatTurnQueueSnapshotIpcDto {
  return {
    workspacePath: CHAT_TURN_QUEUE_FIXTURE_WORKSPACE,
    conversationId: CHAT_TURN_QUEUE_FIXTURE_CONVERSATION,
    paused: false,
    items: [
      {
        id: 'queue-turn-1',
        workspacePath: CHAT_TURN_QUEUE_FIXTURE_WORKSPACE,
        conversationId: CHAT_TURN_QUEUE_FIXTURE_CONVERSATION,
        content: 'How does the queue map payloads?',
        context: {
          workingDirectory: CHAT_TURN_QUEUE_FIXTURE_WORKSPACE,
          modelId: 'gpt-5-codex',
          modeId: 'agent',
          attachments: [],
        },
        estimatedTokens: 42,
        position: 0,
        status: 'queued',
        error: null,
        createdAt: '2026-08-13T00:00:00+00:00',
        updatedAt: '2026-08-13T00:00:00+00:00',
      },
    ],
  };
}

export function createChatTurnQueueEnqueueResultPayload(): ChatTurnQueueEnqueueResultIpcDto {
  return {
    workspacePath: CHAT_TURN_QUEUE_FIXTURE_WORKSPACE,
    conversationId: CHAT_TURN_QUEUE_FIXTURE_CONVERSATION,
    item: {
      ...createChatTurnQueueSnapshotPayload().items[0],
      id: 'queue-turn-enqueued',
      content: 'How does the queue accept a turn?',
    },
    acceptedContext: {
      workingDirectory: CHAT_TURN_QUEUE_FIXTURE_WORKSPACE,
      modelId: 'gpt-5-codex',
      modeId: 'agent',
      attachments: [],
    },
    snapshot: createChatTurnQueueSnapshotPayload(),
  };
}

/**
 * @param withItem when true the claim result carries a `sending` turn; when
 * false it carries `null` to model an empty/paused queue.
 */
export function createChatTurnQueueClaimResultPayload(
  withItem: boolean,
): ChatTurnQueueClaimResultIpcDto {
  const claimed = {
    ...createChatTurnQueueSnapshotPayload().items[0],
    id: 'queue-turn-claimed',
    status: 'sending' as const,
    content: 'How does the queue claim the head?',
    updatedAt: '2026-08-13T00:00:01+00:00',
  };
  return {
    workspacePath: CHAT_TURN_QUEUE_FIXTURE_WORKSPACE,
    conversationId: CHAT_TURN_QUEUE_FIXTURE_CONVERSATION,
    item: withItem ? claimed : null,
    snapshot: createChatTurnQueueSnapshotPayload(),
  };
}

// --- ChatStreaming fixtures ---------------------------------------------------

export const CHAT_STREAMING_FIXTURE_WORKSPACE = 'D:/code/NonaCode';
export const CHAT_STREAMING_FIXTURE_CONVERSATION = 'conversation-1';

/**
 * A content-delta stream event wrapping the assistant message fixture. The
 * mapper decodes the full assistant snapshot, so this exercises the same path
 * as the transcript mapper.
 */
export function createStreamEventPayload(
  kind: StreamEventIpcDto['kind'] = 'contentDelta',
): StreamEventIpcDto {
  return {
    kind,
    message: createChatAssistantMessagePayload(),
  };
}

export function createChatStreamingResultPayload(): ChatStreamingResultIpcDto {
  return {
    workspacePath: CHAT_STREAMING_FIXTURE_WORKSPACE,
    conversationId: CHAT_STREAMING_FIXTURE_CONVERSATION,
    message: createChatAssistantMessagePayload(),
  };
}

/**
 * @param idle when true the scope carries a null message (no active run); when
 * false it carries the assistant message fixture.
 */
export function createChatToolScopeStatePayload(
  idle: boolean,
): ChatToolScopeStateIpcDto {
  return {
    workspacePath: CHAT_STREAMING_FIXTURE_WORKSPACE,
    conversationId: CHAT_STREAMING_FIXTURE_CONVERSATION,
    message: idle ? null : createChatAssistantMessagePayload(),
  };
}

export function createChatToolDecisionResultPayload(): ChatToolDecisionResultIpcDto {
  return {
    workspacePath: CHAT_STREAMING_FIXTURE_WORKSPACE,
    conversationId: CHAT_STREAMING_FIXTURE_CONVERSATION,
    message: createChatAssistantMessagePayload(),
  };
}

// --- ChatContext fixtures ---------------------------------------------------

export const CHAT_CONTEXT_FIXTURE_WORKSPACE = 'D:/code/NonaCode';
export const CHAT_CONTEXT_FIXTURE_CONVERSATION = 'conversation-1';

/**
 * Six sources in the canonical order. The token sums (system + history + the
 * four placeholders = 720 + 240 + 0 + 0 + 0 + 0 = 960) must equal
 * budget.usedTokens so the domain invariant holds. The Rust store builds the
 * same shape from its profile constants.
 */
function createChatContextSourceSnapshotArrayPayload(
  historyTokens: number,
  checkpointActive: boolean,
): ChatContextScopeStateIpcDto['sources'] {
  return [
    {
      kind: 'system',
      label: '系统指令',
      description: '当前 Agent 与安全约束',
      tokens: 720,
      injectionStatus: 'included',
    },
    {
      kind: 'history',
      label: '可见历史',
      description: '当前 generation 使用的对话历史',
      tokens: historyTokens,
      injectionStatus: 'included',
    },
    {
      kind: 'checkpoint',
      label: 'Checkpoint 摘要',
      description: '最近一次完成压缩后的摘要',
      tokens: checkpointActive ? 760 : 0,
      injectionStatus: checkpointActive ? 'included' : 'excluded',
    },
    {
      kind: 'attachments',
      label: '附件',
      description: '附件上下文投影',
      tokens: 0,
      injectionStatus: 'excluded',
    },
    {
      kind: 'memory',
      label: 'Memory',
      description: '当前会话的 Memory 注入投影',
      tokens: 0,
      injectionStatus: 'excluded',
    },
    {
      kind: 'skills',
      label: 'Skills',
      description: '当前会话的 Skills 注入投影',
      tokens: 0,
      injectionStatus: 'excluded',
    },
  ];
}

/**
 * A healthy scope state at generation 1: history 240 tokens, no active
 * checkpoint, so usedTokens = 720 + 240 = 960. `usedTokens ===
 * sum(sources.tokens)` is preserved by construction here.
 */
export function createChatContextScopeStatePayload(
  overrides: Partial<ChatContextScopeStateIpcDto> = {},
): ChatContextScopeStateIpcDto {
  const historyTokens = 240;
  const sources = createChatContextSourceSnapshotArrayPayload(historyTokens, false);
  const usedTokens = sources.reduce((total, source) => total + source.tokens, 0);
  const maxTokens = 8_192;
  const reservedTokens = 1_024;
  return {
    workspacePath: CHAT_CONTEXT_FIXTURE_WORKSPACE,
    conversationId: CHAT_CONTEXT_FIXTURE_CONVERSATION,
    generation: 1,
    status: 'healthy',
    automaticCompactionPending: false,
    budget: {
      maxTokens,
      usedTokens,
      remainingTokens: Math.max(0, maxTokens - usedTokens - reservedTokens),
      reservedTokens,
      warningAtTokens: 5_200,
      criticalAtTokens: 6_400,
      projectedQueuedTokens: 0,
    },
    sources,
    activeCheckpoint: null,
    checkpoints: [],
    ...overrides,
  };
}

/**
 * A terminal completed checkpoint at generation 2. `afterTokens` mirrors the
 * post-compaction used tokens (system + checkpoint only) so the result stays
 * internally consistent.
 */
export function createChatContextCheckpointPayload(
  overrides: Partial<ChatContextScopeStateIpcDto['checkpoints'][number]> = {},
): ChatContextScopeStateIpcDto['checkpoints'][number] {
  const sources = createChatContextSourceSnapshotArrayPayload(0, true);
  const afterTokens = sources.reduce((total, source) => total + source.tokens, 0);
  return {
    id: 'checkpoint-00000000-0000-4000-8000-000000000001',
    generation: 2,
    trigger: 'manual',
    status: 'completed',
    compactedThroughSequence: 5,
    beforeTokens: 960,
    afterTokens,
    summary: '已将 generation 历史压缩到消息序列 5，完整 transcript 保持不变。',
    retainedFacts: [
      'Typed contracts remain the boundary.',
      'Canonical messages keep their original sequence.',
    ],
    sources,
    startedAt: '2026-08-14T00:00:00+00:00',
    endedAt: '2026-08-14T00:00:01+00:00',
    error: null,
    ...overrides,
  };
}

/**
 * A compaction result whose scope state sits at generation 2 with one
 * completed checkpoint. `state.checkpoints` mirrors the result checkpoint so
 * the domain validator's generation chain holds.
 */
export function createChatContextCompactionResultPayload(
  overrides: Partial<ChatContextCompactionResultIpcDto> = {},
): ChatContextCompactionResultIpcDto {
  const checkpoint = createChatContextCheckpointPayload();
  const sources = checkpoint.sources;
  const usedTokens = sources.reduce((total, source) => total + source.tokens, 0);
  const maxTokens = 8_192;
  const reservedTokens = 1_024;
  const state: ChatContextScopeStateIpcDto = {
    workspacePath: CHAT_CONTEXT_FIXTURE_WORKSPACE,
    conversationId: CHAT_CONTEXT_FIXTURE_CONVERSATION,
    generation: 2,
    status: 'healthy',
    automaticCompactionPending: false,
    budget: {
      maxTokens,
      usedTokens,
      remainingTokens: Math.max(0, maxTokens - usedTokens - reservedTokens),
      reservedTokens,
      warningAtTokens: 5_200,
      criticalAtTokens: 6_400,
      projectedQueuedTokens: 0,
    },
    sources,
    activeCheckpoint: checkpoint,
    checkpoints: [checkpoint],
  };
  return {
    workspacePath: CHAT_CONTEXT_FIXTURE_WORKSPACE,
    conversationId: CHAT_CONTEXT_FIXTURE_CONVERSATION,
    state,
    checkpoint,
    ...overrides,
  };
}

/**
 * A compaction update of the given kind, wrapping the scope state + a
 * checkpoint consistent with that kind. `started` carries a `compacting`
 * checkpoint at the next generation; `completed`/`failed` carry a terminal
 * checkpoint.
 */
export function createChatContextCompactionUpdatePayload(
  kind: ChatContextCompactionUpdateIpcDto['kind'],
): ChatContextCompactionUpdateIpcDto {
  if (kind === 'started') {
    const baseSources = createChatContextSourceSnapshotArrayPayload(240, false);
    const usedTokens = baseSources.reduce((total, source) => total + source.tokens, 0);
    const compacting = createChatContextCheckpointPayload({
      generation: 2,
      status: 'compacting',
      afterTokens: null,
      summary: '',
      retainedFacts: [],
      sources: baseSources.map((source) => ({ ...source })),
      endedAt: null,
      error: null,
    });
    const state = createChatContextScopeStatePayload({
      generation: 1,
      status: 'compacting',
      activeCheckpoint: compacting,
      budget: { ...createChatContextScopeStatePayload().budget, usedTokens },
      sources: baseSources,
    });
    return { kind, state, checkpoint: compacting };
  }
  const result = createChatContextCompactionResultPayload();
  if (kind === 'failed') {
    const failed = createChatContextCheckpointPayload({
      status: 'failed',
      afterTokens: null,
      summary: '',
      retainedFacts: [],
      endedAt: '2026-08-14T00:00:02+00:00',
      error: 'summarize step failed',
    });
    const failedState = { ...result.state, status: 'failed' as const, activeCheckpoint: failed, checkpoints: [failed] };
    return { kind, state: failedState, checkpoint: failed };
  }
  return { kind, state: result.state, checkpoint: result.checkpoint };
}

export const MESSAGE_BUS_FIXTURE_WORKSPACE = '/workspace/alpha';

const messageBusParticipants = [
  {
    id: 'orchestrator-main',
    kind: 'orchestrator',
    displayName: 'Nona Orchestrator',
    role: 'Coordinates work',
  },
  {
    id: 'research-specialist',
    kind: 'subagent',
    displayName: 'Research Specialist',
    role: 'Collects evidence',
  },
];

export function createMessageBusSnapshotPayload(
  overrides: Partial<MessageBusSnapshotIpcDto> = {},
): MessageBusSnapshotIpcDto {
  return {
    workspacePath: MESSAGE_BUS_FIXTURE_WORKSPACE,
    revision: 2,
    agentCatalogRevision: 1,
    capabilities: {
      delivery: 'simulated',
      execution: 'unavailable',
      persistence: 'config',
      scope: 'workspace',
    },
    participants: messageBusParticipants.map((participant) => ({ ...participant })),
    messages: [
      {
        id: 'message-fixture-1',
        sentAt: '2026-07-17T23:58:00.000Z',
        outcome: 'simulated',
        source: { ...messageBusParticipants[0] },
        target: { ...messageBusParticipants[1] },
        body: 'Collect source-backed evidence for the current policy boundary.',
      },
      {
        id: 'message-1',
        sentAt: '2026-07-18T00:00:00.000Z',
        outcome: 'simulated',
        source: { ...messageBusParticipants[0] },
        target: { ...messageBusParticipants[1] },
        body: 'Inspect the policy boundary.',
      },
    ],
    hasMore: false,
    ...overrides,
  };
}

export function createTodoSnapshotPayload(
  overrides: Partial<TodoSnapshotIpcDto> = {},
): TodoSnapshotIpcDto {
  return {
    workspacePath: MESSAGE_BUS_FIXTURE_WORKSPACE,
    revision: 3,
    capabilities: {
      mutations: 'simulated',
      execution: 'unavailable',
      persistence: 'config',
      scope: 'workspace',
    },
    items: [
      {
        id: 'todo-fixture-1',
        title: 'Review policy boundaries',
        description: 'Confirm this remains a simulated execution.',
        status: 'pending',
        createdAt: '2026-07-17T23:56:00.000Z',
        updatedAt: '2026-07-17T23:56:00.000Z',
      },
      {
        id: 'todo-1',
        title: 'Verify isolation',
        description: '',
        status: 'in-progress',
        createdAt: '2026-07-18T00:00:05.000Z',
        updatedAt: '2026-07-18T00:00:05.000Z',
      },
    ],
    ...overrides,
  };
}
