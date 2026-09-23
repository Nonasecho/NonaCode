import { Channel, invoke } from '@tauri-apps/api/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TauriHealthService } from './TauriHealthService';
import { TauriPipelineService } from './TauriPipelineService';
import { TauriWorkspaceService } from './TauriWorkspaceService';
import { TauriConversationCatalogService } from './TauriConversationCatalogService';
import { TauriChatTranscriptService } from './TauriChatTranscriptService';
import { TauriHistorySearchService } from './TauriHistorySearchService';
import { TauriProviderModelSettingsService } from './TauriProviderModelSettingsService';
import { TauriCronTaskService } from './TauriCronTaskService';
import { TauriCronRunService } from './TauriCronRunService';
import { TauriAgentCatalogService } from './TauriAgentCatalogService';
import { TauriDelegationService } from './TauriDelegationService';
import { pipelineLifecycleMutationInput, pipelineLifecycleScopeInput } from '../domain/pipeline';
import { chatTranscriptInput } from '../domain/chatTranscript';
import {
  chatComposerScopeInput,
  createAndSendChatMessageInput,
  sendChatMessageInput,
} from '../domain/chatComposer';
import {
  chatTurnQueueActionInput,
  chatTurnQueueBlockInput,
} from '../domain/chatTurnQueue';
import {
  chatResponseActionInput,
  startChatResponseInput,
} from '../domain/chatStreaming';
import {
  chatContextCompactionInput,
} from '../domain/chatContext';
import {
  chatToolDecisionInput,
  chatToolFollowInput,
  chatToolScopeInput,
} from '../domain/chatTools';
import { historySearchInput, loadHistorySegmentInput } from '../domain/historySearch';
import {
  createCronTaskCreateInput,
  createCronTaskTargetInput,
  createCronTaskUpdateInput,
  type CronTaskDraft,
} from '../domain/cronTask';
import {
  createCronRunInput,
  createCronRunRetryInput,
} from '../domain/cronRun';
import { createProviderModelSettingsFixture } from '../mocks/fixtures/providerModelSettingsFixtures';
import { createAgentSettingsFixture } from '../mocks/fixtures/agentSettingsFixtures';
import { projectAgentSettingsSnapshot, type AgentSettingsSnapshot, type DelegationReceipt } from '../domain/agentSettings';
import {
  conversationListInput,
  conversationScopedInput,
  createConversationInput,
  renameConversationInput,
  setConversationPinnedInput,
  setConversationSharedInput,
} from '../domain/conversation';
import {
  createConversationDeleteResultPayload,
  createConversationPagePayload,
  createConversationSummaryPayload,
  createChatTranscriptPagePayload,
  createHealthPayload,
  createHistoryMessageSegmentPayload,
  createHistorySearchPagePayload,
  createPipelineDetailPayload,
  createPipelineLifecycleMutationResultPayload,
  createPipelineLifecycleSnapshotPayload,
  createPipelineSummaryPayload,
  createWorkspacePayload,
  createFileTreeMutationResultPayload,
  createFileTreeSnapshotPayload,
  createSaveWorkspaceDocumentResultPayload,
  createTextWorkspaceDocumentPayload,
  createScmWorkspaceSnapshotPayload,
  createGitHistorySnapshotPayload,
  createGitFileDiffPayload,
  createGitReviewStatePayload,
  createChatComposerConfigurationPayload,
  createAndSendMessageResultPayload,
  createSendMessageResultPayload,
  createChatTurnQueueSnapshotPayload,
  createChatTurnQueueEnqueueResultPayload,
  createChatTurnQueueClaimResultPayload,
  createChatStreamingResultPayload,
  createChatToolDecisionResultPayload,
  createChatToolScopeStatePayload,
  createStreamEventPayload,
  createChatContextScopeStatePayload,
  createChatContextCompactionResultPayload,
  createChatContextCompactionUpdatePayload,
  CHAT_COMPOSER_FIXTURE_WORKSPACE,
  CHAT_COMPOSER_FIXTURE_CONVERSATION,
  CHAT_TURN_QUEUE_FIXTURE_WORKSPACE,
  CHAT_TURN_QUEUE_FIXTURE_CONVERSATION,
  CHAT_STREAMING_FIXTURE_WORKSPACE,
  CHAT_STREAMING_FIXTURE_CONVERSATION,
  CHAT_CONTEXT_FIXTURE_WORKSPACE,
  CHAT_CONTEXT_FIXTURE_CONVERSATION,
  GIT_REVIEW_FIXTURE_CHANGE_ID,
  GIT_REVIEW_FIXTURE_TARGET_ID,
  SCM_FIXTURE_WORKSPACE,
  SCM_FIXTURE_BRANCH,
  MESSAGE_BUS_FIXTURE_WORKSPACE,
  createMessageBusSnapshotPayload,
  createTodoSnapshotPayload,
} from '../test/tauriPayloadFixtures';
import { TauriFileTreeService } from './TauriFileTreeService';
import { TauriWorkspaceDocumentService } from './TauriWorkspaceDocumentService';
import { TauriScmService } from './TauriScmService';
import { TauriGitReviewService } from './TauriGitReviewService';
import { TauriChatComposerService } from './TauriChatComposerService';
import { TauriChatTurnQueueService } from './TauriChatTurnQueueService';
import { TauriChatStreamingService } from './TauriChatStreamingService';
import { TauriChatToolApprovalService } from './TauriChatToolApprovalService';
import { TauriChatContextService } from './TauriChatContextService';
import { TauriMessageBusService } from './TauriMessageBusService';
import { TauriTodoService } from './TauriTodoService';
import {
  createFileTreeNodeInput,
  deleteFileTreeNodeInput,
  fileTreeScopeInput,
  renameFileTreeNodeInput,
} from '../domain/fileTree';
import { gitHistoryInput, scmScopeInput } from '../domain/workspaceGit';
import {
  gitDiffInput,
  gitReviewScopeInput,
  setGitChangeViewedInput,
} from '../domain/workspaceGit';
import {
  saveWorkspaceDocumentInput,
  workspaceDocumentScopeInput,
} from '../domain/workspaceDocument';

vi.mock('@tauri-apps/api/core', () => {
  // Minimal Channel double: records every instance so a test can drive the
  // backend side of the stream by invoking the captured onmessage handler.
  class ChannelMock<T = unknown> {
    static instances: ChannelMock[] = [];
    onmessage: (response: T) => void = () => {};
    constructor() {
      ChannelMock.instances.push(this as unknown as ChannelMock);
    }
    toJSON() {
      return 'channel-mock';
    }
  }
  return { invoke: vi.fn(), Channel: ChannelMock };
});

const invokeMock = vi.mocked(invoke);
const ChannelMock = Channel as unknown as {
  new <T = unknown>(): { onmessage: (response: T) => void };
};
const channelInstances = (Channel as unknown as { instances: Array<{ onmessage: (response: unknown) => void }> }).instances;

describe('Tauri service transport boundaries', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('maps health responses before exposing them to the application', async () => {
    invokeMock.mockResolvedValueOnce(createHealthPayload());

    await expect(new TauriHealthService().check()).resolves.toMatchObject({
      dataDir: 'C:/data',
      memoryEntryCount: 5,
    });
    expect(invokeMock).toHaveBeenCalledWith('health_check');
  });

  it('maps workspace responses and preserves command arguments', async () => {
    const workspacePayload = createWorkspacePayload();
    invokeMock.mockResolvedValueOnce(workspacePayload);

    await expect(new TauriWorkspaceService().add('D:/code/NonaCode')).resolves.toEqual(workspacePayload);
    expect(invokeMock).toHaveBeenCalledWith('add_workspace_project', { path: 'D:/code/NonaCode' });
  });

  it('maps pipeline query responses into domain summaries', async () => {
    expect(new TauriPipelineService().capabilities).toEqual({
      source: 'tauri-ledger',
      execution: 'unavailable',
      detail: 'ledger',
      lifecycleMutations: 'simulated',
    });
    invokeMock.mockResolvedValueOnce([createPipelineSummaryPayload()]);

    await expect(new TauriPipelineService().queryActive('D:/code/NonaCode')).resolves.toEqual([
      expect.objectContaining({ pipelineId: 'pipeline-1', taskSummary: 'Map contracts' }),
    ]);
    expect(invokeMock).toHaveBeenCalledWith('query_active_pipelines', { cwd: 'D:/code/NonaCode' });
  });

  it('maps pipeline detail responses through the transport boundary', async () => {
    invokeMock.mockResolvedValueOnce(createPipelineDetailPayload());

    await expect(new TauriPipelineService().queryDetail('pipeline-1')).resolves.toMatchObject({
      pipeline: { pipelineId: 'pipeline-1', pipelineStatus: 'running' },
      entries: [{ stageId: 'intake', outcome: 'running' }],
    });
    expect(invokeMock).toHaveBeenCalledWith('query_pipeline_detail', { pipelineId: 'pipeline-1' });
  });

  it('maps lifecycle snapshots through the transport boundary', async () => {
    invokeMock.mockResolvedValueOnce(createPipelineLifecycleSnapshotPayload());

    await expect(new TauriPipelineService().queryLifecycle(
      pipelineLifecycleScopeInput('D:/code/NonaCode', 'pipeline-1'),
    )).resolves.toMatchObject({
      workspacePath: 'D:/code/NonaCode',
      pipelineId: 'pipeline-1',
      phase: 'executing',
      revision: 1,
      activeStageId: 'intake',
      availableActions: ['complete-stage'],
    });
    expect(invokeMock).toHaveBeenCalledWith('query_pipeline_lifecycle', {
      input: { workspacePath: 'D:/code/NonaCode', pipelineId: 'pipeline-1' },
    });
  });

  it('applies lifecycle mutations through one atomic command and validates the result', async () => {
    invokeMock.mockResolvedValueOnce(createPipelineLifecycleMutationResultPayload());

    await expect(new TauriPipelineService().mutateLifecycle(pipelineLifecycleMutationInput(
      'D:/code/NonaCode',
      'pipeline-1',
      1,
      'complete-stage',
    ))).resolves.toMatchObject({
      workspacePath: 'D:/code/NonaCode',
      lifecycle: { phase: 'executing', revision: 2 },
      detail: { pipeline: { pipelineId: 'pipeline-1' } },
    });
    expect(invokeMock).toHaveBeenCalledWith('mutate_pipeline_lifecycle', {
      input: {
        workspacePath: 'D:/code/NonaCode',
        pipelineId: 'pipeline-1',
        expectedRevision: 1,
        action: 'complete-stage',
        rejectionReason: null,
      },
    });
  });

  it('rejects invalid lifecycle mutation inputs without invoking a Tauri command', async () => {
    const service = new TauriPipelineService();
    await expect(service.mutateLifecycle({
      ...pipelineLifecycleMutationInput(
        'D:/code/NonaCode',
        'pipeline-1',
        1,
        'reject-review',
        'valid',
      ),
      rejectionReason: '',
    })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(service.queryLifecycle(
      pipelineLifecycleScopeInput('', 'pipeline-1'),
    )).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('normalizes structured lifecycle rejections and mapper failures as stable errors', async () => {
    const service = new TauriPipelineService();
    invokeMock.mockRejectedValueOnce({
      code: 'VALIDATION_ERROR',
      message: 'Command input is invalid',
      context: { operation: 'mutate_pipeline_lifecycle', field: 'expectedRevision' },
    });
    await expect(service.mutateLifecycle(pipelineLifecycleMutationInput(
      'D:/code/NonaCode',
      'pipeline-1',
      1,
      'complete-stage',
    ))).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });

    invokeMock.mockResolvedValueOnce({ ...createPipelineLifecycleSnapshotPayload(), phase: 'paused' });
    await expect(service.queryLifecycle(
      pipelineLifecycleScopeInput('D:/code/NonaCode', 'pipeline-1'),
    )).rejects.toMatchObject({ code: 'IPC_ERROR' });
  });

  it('creates a running ledger pipeline through one atomic command', async () => {
    const pipelinePayload = createPipelineSummaryPayload();
    invokeMock.mockResolvedValueOnce(pipelinePayload);

    await expect(new TauriPipelineService().create({
      cwd: 'D:/code/NonaCode',
      taskSummary: 'Map contracts',
    })).resolves.toMatchObject({ pipelineId: 'pipeline-1', pipelineStatus: 'running' });
    expect(invokeMock.mock.calls).toEqual([
      ['create_pipeline_with_intake', {
        expectedWorkspacePath: 'D:/code/NonaCode',
        taskSummary: 'Map contracts',
        stagesSnapshotJson: null,
      }],
    ]);
  });

  it('normalizes atomic create failures without issuing legacy workflow commands', async () => {
    invokeMock.mockRejectedValueOnce(new Error('create failed'));

    await expect(new TauriPipelineService().create({
      cwd: 'D:/code/NonaCode',
      taskSummary: 'Map contracts',
    })).rejects.toMatchObject({ code: 'IPC_ERROR' });
    expect(invokeMock.mock.calls.map(([name]) => name)).toEqual(['create_pipeline_with_intake']);
  });

  it('does not call unregistered or legacy multi-step create commands', async () => {
    const pipelinePayload = createPipelineSummaryPayload();
    invokeMock.mockResolvedValueOnce(pipelinePayload);

    await new TauriPipelineService().create({
      cwd: 'D:/code/NonaCode',
      taskSummary: 'Map contracts',
    });
    const commands = invokeMock.mock.calls.map(([name]) => name);
    expect(commands).toEqual(['create_pipeline_with_intake']);
    expect(commands).not.toContain('request_new_pipeline');
    expect(commands).not.toContain('create_pipeline');
    expect(commands).not.toContain('start_pipeline');
    expect(commands).not.toContain('append_stage_entry');
  });

  it('normalizes mapper failures as stable IPC errors', async () => {
    const workspacePayload = createWorkspacePayload();
    invokeMock.mockResolvedValueOnce({ ...workspacePayload, projects: [{ ...workspacePayload.projects[0], kind: 'bad' }] });

    await expect(new TauriWorkspaceService().list()).rejects.toMatchObject({ code: 'IPC_ERROR' });
  });

  it('keeps legacy string rejections compatible', async () => {
    invokeMock.mockRejectedValueOnce('legacy health failure');

    await expect(new TauriHealthService().check()).rejects.toMatchObject({
      code: 'IPC_ERROR',
      message: 'legacy health failure',
    });
  });

  it('preserves structured permission errors from workspace commands', async () => {
    invokeMock.mockRejectedValueOnce({
      code: 'PERMISSION_DENIED',
      message: 'Command was denied by the operating system',
      context: { operation: 'add_workspace_project' },
    });

    await expect(new TauriWorkspaceService().add('D:/restricted')).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
      message: 'Command was denied by the operating system',
      context: { operation: 'add_workspace_project' },
    });
    expect(invokeMock).toHaveBeenCalledWith('add_workspace_project', { path: 'D:/restricted' });
  });

  it('preserves structured not-found errors from pipeline queries', async () => {
    invokeMock.mockRejectedValueOnce({
      code: 'NOT_FOUND',
      message: 'Requested resource was not found',
      context: { operation: 'query_pipeline_detail', resource: 'pipeline' },
    });

    await expect(new TauriPipelineService().queryDetail('missing-pipeline')).rejects.toMatchObject({
      code: 'NOT_FOUND',
      message: 'Requested resource was not found',
      context: { operation: 'query_pipeline_detail', resource: 'pipeline' },
    });
  });

  it('preserves structured conflicts from atomic pipeline creation', async () => {
    invokeMock.mockRejectedValueOnce({
      code: 'CONFLICT',
      message: 'Command conflicts with current application state',
      context: { operation: 'create_pipeline_with_intake', resource: 'pipeline' },
    });

    await expect(new TauriPipelineService().create({
      cwd: 'D:/code/NonaCode',
      taskSummary: 'Map contracts',
    })).rejects.toMatchObject({
      code: 'CONFLICT',
      message: 'Command conflicts with current application state',
      context: { operation: 'create_pipeline_with_intake', resource: 'pipeline' },
    });
    expect(invokeMock.mock.calls.map(([name]) => name)).toEqual(['create_pipeline_with_intake']);
  });

  it('maps conversation list responses and locks the command payload', async () => {
    invokeMock.mockResolvedValueOnce(createConversationPagePayload());

    const page = await new TauriConversationCatalogService().list(
      conversationListInput('D:/code/NonaCode', '4', 10),
    );
    expect(page).toEqual(createConversationPagePayload());
    expect(invokeMock).toHaveBeenCalledWith('conversation_list', {
      workspacePath: 'D:/code/NonaCode',
      cursor: '4',
      limit: 10,
    });
  });

  it('normalizes omitted conversation list cursor and limit to null arguments', async () => {
    invokeMock.mockResolvedValueOnce(createConversationPagePayload());

    await new TauriConversationCatalogService().list(conversationListInput('D:/code/NonaCode'));
    expect(invokeMock).toHaveBeenCalledWith('conversation_list', {
      workspacePath: 'D:/code/NonaCode',
      cursor: null,
      limit: null,
    });
  });

  it.each([
    ['conversation_select',
      (service: TauriConversationCatalogService) =>
        service.select(conversationScopedInput('D:/code/NonaCode', 'conversation-1')),
      { workspacePath: 'D:/code/NonaCode', conversationId: 'conversation-1' }],
    ['conversation_create',
      (service: TauriConversationCatalogService) =>
        service.create(createConversationInput('D:/code/NonaCode', '标题')),
      { workspacePath: 'D:/code/NonaCode', title: '标题' }],
    ['conversation_rename',
      (service: TauriConversationCatalogService) =>
        service.rename(renameConversationInput('D:/code/NonaCode', 'conversation-1', '新标题')),
      { workspacePath: 'D:/code/NonaCode', conversationId: 'conversation-1', title: '新标题' }],
    ['conversation_set_pinned',
      (service: TauriConversationCatalogService) =>
        service.setPinned(setConversationPinnedInput('D:/code/NonaCode', 'conversation-1', true)),
      { workspacePath: 'D:/code/NonaCode', conversationId: 'conversation-1', pinned: true }],
    ['conversation_set_shared',
      (service: TauriConversationCatalogService) =>
        service.setShared(setConversationSharedInput('D:/code/NonaCode', 'conversation-1', false)),
      { workspacePath: 'D:/code/NonaCode', conversationId: 'conversation-1', shared: false }],
  ])('maps %s responses through the summary mapper', async (command, action, args) => {
    invokeMock.mockResolvedValueOnce(createConversationSummaryPayload());

    await expect(action(new TauriConversationCatalogService())).resolves.toEqual(
      createConversationSummaryPayload(),
    );
    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).toHaveBeenCalledWith(command, args);
  });

  it('sends a null title when creating a conversation without one', async () => {
    invokeMock.mockResolvedValueOnce(createConversationSummaryPayload());

    await new TauriConversationCatalogService().create(createConversationInput('D:/code/NonaCode'));
    expect(invokeMock).toHaveBeenCalledWith('conversation_create', {
      workspacePath: 'D:/code/NonaCode',
      title: null,
    });
  });

  it('maps conversation delete responses', async () => {
    invokeMock.mockResolvedValueOnce(createConversationDeleteResultPayload());

    await expect(new TauriConversationCatalogService().delete(
      conversationScopedInput('D:/code/NonaCode', 'conversation-1'),
    )).resolves.toEqual(createConversationDeleteResultPayload());
    expect(invokeMock).toHaveBeenCalledWith('conversation_delete', {
      workspacePath: 'D:/code/NonaCode',
      conversationId: 'conversation-1',
    });
  });

  it('normalizes malformed conversation payloads as stable IPC errors', async () => {
    invokeMock.mockResolvedValueOnce({ ...createConversationSummaryPayload(), pinned: 'yes' });

    await expect(new TauriConversationCatalogService().select(
      conversationScopedInput('D:/code/NonaCode', 'conversation-1'),
    )).rejects.toMatchObject({ code: 'IPC_ERROR' });
  });

  it('preserves structured conversation rejections and normalizes legacy strings', async () => {
    invokeMock.mockRejectedValueOnce({
      code: 'NOT_FOUND',
      message: 'Requested resource was not found',
      context: { operation: 'conversation_select', resource: 'conversation' },
    });
    await expect(new TauriConversationCatalogService().select(
      conversationScopedInput('D:/code/NonaCode', 'missing'),
    )).rejects.toMatchObject({
      code: 'NOT_FOUND',
      message: 'Requested resource was not found',
      context: { operation: 'conversation_select', resource: 'conversation' },
    });

    invokeMock.mockRejectedValueOnce({
      code: 'VALIDATION_ERROR',
      message: 'Command input failed validation',
      context: { operation: 'conversation_list', field: 'cursor' },
    });
    await expect(new TauriConversationCatalogService().list(
      conversationListInput('D:/code/NonaCode', 'bad-cursor'),
    )).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      context: { operation: 'conversation_list', field: 'cursor' },
    });

    invokeMock.mockRejectedValueOnce('legacy conversation failure');
    await expect(new TauriConversationCatalogService().list(
      conversationListInput('D:/code/NonaCode'),
    )).rejects.toMatchObject({
      code: 'IPC_ERROR',
      message: 'legacy conversation failure',
    });
  });

  it('maps chat transcript pages and locks the command payload', async () => {
    invokeMock.mockResolvedValueOnce(createChatTranscriptPagePayload());

    const page = await new TauriChatTranscriptService().listMessages(
      chatTranscriptInput('D:/code/NonaCode', 'conversation-1', '4', 10),
    );
    expect(page).toEqual(createChatTranscriptPagePayload());
    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).toHaveBeenCalledWith('chat_transcript_list_messages', {
      workspacePath: 'D:/code/NonaCode',
      conversationId: 'conversation-1',
      cursor: '4',
      limit: 10,
    });
  });

  it('normalizes omitted chat transcript cursor and limit to null arguments', async () => {
    invokeMock.mockResolvedValueOnce(createChatTranscriptPagePayload());

    await new TauriChatTranscriptService().listMessages(
      chatTranscriptInput('D:/code/NonaCode', 'conversation-1'),
    );
    expect(invokeMock).toHaveBeenCalledWith('chat_transcript_list_messages', {
      workspacePath: 'D:/code/NonaCode',
      conversationId: 'conversation-1',
      cursor: null,
      limit: null,
    });
  });

  it('normalizes malformed chat transcript payloads as stable IPC errors', async () => {
    const payload = createChatTranscriptPagePayload();
    invokeMock.mockResolvedValueOnce({
      ...payload,
      items: [{ ...payload.items[0], role: 'system' }],
    });

    await expect(new TauriChatTranscriptService().listMessages(
      chatTranscriptInput('D:/code/NonaCode', 'conversation-1'),
    )).rejects.toMatchObject({ code: 'IPC_ERROR' });
  });

  it('preserves structured chat transcript rejections and normalizes legacy strings', async () => {
    invokeMock.mockRejectedValueOnce({
      code: 'VALIDATION_ERROR',
      message: 'Command input is invalid',
      context: { operation: 'chat_transcript_list_messages', field: 'cursor' },
    });
    await expect(new TauriChatTranscriptService().listMessages(
      chatTranscriptInput('D:/code/NonaCode', 'conversation-1', 'bad-cursor'),
    )).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      message: 'Command input is invalid',
      context: { operation: 'chat_transcript_list_messages', field: 'cursor' },
    });

    invokeMock.mockRejectedValueOnce({
      code: 'UNKNOWN_ERROR',
      message: 'Command failed',
      context: { operation: 'chat_transcript_list_messages' },
    });
    await expect(new TauriChatTranscriptService().listMessages(
      chatTranscriptInput('D:/code/NonaCode', 'conversation-corrupt'),
    )).rejects.toMatchObject({
      code: 'UNKNOWN_ERROR',
      context: { operation: 'chat_transcript_list_messages' },
    });

    invokeMock.mockRejectedValueOnce('legacy transcript failure');
    await expect(new TauriChatTranscriptService().listMessages(
      chatTranscriptInput('D:/code/NonaCode', 'conversation-1'),
    )).rejects.toMatchObject({
      code: 'IPC_ERROR',
      message: 'legacy transcript failure',
    });
  });

  it('maps history search pages and locks the command payload', async () => {
    invokeMock.mockResolvedValueOnce(createHistorySearchPagePayload());

    const page = await new TauriHistorySearchService().search(
      historySearchInput('D:/code/NonaCode', 'test query', 'conversation-1', '3', 5),
    );
    expect(page.workspacePath).toBe('D:/code/NonaCode');
    expect(page.query).toBe('test query');
    expect(page.conversationId).toBe('conversation-1');
    expect(page.items).toHaveLength(1);
    expect(page.nextCursor).toBe('3');
    expect(invokeMock).toHaveBeenCalledWith('history_search_search', {
      workspacePath: 'D:/code/NonaCode',
      query: 'test query',
      conversationId: 'conversation-1',
      cursor: '3',
      limit: 5,
    });
  });

  it('normalizes omitted history search optional fields to null', async () => {
    invokeMock.mockResolvedValueOnce(createHistorySearchPagePayload());

    await new TauriHistorySearchService().search(
      historySearchInput('D:/code/NonaCode', 'test'),
    );
    expect(invokeMock).toHaveBeenCalledWith('history_search_search', {
      workspacePath: 'D:/code/NonaCode',
      query: 'test',
      conversationId: null,
      cursor: null,
      limit: null,
    });
  });

  it('maps history segment payloads and locks the command arguments', async () => {
    invokeMock.mockResolvedValueOnce(createHistoryMessageSegmentPayload());

    const segment = await new TauriHistorySearchService().loadSegment(
      loadHistorySegmentInput('D:/code/NonaCode', { conversationId: 'conversation-1', messageId: 'msg-2', sequence: 1 }, 2),
    );
    expect(segment.conversationTitle).toBe('Test Conversation');
    expect(segment.targetMessageId).toBe('msg-2');
    expect(segment.messages).toHaveLength(3);
    expect(invokeMock).toHaveBeenCalledWith('history_search_load_segment', {
      workspacePath: 'D:/code/NonaCode',
      conversationId: 'conversation-1',
      messageId: 'msg-2',
      sequence: 1,
      radius: 2,
    });
  });

  it('normalizes omitted history segment radius to null', async () => {
    invokeMock.mockResolvedValueOnce(createHistoryMessageSegmentPayload());

    await new TauriHistorySearchService().loadSegment(
      loadHistorySegmentInput('D:/code/NonaCode', { conversationId: 'conversation-1', messageId: 'msg-1', sequence: 0 }),
    );
    expect(invokeMock).toHaveBeenCalledWith('history_search_load_segment', {
      workspacePath: 'D:/code/NonaCode',
      conversationId: 'conversation-1',
      messageId: 'msg-1',
      sequence: 0,
      radius: null,
    });
  });

  it('preserves structured history search rejections and normalizes legacy strings', async () => {
    invokeMock.mockRejectedValueOnce({
      code: 'VALIDATION_ERROR',
      message: 'Command input failed validation',
      context: { operation: 'history_search_search', field: 'query' },
    });
    await expect(new TauriHistorySearchService().search(
      historySearchInput('D:/code/NonaCode', ''),
    )).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      context: { operation: 'history_search_search', field: 'query' },
    });

    invokeMock.mockRejectedValueOnce({
      code: 'NOT_FOUND',
      message: 'Requested resource was not found',
      context: { operation: 'history_search_load_segment', resource: 'message' },
    });
    await expect(new TauriHistorySearchService().loadSegment(
      loadHistorySegmentInput('D:/code/NonaCode', { conversationId: 'conv1', messageId: 'missing', sequence: 0 }),
    )).rejects.toMatchObject({
      code: 'NOT_FOUND',
      context: { operation: 'history_search_load_segment', resource: 'message' },
    });

    invokeMock.mockRejectedValueOnce('legacy history search failure');
    await expect(new TauriHistorySearchService().search(
      historySearchInput('D:/code/NonaCode', 'test'),
    )).rejects.toMatchObject({
      code: 'IPC_ERROR',
      message: 'legacy history search failure',
    });
  });

  it('normalizes malformed history search payloads as stable IPC errors', async () => {
    const payload = createHistorySearchPagePayload();
    invokeMock.mockResolvedValueOnce({
      ...payload,
      items: [{ ...payload.items[0], snippet: { text: 'test' } }], // missing matchStart/matchEnd
    });

    await expect(new TauriHistorySearchService().search(
      historySearchInput('D:/code/NonaCode', 'test'),
    )).rejects.toMatchObject({ code: 'IPC_ERROR' });
  });

  it('maps provider settings loads and locks every command payload', async () => {
    const snapshot = createProviderModelSettingsFixture();
    const preview = createProviderImportPreviewPayload();
    const service = new TauriProviderModelSettingsService();
    const mutation = {
      action: 'update-provider' as const,
      expectedRevision: 1,
      providerId: 'anthropic',
      displayName: 'Anthropic Updated',
      baseUrl: 'https://api.anthropic.com',
    };
    const sourceText = '{"version":1,"providers":[]}';
    invokeMock
      .mockResolvedValueOnce(snapshot)
      .mockResolvedValueOnce({ ...snapshot, revision: 2 })
      .mockResolvedValueOnce(preview)
      .mockResolvedValueOnce({
        snapshot: { ...snapshot, revision: 2 },
        clearedRoles: ['review'],
      });

    await expect(service.loadSettings()).resolves.toEqual(snapshot);
    await expect(service.mutateSettings(mutation)).resolves.toMatchObject({ revision: 2 });
    await expect(service.previewImport({ sourceText })).resolves.toEqual(preview);
    await expect(service.applyImport({
      previewId: preview.id,
      expectedRevision: 1,
    })).resolves.toMatchObject({ snapshot: { revision: 2 }, clearedRoles: ['review'] });

    expect(invokeMock.mock.calls).toEqual([
      ['provider_model_settings_load'],
      ['provider_model_settings_mutate', { input: mutation }],
      ['provider_model_settings_preview_import', { input: { sourceText } }],
      ['provider_model_settings_apply_import', {
        input: { previewId: preview.id, expectedRevision: 1 },
      }],
    ]);
  });

  it('discovers provider models through the closed IPC DTO and maps capacities', async () => {
    const service = new TauriProviderModelSettingsService();
    invokeMock.mockResolvedValueOnce({
      models: [
        {
          id: 'vendor/model',
          label: 'Vendor model',
          contextWindow: 256_000,
          maxTokens: 32_000,
          protocolSuggestion: {
            protocol: 'openai-completions',
            source: 'global-model-consensus',
            catalogVersion: 'v1-earendil-works-pi-ai-0.84.2',
          },
        },
        {
          id: 'vendor/unknown',
          label: null,
          contextWindow: null,
          maxTokens: null,
          protocolSuggestion: null,
        },
      ],
    });

    await expect(service.discoverModels({
      providerId: 'custom-provider',
      baseUrl: 'https://models.example.test/v1',
      credential: 'temporary-secret',
    })).resolves.toEqual({
      models: [
        {
          id: 'vendor/model',
          label: 'Vendor model',
          contextWindow: 256_000,
          maxTokens: 32_000,
          protocolSuggestion: {
            protocol: 'openai-completions',
            source: 'global-model-consensus',
            catalogVersion: 'v1-earendil-works-pi-ai-0.84.2',
          },
        },
        {
          id: 'vendor/unknown',
          label: null,
          contextWindow: null,
          maxTokens: null,
          protocolSuggestion: null,
        },
      ],
    });

    expect(invokeMock).toHaveBeenCalledWith('provider_model_settings_discover_models', {
      input: {
        providerId: 'custom-provider',
        baseUrl: 'https://models.example.test/v1',
        credential: 'temporary-secret',
      },
    });
  });

  it('projects provider mutation and import inputs onto closed IPC DTOs', async () => {
    const snapshot = createProviderModelSettingsFixture();
    const preview = createProviderImportPreviewPayload();
    const service = new TauriProviderModelSettingsService();
    invokeMock
      .mockResolvedValueOnce(snapshot)
      .mockResolvedValueOnce(snapshot)
      .mockResolvedValueOnce(snapshot)
      .mockResolvedValueOnce(preview)
      .mockResolvedValueOnce({ snapshot, clearedRoles: [] });

    await service.mutateSettings({
      action: 'update-provider',
      expectedRevision: 1,
      providerId: 'anthropic',
      displayName: 'Anthropic',
      baseUrl: 'https://api.anthropic.com',
      sourceText: 'must-not-cross-ipc',
      secret: 'must-not-cross-ipc',
    } as never);
    await service.mutateSettings({
      action: 'create-provider',
      expectedRevision: 1,
      provider: {
        id: 'custom-provider',
        displayName: 'Custom Provider',
        baseUrl: 'https://custom.example.test',
        secret: 'nested-must-not-cross-ipc',
      },
    } as never);
    await service.mutateSettings({
      action: 'upsert-model',
      expectedRevision: 1,
      providerId: 'custom-provider',
      model: {
        id: 'custom-model',
        label: 'Custom Model',
        description: '',
        enabled: true,
        protocol: 'openai-completions',
        secret: 'nested-must-not-cross-ipc',
      },
    } as never);
    await service.previewImport({
      sourceText: '{"version":1,"providers":[]}',
      secret: 'must-not-cross-ipc',
      previewId: 'must-not-cross-ipc',
    } as never);
    await service.applyImport({
      previewId: preview.id,
      expectedRevision: 1,
      sourceText: 'must-not-cross-ipc',
      secret: 'must-not-cross-ipc',
    } as never);

    expect(invokeMock.mock.calls).toEqual([
      ['provider_model_settings_mutate', {
        input: {
          action: 'update-provider',
          expectedRevision: 1,
          providerId: 'anthropic',
          displayName: 'Anthropic',
          baseUrl: 'https://api.anthropic.com',
        },
      }],
      ['provider_model_settings_mutate', {
        input: {
          action: 'create-provider',
          expectedRevision: 1,
          provider: {
            id: 'custom-provider',
            displayName: 'Custom Provider',
            baseUrl: 'https://custom.example.test',
          },
        },
      }],
      ['provider_model_settings_mutate', {
        input: {
          action: 'upsert-model',
          expectedRevision: 1,
          providerId: 'custom-provider',
          model: {
            id: 'custom-model',
            label: 'Custom Model',
            description: '',
            enabled: true,
            protocol: 'openai-completions',
          },
        },
      }],
      ['provider_model_settings_preview_import', {
        input: { sourceText: '{"version":1,"providers":[]}' },
      }],
      ['provider_model_settings_apply_import', {
        input: { previewId: preview.id, expectedRevision: 1 },
      }],
    ]);
  });

  it('normalizes malformed provider settings payloads as redacted IPC errors', async () => {
    const payload = createProviderModelSettingsFixture();
    invokeMock.mockResolvedValueOnce({ ...payload, defaultModelId: 'claude-opus' });

    await expect(new TauriProviderModelSettingsService().loadSettings()).rejects.toMatchObject({
      code: 'IPC_ERROR',
      message: 'Provider settings command failed',
    });
  });

  it('preserves provider settings error codes while redacting structured and legacy text', async () => {
    const service = new TauriProviderModelSettingsService();
    const secret = 'credential-secret-from-legacy-backend';
    invokeMock.mockRejectedValueOnce({
      code: 'VALIDATION_ERROR',
      message: `Invalid credential ${secret}`,
      context: { field: secret },
    });
    const structured = await service.mutateSettings({
      action: 'set-credential',
      expectedRevision: 1,
      providerId: 'anthropic',
      secret,
    }).catch((error: unknown) => error);
    expect(structured).toMatchObject({
      code: 'VALIDATION_ERROR',
      message: 'Command input is invalid',
    });
    expect(structured).toHaveProperty('context', undefined);
    expect(String(structured)).not.toContain(secret);

    invokeMock.mockRejectedValueOnce(`legacy provider failure ${secret}`);
    const legacy = await service.previewImport({ sourceText: secret }).catch((error: unknown) => error);
    expect(legacy).toMatchObject({
      code: 'IPC_ERROR',
      message: 'Provider settings command failed',
    });
    expect(String(legacy)).not.toContain(secret);
  });

  it('maps Cron task loads and locks every command payload', async () => {
    const snapshot = createCronTaskSnapshotPayload();
    const service = new TauriCronTaskService();
    const draft: CronTaskDraft = {
      name: 'Workspace backup',
      description: null,
      cronExpression: '30 9 * * *',
      remainingRuns: 2,
      action: { kind: 'bash', script: 'pnpm backup', workingDirectory: '/workspace' },
    };
    const create = createCronTaskCreateInput(1, draft, true);
    const current = snapshot.tasks[0] as { id: string; revision: number };
    const update = createCronTaskUpdateInput(
      { id: current.id, revision: current.revision },
      1,
      draft,
    );
    const disable = createCronTaskTargetInput('disable', current, 1);
    invokeMock
      .mockResolvedValueOnce(snapshot)
      .mockResolvedValueOnce({ action: 'create', taskId: 'cron-created', snapshot: { ...snapshot, catalogRevision: 2 } })
      .mockResolvedValueOnce({ action: 'update', taskId: current.id, snapshot: { ...snapshot, catalogRevision: 2 } })
      .mockResolvedValueOnce({ action: 'disable', taskId: current.id, snapshot: { ...snapshot, catalogRevision: 2 } });

    await expect(service.load()).resolves.toEqual(snapshot);
    await expect(service.create(create)).resolves.toMatchObject({ action: 'create' });
    await expect(service.update(update)).resolves.toMatchObject({ action: 'update' });
    await expect(service.disable(disable)).resolves.toMatchObject({ action: 'disable' });

    expect(invokeMock.mock.calls).toEqual([
      ['cron_task_load'],
      ['cron_task_create', { input: createPayload('create', {
        expectedCatalogRevision: 1,
        enabled: true,
        draft: draftPayload(draft),
      }) }],
      ['cron_task_update', { input: createPayload('update', {
        taskId: current.id,
        expectedCatalogRevision: 1,
        expectedTaskRevision: current.revision,
        draft: draftPayload(draft),
      }) }],
      ['cron_task_disable', { input: createPayload('disable', {
        taskId: current.id,
        expectedCatalogRevision: 1,
        expectedTaskRevision: current.revision,
      }) }],
    ]);
  });

  it('projects Cron task mutation inputs onto closed IPC DTOs', async () => {
    const snapshot = createCronTaskSnapshotPayload();
    const service = new TauriCronTaskService();
    const current = snapshot.tasks[0] as { id: string; revision: number };
    invokeMock.mockResolvedValue({
      action: 'create',
      taskId: 'cron-poisoned',
      snapshot,
    });

    await service.create({
      action: 'create',
      expectedCatalogRevision: 1,
      enabled: false,
      draft: {
        name: 'Poisoned',
        description: null,
        cronExpression: '0 0 * * *',
        remainingRuns: 1,
        action: {
          kind: 'http',
          method: 'POST',
          url: 'https://fixtures.invalid',
          headers: [{
            name: 'Authorization',
            value: 'declared-header-value',
            secret: 'must-not-cross-ipc',
          }],
          body: 'declared-body',
          secret: 'action-secret-must-not-cross-ipc',
        },
        secret: 'draft-secret-must-not-cross-ipc',
      },
      secret: 'input-secret-must-not-cross-ipc',
    } as never);
    await service.enable(createCronTaskTargetInput('enable', current, 1));

    const createCall = invokeMock.mock.calls[0][1] as { input: Record<string, unknown> };
    const serialized = JSON.stringify(createCall);
    expect(serialized).not.toContain('must-not-cross-ipc');
    expect(serialized).not.toContain('draft-secret');
    expect(serialized).not.toContain('action-secret');
    expect(serialized).not.toContain('input-secret');
    expect(serialized).toContain('declared-header-value');
    expect(serialized).toContain('declared-body');
    const draft = createCall.input.draft as Record<string, unknown>;
    expect(draft.action).toEqual({
      kind: 'http',
      method: 'POST',
      url: 'https://fixtures.invalid',
      headers: [{ name: 'Authorization', value: 'declared-header-value' }],
      body: 'declared-body',
    });
    expect(invokeMock.mock.calls[1]).toEqual([
      'cron_task_enable',
      { input: { action: 'enable', taskId: current.id, expectedCatalogRevision: 1, expectedTaskRevision: current.revision } },
    ]);
  });

  it('normalizes malformed Cron task payloads as redacted IPC errors', async () => {
    const payload = createCronTaskSnapshotPayload();
    invokeMock.mockResolvedValueOnce({ ...payload, catalogRevision: '1' });

    await expect(new TauriCronTaskService().load()).rejects.toMatchObject({
      code: 'IPC_ERROR',
      message: 'Cron task command failed',
    });
  });

  it('preserves Cron task error codes while redacting structured and legacy text', async () => {
    const service = new TauriCronTaskService();
    const secret = 'cron-header-secret-from-legacy-backend';
    invokeMock.mockRejectedValueOnce({
      code: 'VALIDATION_ERROR',
      message: `Invalid header ${secret}`,
      context: { field: secret },
    });
    const structured = await service.create({
      action: 'create',
      expectedCatalogRevision: 1,
      enabled: false,
      draft: {
        name: 'Task',
        description: null,
        cronExpression: '0 0 * * *',
        remainingRuns: null,
        action: { kind: 'bash', script: 'echo hi', workingDirectory: null },
      },
    }).catch((error: unknown) => error);
    expect(structured).toMatchObject({
      code: 'VALIDATION_ERROR',
      message: 'Cron task input is invalid',
    });
    expect(structured).toHaveProperty('context', undefined);
    expect(String(structured)).not.toContain(secret);

    invokeMock.mockRejectedValueOnce(`legacy cron failure ${secret}`);
    const legacy = await service.load().catch((error: unknown) => error);
    expect(legacy).toMatchObject({
      code: 'IPC_ERROR',
      message: 'Cron task command failed',
    });
    expect(String(legacy)).not.toContain(secret);
  });

  it('advertises Cron task catalog reset as unavailable without invoking transport', () => {
    const service = new TauriCronTaskService();
    expect(() => service.reset()).toThrow(/not supported/i);
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('maps Cron run loads and locks every command payload', async () => {
    const snapshot = createCronRunSnapshotPayload();
    const service = new TauriCronRunService();
    const task = snapshot.taskSnapshot.tasks[0] as { id: string; revision: number };
    const run = createCronRunInput(task, 1);
    const retry = createCronRunRetryInput(task, 1, 'cron-run-http-1');
    const mutationResult = {
      action: 'run',
      run: snapshot.runs[0],
      taskSnapshot: snapshot.taskSnapshot,
      history: { ...snapshot.history, historyRevision: 2 },
    };
    invokeMock
      .mockResolvedValueOnce(snapshot.history)
      .mockResolvedValueOnce(mutationResult)
      .mockResolvedValueOnce({ ...mutationResult, action: 'retry' });

    await expect(service.load()).resolves.toEqual(snapshot.history);
    await expect(service.run(run)).resolves.toMatchObject({ action: 'run' });
    await expect(service.retry(retry)).resolves.toMatchObject({ action: 'retry' });

    expect(invokeMock.mock.calls).toEqual([
      ['cron_run_load', { taskId: null, status: null }],
      ['cron_run_run', { input: {
        action: 'run',
        taskId: task.id,
        expectedCatalogRevision: 1,
        expectedTaskRevision: task.revision,
        trigger: 'manual',
      } }],
      ['cron_run_retry', { input: {
        action: 'retry',
        taskId: task.id,
        expectedCatalogRevision: 1,
        expectedTaskRevision: task.revision,
        originalRunId: 'cron-run-http-1',
        trigger: 'retry',
      } }],
    ]);
  });

  it('forwards the Cron run history filter as explicit null arguments', async () => {
    const service = new TauriCronRunService();
    invokeMock.mockResolvedValue(createCronRunSnapshotPayload().history);

    await expect(service.load('cron-workspace-check', 'failed')).resolves.toBeDefined();
    await expect(service.load(null, null)).resolves.toBeDefined();

    expect(invokeMock.mock.calls).toEqual([
      ['cron_run_load', { taskId: 'cron-workspace-check', status: 'failed' }],
      ['cron_run_load', { taskId: null, status: null }],
    ]);
  });

  it('projects Cron run mutation inputs onto closed IPC DTOs', async () => {
    const payload = createCronRunSnapshotPayload();
    const service = new TauriCronRunService();
    invokeMock.mockResolvedValue({
      action: 'run',
      run: payload.runs[0],
      taskSnapshot: payload.taskSnapshot,
      history: payload.history,
    });

    await service.run({
      action: 'run',
      taskId: 'cron-workspace-check',
      expectedCatalogRevision: 1,
      expectedTaskRevision: 1,
      trigger: 'manual',
      secret: 'input-secret-must-not-cross-ipc',
    } as never);
    await service.retry({
      action: 'retry',
      taskId: 'cron-workspace-check',
      expectedCatalogRevision: 1,
      expectedTaskRevision: 1,
      originalRunId: 'cron-run-http-1',
      trigger: 'retry',
      secret: 'retry-secret-must-not-cross-ipc',
    } as never);

    expect(invokeMock.mock.calls[0]).toEqual([
      'cron_run_run',
      { input: {
        action: 'run',
        taskId: 'cron-workspace-check',
        expectedCatalogRevision: 1,
        expectedTaskRevision: 1,
        trigger: 'manual',
      } },
    ]);
    expect(invokeMock.mock.calls[1]).toEqual([
      'cron_run_retry',
      { input: {
        action: 'retry',
        taskId: 'cron-workspace-check',
        expectedCatalogRevision: 1,
        expectedTaskRevision: 1,
        originalRunId: 'cron-run-http-1',
        trigger: 'retry',
      } },
    ]);
    expect(JSON.stringify(invokeMock.mock.calls)).not.toContain('must-not-cross-ipc');
  });

  it('normalizes malformed Cron run payloads as redacted IPC errors', async () => {
    const payload = createCronRunSnapshotPayload();
    invokeMock.mockResolvedValueOnce({ ...payload.history, historyRevision: '1' });

    await expect(new TauriCronRunService().load()).rejects.toMatchObject({
      code: 'IPC_ERROR',
      message: 'Cron run command failed',
    });
  });

  it('preserves Cron run error codes while redacting structured and legacy text', async () => {
    const service = new TauriCronRunService();
    const secret = 'cron-run-secret-from-legacy-backend';
    invokeMock.mockRejectedValueOnce({
      code: 'NOT_FOUND',
      message: `Missing run ${secret}`,
      context: { field: secret },
    });
    const structured = await service.retry({
      action: 'retry',
      taskId: 'cron-workspace-check',
      expectedCatalogRevision: 1,
      expectedTaskRevision: 1,
      originalRunId: 'cron-run-http-1',
      trigger: 'retry',
    }).catch((error: unknown) => error);
    expect(structured).toMatchObject({
      code: 'NOT_FOUND',
      message: 'Requested Cron run resource was not found',
    });
    expect(structured).toHaveProperty('context', undefined);
    expect(String(structured)).not.toContain(secret);

    invokeMock.mockRejectedValueOnce(`legacy cron run failure ${secret}`);
    const legacy = await service.load().catch((error: unknown) => error);
    expect(legacy).toMatchObject({
      code: 'IPC_ERROR',
      message: 'Cron run command failed',
    });
    expect(String(legacy)).not.toContain(secret);
  });

  it('routes Cron Prompt handoff through the real command with a closed DTO', async () => {
    const snapshot = createCronRunSnapshotPayload();
    const promptRun: Record<string, unknown> = {
      id: 'cron-run-prompt-1',
      taskId: 'cron-prompt-review',
      taskRevision: 1,
      attempt: 1,
      trigger: 'manual',
      retryOf: null,
      status: 'succeeded',
      startedAt: '2026-07-17T16:00:00.000Z',
      completedAt: '2026-07-17T16:00:00.000Z',
      durationMs: 16,
      logs: [{
        timestamp: '2026-07-17T16:00:00.000Z',
        level: 'info',
        message: 'Mock Prompt action is ready for conversation handoff.',
      }],
      result: {
        kind: 'prompt',
        handoffAvailable: true,
        summary: 'Prompt accepted by the Mock runtime; assistant execution remains disabled.',
      },
      failure: null,
      handoff: {
        workspacePath: '/mock/workspace',
        conversationId: 'conversation-handoff',
        messageId: 'message-user-handoff',
        acceptedAt: '2026-07-23T10:00:00.000Z',
      },
    };
    invokeMock.mockResolvedValue({
      run: promptRun,
      history: {
        ...snapshot.history,
        historyRevision: 2,
        runs: [promptRun, ...snapshot.runs],
      },
      taskSnapshot: snapshot.taskSnapshot,
      workspacePath: '/mock/workspace',
      conversationId: 'conversation-handoff',
      messageId: 'message-user-handoff',
    });

    const result = await new TauriCronRunService().handoff({
      action: 'handoff',
      runId: 'cron-run-prompt-1',
      expectedHistoryRevision: 2,
      workspacePath: '/mock/workspace',
      conversationId: null,
      secret: 'handoff-secret-must-not-cross-ipc',
    } as never);

    expect(result).toMatchObject({
      workspacePath: '/mock/workspace',
      conversationId: 'conversation-handoff',
      messageId: 'message-user-handoff',
    });
    expect(invokeMock.mock.calls).toEqual([
      ['cron_run_handoff', { input: {
        action: 'handoff',
        runId: 'cron-run-prompt-1',
        expectedHistoryRevision: 2,
        workspacePath: '/mock/workspace',
        conversationId: null,
      } }],
    ]);
    expect(JSON.stringify(invokeMock.mock.calls)).not.toContain('must-not-cross-ipc');
  });

  it('advertises Cron run history reset as unavailable without invoking transport', () => {
    const service = new TauriCronRunService();
    expect(() => service.reset()).toThrow(/not supported/i);
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('maps Agent catalog and Delegation commands with exact camelCase arguments', async () => {
    const snapshot = createConfigAgentSnapshotPayload();
    const receipt = createDelegationReceiptPayload(snapshot);
    const catalog = new TauriAgentCatalogService();
    const delegation = new TauriDelegationService();
    const mutation = {
      action: 'set-route-enabled' as const,
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      routeId: 'route-research',
      enabled: false,
    };
    const request = {
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      routeId: 'route-research',
      taskSummary: 'Collect source-backed evidence.',
    };
    invokeMock
      .mockResolvedValueOnce(snapshot)
      .mockResolvedValueOnce(snapshot)
      .mockResolvedValueOnce(receipt);

    await expect(catalog.loadCatalog()).resolves.toEqual(snapshot);
    await expect(catalog.mutateCatalog(mutation)).resolves.toEqual(snapshot);
    await expect(delegation.testDelegation(request)).resolves.toEqual(receipt);

    expect(invokeMock.mock.calls).toEqual([
      ['agent_catalog_load'],
      ['agent_catalog_mutate', { input: mutation }],
      ['delegation_test', { input: request }],
    ]);
  });

  it('projects all nine Agent mutations and Delegation requests onto closed IPC DTOs', async () => {
    const snapshot = createConfigAgentSnapshotPayload();
    const receipt = createDelegationReceiptPayload(snapshot);
    const catalog = new TauriAgentCatalogService();
    const delegation = new TauriDelegationService();
    invokeMock.mockResolvedValue(snapshot);

    const common = { expectedRevision: 1, expectedModelCatalogRevision: 1 };
    const mutations = [
      {
        input: {
          action: 'create-template',
          ...common,
          template: {
            id: 'qa-specialist',
            kind: 'subagent',
            enabled: true,
            displayName: 'QA Specialist',
            role: 'Checks behavior',
            description: 'Private description',
            instructions: 'Private instructions',
            preferredModelId: 'claude-sonnet',
            secret: 'nested-must-not-cross-ipc',
          },
          retryMetadata: 'must-not-cross-ipc',
        },
        expected: {
          action: 'create-template',
          ...common,
          template: {
            id: 'qa-specialist',
            kind: 'subagent',
            enabled: true,
            displayName: 'QA Specialist',
            role: 'Checks behavior',
            description: 'Private description',
            instructions: 'Private instructions',
            preferredModelId: 'claude-sonnet',
          },
        },
      },
      {
        input: {
          action: 'update-template',
          ...common,
          templateId: 'research-specialist',
          displayName: 'Research Specialist',
          role: 'Collects evidence',
          description: 'Private description',
          instructions: 'Private instructions',
          preferredModelId: 'gemini-pro',
          secret: 'must-not-cross-ipc',
        },
        expected: {
          action: 'update-template',
          ...common,
          templateId: 'research-specialist',
          displayName: 'Research Specialist',
          role: 'Collects evidence',
          description: 'Private description',
          instructions: 'Private instructions',
          preferredModelId: 'gemini-pro',
        },
      },
      {
        input: {
          action: 'set-template-enabled', ...common, templateId: 'research-specialist', enabled: false,
          secret: 'must-not-cross-ipc',
        },
        expected: {
          action: 'set-template-enabled', ...common, templateId: 'research-specialist', enabled: false,
        },
      },
      {
        input: {
          action: 'remove-template', ...common, templateId: 'release-notes-specialist',
          secret: 'must-not-cross-ipc',
        },
        expected: { action: 'remove-template', ...common, templateId: 'release-notes-specialist' },
      },
      {
        input: {
          action: 'set-default-orchestrator', ...common, templateId: 'orchestrator-main',
          secret: 'must-not-cross-ipc',
        },
        expected: { action: 'set-default-orchestrator', ...common, templateId: 'orchestrator-main' },
      },
      {
        input: {
          action: 'create-route',
          ...common,
          route: {
            id: 'route-release',
            label: 'Private route label',
            enabled: true,
            sourceAgentId: 'orchestrator-main',
            targetAgentId: 'release-notes-specialist',
            triggerPolicy: 'confirm',
            secret: 'nested-must-not-cross-ipc',
          },
          secret: 'must-not-cross-ipc',
        },
        expected: {
          action: 'create-route',
          ...common,
          route: {
            id: 'route-release',
            label: 'Private route label',
            enabled: true,
            sourceAgentId: 'orchestrator-main',
            targetAgentId: 'release-notes-specialist',
            triggerPolicy: 'confirm',
          },
        },
      },
      {
        input: {
          action: 'update-route',
          ...common,
          routeId: 'route-research',
          label: 'Private route label',
          sourceAgentId: 'orchestrator-main',
          targetAgentId: 'research-specialist',
          triggerPolicy: 'explicit',
          secret: 'must-not-cross-ipc',
        },
        expected: {
          action: 'update-route',
          ...common,
          routeId: 'route-research',
          label: 'Private route label',
          sourceAgentId: 'orchestrator-main',
          targetAgentId: 'research-specialist',
          triggerPolicy: 'explicit',
        },
      },
      {
        input: {
          action: 'set-route-enabled', ...common, routeId: 'route-research', enabled: false,
          secret: 'must-not-cross-ipc',
        },
        expected: {
          action: 'set-route-enabled', ...common, routeId: 'route-research', enabled: false,
        },
      },
      {
        input: {
          action: 'remove-route', ...common, routeId: 'route-research', secret: 'must-not-cross-ipc',
        },
        expected: { action: 'remove-route', ...common, routeId: 'route-research' },
      },
    ] as const;

    for (const mutation of mutations) {
      await catalog.mutateCatalog(mutation.input as never);
    }
    invokeMock.mockResolvedValueOnce(receipt);
    await delegation.testDelegation({
      ...common,
      routeId: 'route-research',
      taskSummary: 'Private task summary',
      instructions: 'must-not-cross-ipc',
      secret: 'must-not-cross-ipc',
    } as never);

    expect(invokeMock.mock.calls).toEqual([
      ...mutations.map(({ expected }) => ['agent_catalog_mutate', { input: expected }]),
      ['delegation_test', {
        input: {
          ...common,
          routeId: 'route-research',
          taskSummary: 'Private task summary',
        },
      }],
    ]);
  });

  it('redacts Agent and Delegation errors, contexts, legacy text, and hostile values', async () => {
    const catalog = new TauriAgentCatalogService();
    const delegation = new TauriDelegationService();
    const privateText = 'private-authored-agent-content';
    invokeMock.mockRejectedValueOnce({
      code: 'VALIDATION_ERROR',
      message: `Invalid instructions ${privateText}`,
      context: { field: privateText },
    });
    const catalogError = await catalog.mutateCatalog({
      action: 'update-template',
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      templateId: 'research-specialist',
      displayName: 'Research Specialist',
      role: privateText,
      description: privateText,
      instructions: privateText,
      preferredModelId: 'gemini-pro',
    }).catch((error: unknown) => error);
    expect(catalogError).toMatchObject({
      code: 'VALIDATION_ERROR',
      message: 'Agent catalog input is invalid',
    });
    expect(catalogError).toHaveProperty('context', undefined);
    expect(String(catalogError)).not.toContain(privateText);

    invokeMock.mockRejectedValueOnce(`legacy delegation failure ${privateText}`);
    const delegationError = await delegation.testDelegation({
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      routeId: 'route-research',
      taskSummary: privateText,
    }).catch((error: unknown) => error);
    expect(delegationError).toMatchObject({ code: 'IPC_ERROR', message: 'Delegation command failed' });
    expect(delegationError).toHaveProperty('context', undefined);
    expect(String(delegationError)).not.toContain(privateText);

    const hostile = new Proxy({}, {
      getPrototypeOf() {
        throw new Error(privateText);
      },
    });
    invokeMock.mockRejectedValueOnce(hostile);
    const hostileError = await catalog.loadCatalog().catch((error: unknown) => error);
    expect(hostileError).toMatchObject({ code: 'IPC_ERROR', message: 'Agent catalog command failed' });
    expect(String(hostileError)).not.toContain(privateText);
  });
});

function createProviderImportPreviewPayload() {
  return {
    id: 'provider-import-1',
    baseRevision: 1,
    canApply: true,
    hasChanges: true,
    counts: {
      providersCreated: 1,
      providersUpdated: 0,
      modelsCreated: 1,
      modelsUpdated: 0,
      unchanged: 0,
      credentialChanges: 0,
    },
    conflicts: [],
    warnings: [{
      code: 'non-destructive',
      message: 'Omitted entries remain unchanged.',
      providerId: null,
      modelId: null,
    }],
    clearedRoles: [],
  };
}

function createConfigAgentSnapshotPayload(): AgentSettingsSnapshot {
  const snapshot = projectAgentSettingsSnapshot(
    createAgentSettingsFixture(),
    createProviderModelSettingsFixture(),
  );
  return {
    ...snapshot,
    capabilities: { ...snapshot.capabilities, persistence: 'config' },
    availableModels: snapshot.availableModels.map((model) => ({ ...model })),
    templates: snapshot.templates.map((template) => ({ ...template })),
    routes: snapshot.routes.map((route) => ({ ...route })),
  };
}

function createDelegationReceiptPayload(snapshot: AgentSettingsSnapshot): DelegationReceipt {
  const route = snapshot.routes[0];
  const source = snapshot.templates.find((template) => template.id === route.sourceAgentId);
  const target = snapshot.templates.find((template) => template.id === route.targetAgentId);
  const effectiveTargetModel = snapshot.availableModels.find(
    (model) => model.id === target?.effectiveModelId,
  );
  if (!source || !target || !effectiveTargetModel) throw new Error('Agent fixture is inconsistent');
  return {
    id: 'delegation-receipt-00000000-0000-4000-8000-000000000001',
    createdAt: '2026-07-28T12:34:56.789Z',
    outcome: 'simulated',
    executionOccurred: false,
    agentRevision: snapshot.revision,
    modelCatalogRevision: snapshot.modelCatalogRevision,
    route: { ...route },
    source: { id: source.id, kind: source.kind, displayName: source.displayName, role: source.role },
    target: { id: target.id, kind: target.kind, displayName: target.displayName, role: target.role },
    effectiveTargetModel: { ...effectiveTargetModel },
    taskSummary: 'Collect source-backed evidence.',
  };
}

describe('Tauri file tree and workspace document transport', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('maps file tree load responses and preserves the command and arguments', async () => {
    invokeMock.mockResolvedValueOnce(createFileTreeSnapshotPayload());

    const snapshot = await new TauriFileTreeService().load(fileTreeScopeInput('C:/mock/workspace'));

    expect(snapshot.workspacePath).toBe('C:/mock/workspace');
    expect(snapshot.root.children[0].kind).toBe('directory');
    expect(invokeMock).toHaveBeenCalledWith('file_tree_load', {
      input: { workspacePath: 'C:/mock/workspace' },
    });
  });

  it('routes file tree refresh through the dedicated command', async () => {
    invokeMock.mockResolvedValueOnce(createFileTreeSnapshotPayload());

    await new TauriFileTreeService().refresh(fileTreeScopeInput('C:/mock/workspace'));

    expect(invokeMock).toHaveBeenCalledWith('file_tree_refresh', {
      input: { workspacePath: 'C:/mock/workspace' },
    });
  });

  it('passes camelCase create arguments to the backend', async () => {
    invokeMock.mockResolvedValueOnce(createFileTreeMutationResultPayload());

    await new TauriFileTreeService().create(
      createFileTreeNodeInput('C:/mock/workspace', 'C:/mock/workspace', 'file', 'notes.txt'),
    );

    expect(invokeMock).toHaveBeenCalledWith('file_tree_create', {
      input: {
        workspacePath: 'C:/mock/workspace',
        parentPath: 'C:/mock/workspace',
        kind: 'file',
        name: 'notes.txt',
      },
    });
  });

  it('passes camelCase rename and delete arguments', async () => {
    const service = new TauriFileTreeService();
    invokeMock.mockResolvedValueOnce(createFileTreeMutationResultPayload());
    invokeMock.mockResolvedValueOnce(createFileTreeMutationResultPayload());

    await service.rename(renameFileTreeNodeInput('C:/mock/workspace', 'C:/mock/workspace/a.txt', 'b.txt'));
    await service.delete(deleteFileTreeNodeInput('C:/mock/workspace', 'C:/mock/workspace/b.txt'));

    expect(invokeMock).toHaveBeenNthCalledWith(1, 'file_tree_rename', {
      input: { workspacePath: 'C:/mock/workspace', path: 'C:/mock/workspace/a.txt', name: 'b.txt' },
    });
    expect(invokeMock).toHaveBeenNthCalledWith(2, 'file_tree_delete', {
      input: { workspacePath: 'C:/mock/workspace', path: 'C:/mock/workspace/b.txt' },
    });
  });

  it('loads and saves workspace documents with camelCase arguments', async () => {
    const service = new TauriWorkspaceDocumentService();
    invokeMock.mockResolvedValueOnce(createTextWorkspaceDocumentPayload());
    invokeMock.mockResolvedValueOnce(createSaveWorkspaceDocumentResultPayload());

    const document = await service.load(
      workspaceDocumentScopeInput('C:/mock/workspace', 'file-readme', 'C:/mock/workspace/readme.md'),
    );
    const result = await service.save(
      saveWorkspaceDocumentInput('C:/mock/workspace', 'file-readme', 'C:/mock/workspace/readme.md', 1, '# replaced'),
    );

    expect(document.content).toBe('# title');
    expect(result.document.revision).toBe(2);
    expect(invokeMock).toHaveBeenNthCalledWith(1, 'workspace_document_load', {
      input: { workspacePath: 'C:/mock/workspace', nodeId: 'file-readme', path: 'C:/mock/workspace/readme.md' },
    });
    expect(invokeMock).toHaveBeenNthCalledWith(2, 'workspace_document_save', {
      input: {
        workspacePath: 'C:/mock/workspace',
        nodeId: 'file-readme',
        path: 'C:/mock/workspace/readme.md',
        baseRevision: 1,
        content: '# replaced',
      },
    });
  });

  it('rejects malformed file tree payloads as stable IPC errors', async () => {
    invokeMock.mockResolvedValueOnce({ ...createFileTreeSnapshotPayload(), revision: null });

    await expect(
      new TauriFileTreeService().load(fileTreeScopeInput('C:/mock/workspace')),
    ).rejects.toMatchObject({ code: 'IPC_ERROR' });
  });

  it('redacts structured backend errors without leaking paths or cause text', async () => {
    invokeMock.mockRejectedValueOnce({
      code: 'NOT_FOUND',
      message: 'workspace entry C:/mock/workspace/secret.txt was not found',
      context: { operation: 'file_tree_load', resource: 'workspace_entry', rawPath: 'C:/mock/workspace/secret.txt' },
    });

    const error = await new TauriFileTreeService()
      .load(fileTreeScopeInput('C:/mock/workspace'))
      .catch((cause) => cause);

    expect(error.code).toBe('NOT_FOUND');
    // The service replaces the backend's context-bearing message with a
    // code-owned label and carries no context, so no path or cause text is
    // ever surfaced to the application.
    expect(error.message).toBe('Requested file tree entry was not found');
    expect(error.context).toBeUndefined();
  });

  it('labels known validation fields with code-owned messages and still redacts context', async () => {
    for (const [field, expectedMessage] of [
      ['depth', 'File tree is deeper than the supported limit'],
      ['nodeCount', 'File tree has more entries than the supported limit'],
    ]) {
      invokeMock.mockRejectedValueOnce({
        code: 'VALIDATION_ERROR',
        message: 'Command input is invalid',
        context: { operation: 'file_tree_load', field },
      });

      const error = await new TauriFileTreeService()
        .load(fileTreeScopeInput('C:/mock/workspace'))
        .catch((cause) => cause);

      expect(error.code).toBe('VALIDATION_ERROR');
      expect(error.message).toBe(expectedMessage);
      // The field-driven label is code-owned; no backend context is carried.
      expect(error.context).toBeUndefined();
    }
  });

  it('rejects an oversized save before issuing the command', async () => {
    const service = new TauriWorkspaceDocumentService();
    const oversize = 'a'.repeat(1_048_577);

    await expect(
      service.save(
        saveWorkspaceDocumentInput('C:/mock/workspace', 'file-readme', 'C:/mock/workspace/readme.md', 1, oversize),
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(invokeMock).not.toHaveBeenCalled();
  });
});

describe('Tauri SCM transport', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('maps scm_load responses and preserves the command and arguments', async () => {
    invokeMock.mockResolvedValueOnce(createScmWorkspaceSnapshotPayload());

    const snapshot = await new TauriScmService().load(scmScopeInput(SCM_FIXTURE_WORKSPACE, SCM_FIXTURE_BRANCH));

    expect(snapshot.workspacePath).toBe(SCM_FIXTURE_WORKSPACE);
    expect(snapshot.repositoryState).toBe('ready');
    expect(snapshot.changes).toHaveLength(2);
    expect(invokeMock).toHaveBeenCalledWith('scm_load', {
      input: { workspacePath: SCM_FIXTURE_WORKSPACE, branchName: SCM_FIXTURE_BRANCH },
    });
  });

  it('maps scm_history responses and preserves the command and arguments', async () => {
    invokeMock.mockResolvedValueOnce(createGitHistorySnapshotPayload());

    const history = await new TauriScmService().history(gitHistoryInput(SCM_FIXTURE_WORKSPACE, SCM_FIXTURE_BRANCH));

    expect(history.branchName).toBe(SCM_FIXTURE_BRANCH);
    expect(history.commits).toHaveLength(2);
    expect(history.commits[0].changes[0].area).toBe('commit');
    expect(invokeMock).toHaveBeenCalledWith('scm_history', {
      input: { workspacePath: SCM_FIXTURE_WORKSPACE, branchName: SCM_FIXTURE_BRANCH },
    });
  });

  it('sends the working-tree target with destructive discard requests', async () => {
    invokeMock.mockResolvedValueOnce(undefined);

    await new TauriScmService().discardChange({
      workspacePath: SCM_FIXTURE_WORKSPACE,
      branchName: SCM_FIXTURE_BRANCH,
      targetId: GIT_REVIEW_FIXTURE_TARGET_ID,
      changeId: GIT_REVIEW_FIXTURE_CHANGE_ID,
    });

    expect(invokeMock).toHaveBeenCalledWith('git_review_discard_change', {
      input: {
        workspacePath: SCM_FIXTURE_WORKSPACE,
        branchName: SCM_FIXTURE_BRANCH,
        targetId: GIT_REVIEW_FIXTURE_TARGET_ID,
        changeId: GIT_REVIEW_FIXTURE_CHANGE_ID,
      },
    });
  });

  it('rejects malformed scm_load payloads as stable IPC errors', async () => {
    invokeMock.mockResolvedValueOnce({ ...createScmWorkspaceSnapshotPayload(), generation: null });

    await expect(
      new TauriScmService().load(scmScopeInput(SCM_FIXTURE_WORKSPACE, SCM_FIXTURE_BRANCH)),
    ).rejects.toMatchObject({ code: 'IPC_ERROR' });
  });

  it('rejects malformed scm_history payloads as stable IPC errors', async () => {
    invokeMock.mockResolvedValueOnce({ ...createGitHistorySnapshotPayload(), commits: null });

    await expect(
      new TauriScmService().history(gitHistoryInput(SCM_FIXTURE_WORKSPACE, SCM_FIXTURE_BRANCH)),
    ).rejects.toMatchObject({ code: 'IPC_ERROR' });
  });

  it('redacts structured backend errors without leaking paths or cause text', async () => {
    invokeMock.mockRejectedValueOnce({
      code: 'NOT_FOUND',
      message: `repository for ${SCM_FIXTURE_WORKSPACE}/.git was not found`,
      context: { operation: 'scm_load', resource: 'repository', rawPath: `${SCM_FIXTURE_WORKSPACE}/.git` },
    });

    const error = await new TauriScmService()
      .load(scmScopeInput(SCM_FIXTURE_WORKSPACE, SCM_FIXTURE_BRANCH))
      .catch((cause) => cause);

    expect(error.code).toBe('NOT_FOUND');
    // The service replaces the backend's context-bearing message with a
    // code-owned label and carries no context, so no path or cause text is
    // ever surfaced to the application.
    expect(error.message).toBe('Requested SCM scope was not found');
    expect(error.context).toBeUndefined();
  });

  it('redacts structured scm_history backend errors without leaking repository detail', async () => {
    invokeMock.mockRejectedValueOnce({
      code: 'NOT_FOUND',
      message: `branch ${SCM_FIXTURE_BRANCH} missing at ${SCM_FIXTURE_WORKSPACE}`,
      context: { operation: 'scm_history', resource: 'branch', branch: SCM_FIXTURE_BRANCH },
    });

    const error = await new TauriScmService()
      .history(gitHistoryInput(SCM_FIXTURE_WORKSPACE, SCM_FIXTURE_BRANCH))
      .catch((cause) => cause);

    expect(error.code).toBe('NOT_FOUND');
    expect(error.message).toBe('Requested SCM scope was not found');
    expect(error.context).toBeUndefined();
  });
});

describe('Tauri GitReview transport', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('maps git_review_diff responses and preserves the command and arguments', async () => {
    invokeMock.mockResolvedValueOnce(createGitFileDiffPayload());

    const diff = await new TauriGitReviewService().diff(gitDiffInput(
      SCM_FIXTURE_WORKSPACE,
      SCM_FIXTURE_BRANCH,
      'working-tree',
      GIT_REVIEW_FIXTURE_TARGET_ID,
      GIT_REVIEW_FIXTURE_CHANGE_ID,
    ));

    expect(diff.changeId).toBe(GIT_REVIEW_FIXTURE_CHANGE_ID);
    expect(diff.hunks).toHaveLength(1);
    expect(diff.additions).toBe(1);
    expect(invokeMock).toHaveBeenCalledWith('git_review_diff', {
      input: {
        workspacePath: SCM_FIXTURE_WORKSPACE,
        branchName: SCM_FIXTURE_BRANCH,
        targetKind: 'working-tree',
        targetId: GIT_REVIEW_FIXTURE_TARGET_ID,
        changeId: GIT_REVIEW_FIXTURE_CHANGE_ID,
      },
    });
  });

  it('maps git_review_review responses and preserves the command and arguments', async () => {
    invokeMock.mockResolvedValueOnce(createGitReviewStatePayload());

    const state = await new TauriGitReviewService().review(gitReviewScopeInput(
      SCM_FIXTURE_WORKSPACE,
      SCM_FIXTURE_BRANCH,
      'working-tree',
      GIT_REVIEW_FIXTURE_TARGET_ID,
    ));

    expect(state.targetId).toBe(GIT_REVIEW_FIXTURE_TARGET_ID);
    expect(state.viewedChangeIds).toEqual([GIT_REVIEW_FIXTURE_CHANGE_ID]);
    expect(state.totalChanges).toBe(2);
    expect(invokeMock).toHaveBeenCalledWith('git_review_review', {
      input: {
        workspacePath: SCM_FIXTURE_WORKSPACE,
        branchName: SCM_FIXTURE_BRANCH,
        targetKind: 'working-tree',
        targetId: GIT_REVIEW_FIXTURE_TARGET_ID,
      },
    });
  });

  it('maps git_review_set_viewed responses and locks the command payload', async () => {
    invokeMock.mockResolvedValueOnce(createGitReviewStatePayload());

    await new TauriGitReviewService().setViewed(setGitChangeViewedInput(
      SCM_FIXTURE_WORKSPACE,
      SCM_FIXTURE_BRANCH,
      'working-tree',
      GIT_REVIEW_FIXTURE_TARGET_ID,
      GIT_REVIEW_FIXTURE_CHANGE_ID,
      true,
    ));

    expect(invokeMock).toHaveBeenCalledWith('git_review_set_viewed', {
      input: {
        workspacePath: SCM_FIXTURE_WORKSPACE,
        branchName: SCM_FIXTURE_BRANCH,
        targetKind: 'working-tree',
        targetId: GIT_REVIEW_FIXTURE_TARGET_ID,
        changeId: GIT_REVIEW_FIXTURE_CHANGE_ID,
        viewed: true,
      },
    });
  });

  it('rejects malformed git_review_diff payloads as stable IPC errors', async () => {
    invokeMock.mockResolvedValueOnce({ ...createGitFileDiffPayload(), hunks: null });

    await expect(
      new TauriGitReviewService().diff(gitDiffInput(
        SCM_FIXTURE_WORKSPACE,
        SCM_FIXTURE_BRANCH,
        'working-tree',
        GIT_REVIEW_FIXTURE_TARGET_ID,
        GIT_REVIEW_FIXTURE_CHANGE_ID,
      )),
    ).rejects.toMatchObject({ code: 'IPC_ERROR' });
  });

  it('rejects malformed git_review_review payloads as stable IPC errors', async () => {
    invokeMock.mockResolvedValueOnce({ ...createGitReviewStatePayload(), revision: null });

    await expect(
      new TauriGitReviewService().review(gitReviewScopeInput(
        SCM_FIXTURE_WORKSPACE,
        SCM_FIXTURE_BRANCH,
        'working-tree',
        GIT_REVIEW_FIXTURE_TARGET_ID,
      )),
    ).rejects.toMatchObject({ code: 'IPC_ERROR' });
  });

  it('redacts structured backend errors without leaking paths or change detail', async () => {
    invokeMock.mockRejectedValueOnce({
      code: 'NOT_FOUND',
      message: `change ${GIT_REVIEW_FIXTURE_CHANGE_ID} at ${SCM_FIXTURE_WORKSPACE} was not found`,
      context: {
        operation: 'git_review_diff',
        resource: 'change',
        changeId: GIT_REVIEW_FIXTURE_CHANGE_ID,
        rawPath: `${SCM_FIXTURE_WORKSPACE}/README.md`,
      },
    });

    const error = await new TauriGitReviewService()
      .diff(gitDiffInput(
        SCM_FIXTURE_WORKSPACE,
        SCM_FIXTURE_BRANCH,
        'working-tree',
        GIT_REVIEW_FIXTURE_TARGET_ID,
        GIT_REVIEW_FIXTURE_CHANGE_ID,
      ))
      .catch((cause) => cause);

    expect(error.code).toBe('NOT_FOUND');
    // The service replaces the backend's context-bearing message with a
    // code-owned label and carries no context, so no path or change id is
    // ever surfaced to the application.
    expect(error.message).toBe('Requested Git review scope was not found');
    expect(error.context).toBeUndefined();
    expect(String(error)).not.toContain(GIT_REVIEW_FIXTURE_CHANGE_ID);
    expect(String(error)).not.toContain(SCM_FIXTURE_WORKSPACE);
  });

  it('redacts structured set_viewed backend errors without leaking review detail', async () => {
    invokeMock.mockRejectedValueOnce({
      code: 'CONFLICT',
      message: `revision mismatch for ${GIT_REVIEW_FIXTURE_TARGET_ID}`,
      context: { operation: 'git_review_set_viewed', targetId: GIT_REVIEW_FIXTURE_TARGET_ID },
    });

    const error = await new TauriGitReviewService()
      .setViewed(setGitChangeViewedInput(
        SCM_FIXTURE_WORKSPACE,
        SCM_FIXTURE_BRANCH,
        'working-tree',
        GIT_REVIEW_FIXTURE_TARGET_ID,
        GIT_REVIEW_FIXTURE_CHANGE_ID,
        true,
      ))
      .catch((cause) => cause);

    expect(error.code).toBe('CONFLICT');
    expect(error.message).toBe('Git review command conflicts with current review state');
    expect(error.context).toBeUndefined();
    expect(String(error)).not.toContain(GIT_REVIEW_FIXTURE_TARGET_ID);
  });
});

describe('Tauri ChatComposer transport', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('maps chat_composer_load_configuration responses and preserves the command and arguments', async () => {
    invokeMock.mockResolvedValueOnce(createChatComposerConfigurationPayload());

    const configuration = await new TauriChatComposerService().loadConfiguration(
      chatComposerScopeInput(CHAT_COMPOSER_FIXTURE_WORKSPACE, CHAT_COMPOSER_FIXTURE_CONVERSATION),
    );

    expect(configuration.workspacePath).toBe(CHAT_COMPOSER_FIXTURE_WORKSPACE);
    expect(configuration.conversationId).toBe(CHAT_COMPOSER_FIXTURE_CONVERSATION);
    expect(configuration.models).toHaveLength(1);
    expect(configuration.defaultContext.modeId).toBe('agent');
    expect(invokeMock).toHaveBeenCalledWith('chat_composer_load_configuration', {
      input: {
        workspacePath: CHAT_COMPOSER_FIXTURE_WORKSPACE,
        conversationId: CHAT_COMPOSER_FIXTURE_CONVERSATION,
      },
    });
  });

  it('maps chat_composer_send_message responses and locks the command payload', async () => {
    invokeMock.mockResolvedValueOnce(createSendMessageResultPayload());

    const result = await new TauriChatComposerService().sendMessage(
      sendChatMessageInput(
        CHAT_COMPOSER_FIXTURE_WORKSPACE,
        CHAT_COMPOSER_FIXTURE_CONVERSATION,
        'How does the composer persist a message?',
        createChatComposerConfigurationPayload().defaultContext,
      ),
    );

    expect(result.message.id).toBe('composer-message-1');
    expect(result.message.role).toBe('user');
    expect(result.acceptedContext.modelId).toBe('gpt-5-codex');
    expect(invokeMock).toHaveBeenCalledWith('chat_composer_send_message', {
      input: {
        workspacePath: CHAT_COMPOSER_FIXTURE_WORKSPACE,
        conversationId: CHAT_COMPOSER_FIXTURE_CONVERSATION,
        content: 'How does the composer persist a message?',
        context: createChatComposerConfigurationPayload().defaultContext,
      },
    });
  });

  it('maps the atomic first-message response and locks the pending command payload', async () => {
    invokeMock.mockResolvedValueOnce(createAndSendMessageResultPayload());
    const context = createChatComposerConfigurationPayload().defaultContext;

    const result = await new TauriChatComposerService().createAndSendMessage(
      createAndSendChatMessageInput(
        CHAT_COMPOSER_FIXTURE_WORKSPACE,
        'How does the composer persist a message?',
        context,
      ),
    );

    expect(result.conversation.id).toBe(CHAT_COMPOSER_FIXTURE_CONVERSATION);
    expect(result.sendResult.message.id).toBe('composer-message-1');
    expect(invokeMock).toHaveBeenCalledWith('chat_composer_create_and_send_message', {
      input: {
        workspacePath: CHAT_COMPOSER_FIXTURE_WORKSPACE,
        content: 'How does the composer persist a message?',
        context,
      },
    });
  });

  it('rejects a load_configuration response whose scope does not match the request', async () => {
    const payload = createChatComposerConfigurationPayload();
    invokeMock.mockResolvedValueOnce({
      ...payload,
      workspacePath: 'D:/other/workspace',
    });

    await expect(
      new TauriChatComposerService().loadConfiguration(
        chatComposerScopeInput(CHAT_COMPOSER_FIXTURE_WORKSPACE, CHAT_COMPOSER_FIXTURE_CONVERSATION),
      ),
    ).rejects.toMatchObject({ code: 'IPC_ERROR', message: 'Chat composer command failed' });
  });

  it('rejects a send_message response whose scope does not match the request', async () => {
    const payload = createSendMessageResultPayload();
    invokeMock.mockResolvedValueOnce({
      ...payload,
      conversationId: 'other-conversation',
    });

    await expect(
      new TauriChatComposerService().sendMessage(
        sendChatMessageInput(
          CHAT_COMPOSER_FIXTURE_WORKSPACE,
          CHAT_COMPOSER_FIXTURE_CONVERSATION,
          'content',
          createChatComposerConfigurationPayload().defaultContext,
        ),
      ),
    ).rejects.toMatchObject({ code: 'IPC_ERROR', message: 'Chat composer command failed' });
  });

  it('rejects malformed chat_composer_load_configuration payloads as stable IPC errors', async () => {
    invokeMock.mockResolvedValueOnce({
      ...createChatComposerConfigurationPayload(),
      defaultModelId: null,
    });

    await expect(
      new TauriChatComposerService().loadConfiguration(
        chatComposerScopeInput(CHAT_COMPOSER_FIXTURE_WORKSPACE, CHAT_COMPOSER_FIXTURE_CONVERSATION),
      ),
    ).rejects.toMatchObject({ code: 'IPC_ERROR', message: 'Chat composer command failed' });
  });

  it('rejects malformed chat_composer_send_message payloads as stable IPC errors', async () => {
    invokeMock.mockResolvedValueOnce({
      ...createSendMessageResultPayload(),
      message: null,
    });

    await expect(
      new TauriChatComposerService().sendMessage(
        sendChatMessageInput(
          CHAT_COMPOSER_FIXTURE_WORKSPACE,
          CHAT_COMPOSER_FIXTURE_CONVERSATION,
          'content',
          createChatComposerConfigurationPayload().defaultContext,
        ),
      ),
    ).rejects.toMatchObject({ code: 'IPC_ERROR', message: 'Chat composer command failed' });
  });

  it('redacts structured backend errors without leaking conversation or content detail', async () => {
    const privateContent = 'private-composer-content';
    invokeMock.mockRejectedValueOnce({
      code: 'NOT_FOUND',
      message: `conversation ${CHAT_COMPOSER_FIXTURE_CONVERSATION} with content ${privateContent} was not found`,
      context: {
        operation: 'chat_composer_send_message',
        resource: 'conversation',
        conversationId: CHAT_COMPOSER_FIXTURE_CONVERSATION,
      },
    });

    const error = await new TauriChatComposerService()
      .sendMessage(
        sendChatMessageInput(
          CHAT_COMPOSER_FIXTURE_WORKSPACE,
          CHAT_COMPOSER_FIXTURE_CONVERSATION,
          privateContent,
          createChatComposerConfigurationPayload().defaultContext,
        ),
      )
      .catch((cause) => cause);

    expect(error.code).toBe('NOT_FOUND');
    expect(error.message).toBe('Requested chat composer scope was not found');
    expect(error.context).toBeUndefined();
    expect(String(error)).not.toContain(CHAT_COMPOSER_FIXTURE_CONVERSATION);
    expect(String(error)).not.toContain(privateContent);
  });

  it('normalizes legacy string rejections without leaking backend text', async () => {
    invokeMock.mockRejectedValueOnce('legacy chat composer failure');

    await expect(
      new TauriChatComposerService().loadConfiguration(
        chatComposerScopeInput(CHAT_COMPOSER_FIXTURE_WORKSPACE, CHAT_COMPOSER_FIXTURE_CONVERSATION),
      ),
    ).rejects.toMatchObject({
      code: 'IPC_ERROR',
      message: 'Chat composer command failed',
    });
  });
});

describe('Tauri ChatTurnQueue transport', () => {
  const defaultContext = createChatComposerConfigurationPayload().defaultContext;

  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('maps chat_turn_queue_list responses and locks the command payload', async () => {
    invokeMock.mockResolvedValueOnce(createChatTurnQueueSnapshotPayload());

    const snapshot = await new TauriChatTurnQueueService().list(
      chatComposerScopeInput(CHAT_TURN_QUEUE_FIXTURE_WORKSPACE, CHAT_TURN_QUEUE_FIXTURE_CONVERSATION),
    );

    expect(snapshot.workspacePath).toBe(CHAT_TURN_QUEUE_FIXTURE_WORKSPACE);
    expect(snapshot.items).toHaveLength(1);
    expect(snapshot.items[0].status).toBe('queued');
    expect(invokeMock).toHaveBeenCalledWith('chat_turn_queue_list', {
      input: {
        workspacePath: CHAT_TURN_QUEUE_FIXTURE_WORKSPACE,
        conversationId: CHAT_TURN_QUEUE_FIXTURE_CONVERSATION,
      },
    });
  });

  it('maps chat_turn_queue_enqueue responses and locks the command payload', async () => {
    invokeMock.mockResolvedValueOnce(createChatTurnQueueEnqueueResultPayload());

    const result = await new TauriChatTurnQueueService().enqueue(
      sendChatMessageInput(
        CHAT_TURN_QUEUE_FIXTURE_WORKSPACE,
        CHAT_TURN_QUEUE_FIXTURE_CONVERSATION,
        'How does the queue accept a turn?',
        defaultContext,
      ),
    );

    expect(result.item.id).toBe('queue-turn-enqueued');
    expect(result.acceptedContext.modelId).toBe('gpt-5-codex');
    expect(result.snapshot.items).toHaveLength(1);
    expect(invokeMock).toHaveBeenCalledWith('chat_turn_queue_enqueue', {
      input: {
        workspacePath: CHAT_TURN_QUEUE_FIXTURE_WORKSPACE,
        conversationId: CHAT_TURN_QUEUE_FIXTURE_CONVERSATION,
        content: 'How does the queue accept a turn?',
        context: defaultContext,
      },
    });
  });

  it.each([
    [
      'remove',
      'chat_turn_queue_remove',
      (service: TauriChatTurnQueueService) =>
        service.remove(chatTurnQueueActionInput(
          CHAT_TURN_QUEUE_FIXTURE_WORKSPACE,
          CHAT_TURN_QUEUE_FIXTURE_CONVERSATION,
          'queue-turn-1',
        )),
      {
        workspacePath: CHAT_TURN_QUEUE_FIXTURE_WORKSPACE,
        conversationId: CHAT_TURN_QUEUE_FIXTURE_CONVERSATION,
        queueItemId: 'queue-turn-1',
      },
    ],
    [
      'pause',
      'chat_turn_queue_pause',
      (service: TauriChatTurnQueueService) =>
        service.pause(chatComposerScopeInput(CHAT_TURN_QUEUE_FIXTURE_WORKSPACE, CHAT_TURN_QUEUE_FIXTURE_CONVERSATION)),
      {
        workspacePath: CHAT_TURN_QUEUE_FIXTURE_WORKSPACE,
        conversationId: CHAT_TURN_QUEUE_FIXTURE_CONVERSATION,
      },
    ],
    [
      'resume',
      'chat_turn_queue_resume',
      (service: TauriChatTurnQueueService) =>
        service.resume(chatComposerScopeInput(CHAT_TURN_QUEUE_FIXTURE_WORKSPACE, CHAT_TURN_QUEUE_FIXTURE_CONVERSATION)),
      {
        workspacePath: CHAT_TURN_QUEUE_FIXTURE_WORKSPACE,
        conversationId: CHAT_TURN_QUEUE_FIXTURE_CONVERSATION,
      },
    ],
    [
      'complete',
      'chat_turn_queue_complete',
      (service: TauriChatTurnQueueService) =>
        service.complete(chatTurnQueueActionInput(
          CHAT_TURN_QUEUE_FIXTURE_WORKSPACE,
          CHAT_TURN_QUEUE_FIXTURE_CONVERSATION,
          'queue-turn-1',
        )),
      {
        workspacePath: CHAT_TURN_QUEUE_FIXTURE_WORKSPACE,
        conversationId: CHAT_TURN_QUEUE_FIXTURE_CONVERSATION,
        queueItemId: 'queue-turn-1',
      },
    ],
  ])('maps %s responses onto snapshot payloads with the locked command payload', async (
    _label,
    command,
    action,
    args,
  ) => {
    invokeMock.mockResolvedValueOnce(createChatTurnQueueSnapshotPayload());

    const snapshot = await action(new TauriChatTurnQueueService());

    expect(snapshot.items).toHaveLength(1);
    expect(invokeMock).toHaveBeenCalledWith(command, { input: args });
  });

  it('maps chat_turn_queue_claim_next responses and locks the command payload', async () => {
    invokeMock.mockResolvedValueOnce(createChatTurnQueueClaimResultPayload(true));

    const result = await new TauriChatTurnQueueService().claimNext(
      chatComposerScopeInput(CHAT_TURN_QUEUE_FIXTURE_WORKSPACE, CHAT_TURN_QUEUE_FIXTURE_CONVERSATION),
    );

    expect(result.item?.status).toBe('sending');
    expect(result.snapshot.items).toHaveLength(1);
    expect(invokeMock).toHaveBeenCalledWith('chat_turn_queue_claim_next', {
      input: {
        workspacePath: CHAT_TURN_QUEUE_FIXTURE_WORKSPACE,
        conversationId: CHAT_TURN_QUEUE_FIXTURE_CONVERSATION,
      },
    });
  });

  it('maps a claim_next response with a null item when the queue is empty or paused', async () => {
    invokeMock.mockResolvedValueOnce(createChatTurnQueueClaimResultPayload(false));

    const result = await new TauriChatTurnQueueService().claimNext(
      chatComposerScopeInput(CHAT_TURN_QUEUE_FIXTURE_WORKSPACE, CHAT_TURN_QUEUE_FIXTURE_CONVERSATION),
    );

    expect(result.item).toBeNull();
    expect(result.snapshot.items).toHaveLength(1);
  });

  it('maps chat_turn_queue_block responses and locks the command payload', async () => {
    invokeMock.mockResolvedValueOnce(createChatTurnQueueSnapshotPayload());

    await new TauriChatTurnQueueService().block(
      chatTurnQueueBlockInput(
        CHAT_TURN_QUEUE_FIXTURE_WORKSPACE,
        CHAT_TURN_QUEUE_FIXTURE_CONVERSATION,
        'queue-turn-1',
        'provider rate-limited the request',
      ),
    );

    expect(invokeMock).toHaveBeenCalledWith('chat_turn_queue_block', {
      input: {
        workspacePath: CHAT_TURN_QUEUE_FIXTURE_WORKSPACE,
        conversationId: CHAT_TURN_QUEUE_FIXTURE_CONVERSATION,
        queueItemId: 'queue-turn-1',
        error: 'provider rate-limited the request',
      },
    });
  });

  it('rejects a list response whose scope does not match the request', async () => {
    const payload = createChatTurnQueueSnapshotPayload();
    invokeMock.mockResolvedValueOnce({ ...payload, workspacePath: 'D:/other/workspace' });

    await expect(
      new TauriChatTurnQueueService().list(
        chatComposerScopeInput(CHAT_TURN_QUEUE_FIXTURE_WORKSPACE, CHAT_TURN_QUEUE_FIXTURE_CONVERSATION),
      ),
    ).rejects.toMatchObject({ code: 'IPC_ERROR', message: 'Chat turn queue command failed' });
  });

  it('rejects an enqueue response whose scope does not match the request', async () => {
    const payload = createChatTurnQueueEnqueueResultPayload();
    invokeMock.mockResolvedValueOnce({ ...payload, conversationId: 'other-conversation' });

    await expect(
      new TauriChatTurnQueueService().enqueue(
        sendChatMessageInput(
          CHAT_TURN_QUEUE_FIXTURE_WORKSPACE,
          CHAT_TURN_QUEUE_FIXTURE_CONVERSATION,
          'content',
          defaultContext,
        ),
      ),
    ).rejects.toMatchObject({ code: 'IPC_ERROR', message: 'Chat turn queue command failed' });
  });

  it('rejects malformed chat_turn_queue_list payloads as stable IPC errors', async () => {
    invokeMock.mockResolvedValueOnce({
      ...createChatTurnQueueSnapshotPayload(),
      paused: 'yes',
    });

    await expect(
      new TauriChatTurnQueueService().list(
        chatComposerScopeInput(CHAT_TURN_QUEUE_FIXTURE_WORKSPACE, CHAT_TURN_QUEUE_FIXTURE_CONVERSATION),
      ),
    ).rejects.toMatchObject({ code: 'IPC_ERROR', message: 'Chat turn queue command failed' });
  });

  it('rejects malformed chat_turn_queue_enqueue payloads as stable IPC errors', async () => {
    invokeMock.mockResolvedValueOnce({
      ...createChatTurnQueueEnqueueResultPayload(),
      item: null,
    });

    await expect(
      new TauriChatTurnQueueService().enqueue(
        sendChatMessageInput(
          CHAT_TURN_QUEUE_FIXTURE_WORKSPACE,
          CHAT_TURN_QUEUE_FIXTURE_CONVERSATION,
          'content',
          defaultContext,
        ),
      ),
    ).rejects.toMatchObject({ code: 'IPC_ERROR', message: 'Chat turn queue command failed' });
  });

  it('rejects malformed chat_turn_queue_claim_next payloads as stable IPC errors', async () => {
    invokeMock.mockResolvedValueOnce({
      ...createChatTurnQueueClaimResultPayload(true),
      snapshot: null,
    });

    await expect(
      new TauriChatTurnQueueService().claimNext(
        chatComposerScopeInput(CHAT_TURN_QUEUE_FIXTURE_WORKSPACE, CHAT_TURN_QUEUE_FIXTURE_CONVERSATION),
      ),
    ).rejects.toMatchObject({ code: 'IPC_ERROR', message: 'Chat turn queue command failed' });
  });

  it('redacts structured backend errors without leaking queue, item, or content detail', async () => {
    const privateContent = 'private-queued-turn-content';
    invokeMock.mockRejectedValueOnce({
      code: 'NOT_FOUND',
      message: `queue item queue-turn-1 with content ${privateContent} was not found`,
      context: {
        operation: 'chat_turn_queue_remove',
        resource: 'queue_item',
        queueItemId: 'queue-turn-1',
      },
    });

    const error = await new TauriChatTurnQueueService()
      .remove(chatTurnQueueActionInput(
        CHAT_TURN_QUEUE_FIXTURE_WORKSPACE,
        CHAT_TURN_QUEUE_FIXTURE_CONVERSATION,
        'queue-turn-1',
      ))
      .catch((cause) => cause);

    expect(error.code).toBe('NOT_FOUND');
    expect(error.message).toBe('Requested chat turn queue scope was not found');
    expect(error.context).toBeUndefined();
    expect(String(error)).not.toContain('queue-turn-1');
    expect(String(error)).not.toContain(privateContent);
  });

  it('preserves structured conflict errors with a code-owned message', async () => {
    invokeMock.mockRejectedValueOnce({
      code: 'CONFLICT',
      message: 'a sending turn already exists',
      context: { operation: 'chat_turn_queue_claim_next' },
    });

    await expect(
      new TauriChatTurnQueueService().claimNext(
        chatComposerScopeInput(CHAT_TURN_QUEUE_FIXTURE_WORKSPACE, CHAT_TURN_QUEUE_FIXTURE_CONVERSATION),
      ),
    ).rejects.toMatchObject({
      code: 'CONFLICT',
      message: 'Chat turn queue command conflicts with current queue state',
    });
  });

  it('normalizes legacy string rejections without leaking backend text', async () => {
    invokeMock.mockRejectedValueOnce('legacy chat turn queue failure');

    await expect(
      new TauriChatTurnQueueService().list(
        chatComposerScopeInput(CHAT_TURN_QUEUE_FIXTURE_WORKSPACE, CHAT_TURN_QUEUE_FIXTURE_CONVERSATION),
      ),
    ).rejects.toMatchObject({
      code: 'IPC_ERROR',
      message: 'Chat turn queue command failed',
    });
  });

  it('rejects empty scope and item inputs before issuing any command', async () => {
    const service = new TauriChatTurnQueueService();

    await expect(service.remove(chatTurnQueueActionInput(
      CHAT_TURN_QUEUE_FIXTURE_WORKSPACE,
      CHAT_TURN_QUEUE_FIXTURE_CONVERSATION,
      '  ',
    ))).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(service.block(chatTurnQueueBlockInput(
      CHAT_TURN_QUEUE_FIXTURE_WORKSPACE,
      CHAT_TURN_QUEUE_FIXTURE_CONVERSATION,
      'queue-turn-1',
      '  ',
    ))).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(service.list(
      chatComposerScopeInput('  ', CHAT_TURN_QUEUE_FIXTURE_CONVERSATION),
    )).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(invokeMock).not.toHaveBeenCalled();
  });
});

describe('Tauri ChatStreaming transport', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    channelInstances.length = 0;
  });

  it('streams events over a Channel and returns the terminal result', async () => {
    const service = new TauriChatStreamingService();
    const updates: { kind: string }[] = [];
    const onUpdate = (update: { kind: string }) => updates.push({ kind: update.kind });
    invokeMock.mockResolvedValueOnce(createChatStreamingResultPayload());

    const result = await service.startResponse(
      startChatResponseInput(
        CHAT_STREAMING_FIXTURE_WORKSPACE,
        CHAT_STREAMING_FIXTURE_CONVERSATION,
        'message-1',
        'gpt-5-codex',
        'agent',
      ),
      onUpdate,
    );

    expect(result.workspacePath).toBe(CHAT_STREAMING_FIXTURE_WORKSPACE);
    expect(result.conversationId).toBe(CHAT_STREAMING_FIXTURE_CONVERSATION);
    expect(invokeMock).toHaveBeenCalledTimes(1);
    const [command, args] = invokeMock.mock.calls[0];
    expect(command).toBe('chat_streaming_start');
    expect(args).toMatchObject({ input: { triggerMessageId: 'message-1' } });
    // The Channel is forwarded under the camelCase onEvent key.
    expect((args as { onEvent: unknown }).onEvent).toBeDefined();
    // Driving the captured handler decodes the backend event through the mapper
    // before it reaches the listener.
    const channel = channelInstances[0];
    channel.onmessage(createStreamEventPayload('contentDelta'));
    channel.onmessage(createStreamEventPayload('completed'));
    expect(updates.map((u) => u.kind)).toEqual(['contentDelta', 'completed']);
  });

  it('locks the stop command payload without streaming', async () => {
    invokeMock.mockResolvedValueOnce(createChatStreamingResultPayload());

    const result = await new TauriChatStreamingService().stopResponse(
      chatResponseActionInput(
        CHAT_STREAMING_FIXTURE_WORKSPACE,
        CHAT_STREAMING_FIXTURE_CONVERSATION,
        'message-2',
      ),
    );

    expect(result.message.id).toBe(createChatStreamingResultPayload().message.id);
    expect(invokeMock).toHaveBeenCalledWith('chat_streaming_stop', {
      input: {
        workspacePath: CHAT_STREAMING_FIXTURE_WORKSPACE,
        conversationId: CHAT_STREAMING_FIXTURE_CONVERSATION,
        assistantMessageId: 'message-2',
      },
    });
    expect(channelInstances).toHaveLength(0);
  });

  it('streams retry events over a Channel under chat_streaming_retry', async () => {
    invokeMock.mockResolvedValueOnce(createChatStreamingResultPayload());
    const seen: string[] = [];
    const onUpdate = (update: { kind: string }) => seen.push(update.kind);

    await new TauriChatStreamingService().retryResponse(
      chatResponseActionInput(
        CHAT_STREAMING_FIXTURE_WORKSPACE,
        CHAT_STREAMING_FIXTURE_CONVERSATION,
        'message-3',
      ),
      onUpdate,
    );

    expect(invokeMock).toHaveBeenCalledWith('chat_streaming_retry', expect.objectContaining({
      input: expect.objectContaining({ assistantMessageId: 'message-3' }),
    }));
    expect((invokeMock.mock.calls[0][1] as { onEvent: unknown }).onEvent).toBeDefined();
    channelInstances[0].onmessage(createStreamEventPayload('retryStarted'));
    expect(seen).toEqual(['retryStarted']);
  });

  it('rejects a start result whose scope does not match the request', async () => {
    const mismatched = { ...createChatStreamingResultPayload(), conversationId: 'other' };
    invokeMock.mockResolvedValueOnce(mismatched);

    await expect(
      new TauriChatStreamingService().startResponse(
        startChatResponseInput(
          CHAT_STREAMING_FIXTURE_WORKSPACE,
          CHAT_STREAMING_FIXTURE_CONVERSATION,
          'message-1',
          'gpt-5-codex',
          'agent',
        ),
        () => {},
      ),
    ).rejects.toMatchObject({ code: 'IPC_ERROR', message: 'Chat streaming command failed' });
  });

  it('rejects malformed streaming payloads as stable IPC errors', async () => {
    invokeMock.mockResolvedValueOnce({ ...createChatStreamingResultPayload(), message: null });

    await expect(
      new TauriChatStreamingService().stopResponse(
        chatResponseActionInput(
          CHAT_STREAMING_FIXTURE_WORKSPACE,
          CHAT_STREAMING_FIXTURE_CONVERSATION,
          'message-2',
        ),
      ),
    ).rejects.toMatchObject({ code: 'IPC_ERROR', message: 'Chat streaming command failed' });
  });

  it('redacts structured backend errors without leaking conversation detail', async () => {
    const privateText = 'private-streaming-content';
    invokeMock.mockRejectedValueOnce({
      code: 'NOT_FOUND',
      message: `conversation ${CHAT_STREAMING_FIXTURE_CONVERSATION} with ${privateText} was not found`,
      context: { operation: 'chat_streaming_start', conversationId: CHAT_STREAMING_FIXTURE_CONVERSATION },
    });

    const error = await new TauriChatStreamingService()
      .startResponse(
        startChatResponseInput(
          CHAT_STREAMING_FIXTURE_WORKSPACE,
          CHAT_STREAMING_FIXTURE_CONVERSATION,
          'message-1',
          'gpt-5-codex',
          'agent',
        ),
        () => {},
      )
      .catch((cause) => cause);

    expect(error).toMatchObject({ code: 'NOT_FOUND', message: 'Requested chat streaming scope was not found' });
    expect(error.context).toBeUndefined();
    expect(String(error)).not.toContain(CHAT_STREAMING_FIXTURE_CONVERSATION);
    expect(String(error)).not.toContain(privateText);
  });

  it('rejects empty scope inputs before issuing any command', async () => {
    await expect(
      new TauriChatStreamingService().stopResponse(
        chatResponseActionInput('  ', CHAT_STREAMING_FIXTURE_CONVERSATION, 'message-2'),
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(invokeMock).not.toHaveBeenCalled();
  });
});

describe('Tauri ChatToolApproval transport', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    channelInstances.length = 0;
  });

  it('maps get_scope_state responses and locks the command payload', async () => {
    invokeMock.mockResolvedValueOnce(createChatToolScopeStatePayload(false));

    const state = await new TauriChatToolApprovalService().getScopeState(
      chatToolScopeInput(CHAT_STREAMING_FIXTURE_WORKSPACE, CHAT_STREAMING_FIXTURE_CONVERSATION),
    );

    expect(state.workspacePath).toBe(CHAT_STREAMING_FIXTURE_WORKSPACE);
    expect(state.message).not.toBeNull();
    expect(invokeMock).toHaveBeenCalledWith('chat_tool_approval_get_scope_state', {
      input: {
        workspacePath: CHAT_STREAMING_FIXTURE_WORKSPACE,
        conversationId: CHAT_STREAMING_FIXTURE_CONVERSATION,
      },
    });
  });

  it('maps an idle scope state with a null message', async () => {
    invokeMock.mockResolvedValueOnce(createChatToolScopeStatePayload(true));

    const state = await new TauriChatToolApprovalService().getScopeState(
      chatToolScopeInput(CHAT_STREAMING_FIXTURE_WORKSPACE, CHAT_STREAMING_FIXTURE_CONVERSATION),
    );

    expect(state.message).toBeNull();
  });

  it('streams follow events over a Channel and returns the terminal result', async () => {
    invokeMock.mockResolvedValueOnce(createChatStreamingResultPayload());
    const seen: string[] = [];
    const onUpdate = (update: { kind: string }) => seen.push(update.kind);

    const result = await new TauriChatToolApprovalService().followScope(
      chatToolFollowInput(
        CHAT_STREAMING_FIXTURE_WORKSPACE,
        CHAT_STREAMING_FIXTURE_CONVERSATION,
        'message-2',
      ),
      onUpdate,
    );

    expect(result?.message.id).toBe(createChatStreamingResultPayload().message.id);
    expect(invokeMock).toHaveBeenCalledWith('chat_tool_approval_follow', expect.objectContaining({
      input: expect.objectContaining({ assistantMessageId: 'message-2' }),
    }));
    expect((invokeMock.mock.calls[0][1] as { onEvent: unknown }).onEvent).toBeDefined();
    channelInstances[0].onmessage(createStreamEventPayload('toolRequested'));
    expect(seen).toEqual(['toolRequested']);
  });

  it('returns null when the follow command reports no active run', async () => {
    invokeMock.mockResolvedValueOnce(null);

    const result = await new TauriChatToolApprovalService().followScope(
      chatToolFollowInput(
        CHAT_STREAMING_FIXTURE_WORKSPACE,
        CHAT_STREAMING_FIXTURE_CONVERSATION,
        'message-2',
      ),
      () => {},
    );

    expect(result).toBeNull();
  });

  it('maps decide responses and locks the command payload', async () => {
    invokeMock.mockResolvedValueOnce(createChatToolDecisionResultPayload());

    const result = await new TauriChatToolApprovalService().decideToolCall(
      chatToolDecisionInput(
        CHAT_STREAMING_FIXTURE_WORKSPACE,
        CHAT_STREAMING_FIXTURE_CONVERSATION,
        'message-2',
        'run-1',
        1,
        'call-1',
        'approve',
      ),
    );

    expect(result.message.id).toBe(createChatToolDecisionResultPayload().message.id);
    expect(invokeMock).toHaveBeenCalledWith('chat_tool_approval_decide', {
      input: {
        workspacePath: CHAT_STREAMING_FIXTURE_WORKSPACE,
        conversationId: CHAT_STREAMING_FIXTURE_CONVERSATION,
        assistantMessageId: 'message-2',
        runId: 'run-1',
        attempt: 1,
        callId: 'call-1',
        decision: 'approve',
      },
    });
  });

  it('rejects a decide input with a non-positive attempt before invoking', async () => {
    await expect(
      new TauriChatToolApprovalService().decideToolCall(
        chatToolDecisionInput(
          CHAT_STREAMING_FIXTURE_WORKSPACE,
          CHAT_STREAMING_FIXTURE_CONVERSATION,
          'message-2',
          'run-1',
          0,
          'call-1',
          'approve',
        ),
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('rejects a get_scope_state response whose scope does not match the request', async () => {
    invokeMock.mockResolvedValueOnce({
      ...createChatToolScopeStatePayload(false),
      workspacePath: 'D:/other/workspace',
    });

    await expect(
      new TauriChatToolApprovalService().getScopeState(
        chatToolScopeInput(CHAT_STREAMING_FIXTURE_WORKSPACE, CHAT_STREAMING_FIXTURE_CONVERSATION),
      ),
    ).rejects.toMatchObject({ code: 'IPC_ERROR', message: 'Chat tool approval command failed' });
  });

  it('redacts structured backend errors without leaking approval detail', async () => {
    invokeMock.mockRejectedValueOnce({
      code: 'CONFLICT',
      message: 'approval for call-1 already decided',
      context: { operation: 'chat_tool_approval_decide', callId: 'call-1' },
    });

    const error = await new TauriChatToolApprovalService()
      .decideToolCall(
        chatToolDecisionInput(
          CHAT_STREAMING_FIXTURE_WORKSPACE,
          CHAT_STREAMING_FIXTURE_CONVERSATION,
          'message-2',
          'run-1',
          1,
          'call-1',
          'approve',
        ),
      )
      .catch((cause) => cause);

    expect(error).toMatchObject({
      code: 'CONFLICT',
      message: 'Chat tool approval command conflicts with current approval state',
    });
    expect(error.context).toBeUndefined();
    expect(String(error)).not.toContain('call-1');
  });
});

describe('Tauri ChatContext transport', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    channelInstances.length = 0;
  });

  it('maps chat_context_get_scope_state responses and locks the command payload', async () => {
    invokeMock.mockResolvedValueOnce(createChatContextScopeStatePayload());

    const state = await new TauriChatContextService().getScopeState(
      chatComposerScopeInput(CHAT_CONTEXT_FIXTURE_WORKSPACE, CHAT_CONTEXT_FIXTURE_CONVERSATION),
    );

    expect(state.workspacePath).toBe(CHAT_CONTEXT_FIXTURE_WORKSPACE);
    expect(state.conversationId).toBe(CHAT_CONTEXT_FIXTURE_CONVERSATION);
    expect(state.generation).toBe(1);
    expect(state.sources).toHaveLength(6);
    expect(invokeMock).toHaveBeenCalledWith('chat_context_get_scope_state', {
      input: {
        workspacePath: CHAT_CONTEXT_FIXTURE_WORKSPACE,
        conversationId: CHAT_CONTEXT_FIXTURE_CONVERSATION,
      },
    });
  });

  it('streams compaction updates over a Channel and returns the terminal result', async () => {
    invokeMock.mockResolvedValueOnce(createChatContextCompactionResultPayload());
    const seen: string[] = [];
    const onUpdate = (update: { kind: string }) => seen.push(update.kind);

    const result = await new TauriChatContextService().compact(
      chatContextCompactionInput(CHAT_CONTEXT_FIXTURE_WORKSPACE, CHAT_CONTEXT_FIXTURE_CONVERSATION, 'manual'),
      onUpdate,
    );

    expect(result.workspacePath).toBe(CHAT_CONTEXT_FIXTURE_WORKSPACE);
    expect(result.state.generation).toBe(2);
    expect(result.checkpoint.status).toBe('completed');
    expect(invokeMock).toHaveBeenCalledTimes(1);
    const [command, args] = invokeMock.mock.calls[0];
    expect(command).toBe('chat_context_compact');
    expect(args).toMatchObject({
      input: {
        workspacePath: CHAT_CONTEXT_FIXTURE_WORKSPACE,
        conversationId: CHAT_CONTEXT_FIXTURE_CONVERSATION,
        trigger: 'manual',
      },
    });
    // The Channel is forwarded under the camelCase onEvent key.
    expect((args as { onEvent: unknown }).onEvent).toBeDefined();
    // Driving the captured handler decodes the backend update through the mapper
    // before it reaches the listener.
    const channel = channelInstances[0];
    channel.onmessage(createChatContextCompactionUpdatePayload('started'));
    channel.onmessage(createChatContextCompactionUpdatePayload('completed'));
    expect(seen).toEqual(['started', 'completed']);
  });

  it('maps chat_context_follow_scope responses when a terminal checkpoint exists', async () => {
    invokeMock.mockResolvedValueOnce(createChatContextCompactionResultPayload());

    const result = await new TauriChatContextService().followScope(
      chatComposerScopeInput(CHAT_CONTEXT_FIXTURE_WORKSPACE, CHAT_CONTEXT_FIXTURE_CONVERSATION),
    );

    expect(result).not.toBeNull();
    expect(result?.checkpoint.status).toBe('completed');
    expect(invokeMock).toHaveBeenCalledWith('chat_context_follow_scope', {
      input: {
        workspacePath: CHAT_CONTEXT_FIXTURE_WORKSPACE,
        conversationId: CHAT_CONTEXT_FIXTURE_CONVERSATION,
      },
    });
  });

  it('returns null when follow_scope reports an idle scope', async () => {
    invokeMock.mockResolvedValueOnce(null);

    const result = await new TauriChatContextService().followScope(
      chatComposerScopeInput(CHAT_CONTEXT_FIXTURE_WORKSPACE, CHAT_CONTEXT_FIXTURE_CONVERSATION),
    );

    expect(result).toBeNull();
  });

  it('rejects a get_scope_state response whose scope does not match the request', async () => {
    invokeMock.mockResolvedValueOnce({
      ...createChatContextScopeStatePayload(),
      conversationId: 'other-conversation',
    });

    await expect(
      new TauriChatContextService().getScopeState(
        chatComposerScopeInput(CHAT_CONTEXT_FIXTURE_WORKSPACE, CHAT_CONTEXT_FIXTURE_CONVERSATION),
      ),
    ).rejects.toMatchObject({ code: 'IPC_ERROR', message: 'Chat context command failed' });
  });

  it('rejects a compact result whose scope does not match the request', async () => {
    invokeMock.mockResolvedValueOnce({
      ...createChatContextCompactionResultPayload(),
      workspacePath: 'D:/other/workspace',
    });

    await expect(
      new TauriChatContextService().compact(
        chatContextCompactionInput(CHAT_CONTEXT_FIXTURE_WORKSPACE, CHAT_CONTEXT_FIXTURE_CONVERSATION, 'manual'),
        () => {},
      ),
    ).rejects.toMatchObject({ code: 'IPC_ERROR', message: 'Chat context command failed' });
  });

  it('rejects malformed get_scope_state payloads as stable IPC errors', async () => {
    invokeMock.mockResolvedValueOnce({
      ...createChatContextScopeStatePayload(),
      budget: null,
    });

    await expect(
      new TauriChatContextService().getScopeState(
        chatComposerScopeInput(CHAT_CONTEXT_FIXTURE_WORKSPACE, CHAT_CONTEXT_FIXTURE_CONVERSATION),
      ),
    ).rejects.toMatchObject({ code: 'IPC_ERROR', message: 'Chat context command failed' });
  });

  it('rejects malformed compact result payloads as stable IPC errors', async () => {
    invokeMock.mockResolvedValueOnce({
      ...createChatContextCompactionResultPayload(),
      checkpoint: null,
    });

    await expect(
      new TauriChatContextService().compact(
        chatContextCompactionInput(CHAT_CONTEXT_FIXTURE_WORKSPACE, CHAT_CONTEXT_FIXTURE_CONVERSATION, 'manual'),
        () => {},
      ),
    ).rejects.toMatchObject({ code: 'IPC_ERROR', message: 'Chat context command failed' });
  });

  it('redacts structured backend errors without leaking scope detail', async () => {
    const privateText = 'private-context-content';
    invokeMock.mockRejectedValueOnce({
      code: 'CONFLICT',
      message: `compaction for ${CHAT_CONTEXT_FIXTURE_CONVERSATION} with ${privateText} already active`,
      context: { operation: 'chat_context_compact', conversationId: CHAT_CONTEXT_FIXTURE_CONVERSATION },
    });

    const error = await new TauriChatContextService()
      .compact(
        chatContextCompactionInput(CHAT_CONTEXT_FIXTURE_WORKSPACE, CHAT_CONTEXT_FIXTURE_CONVERSATION, 'manual'),
        () => {},
      )
      .catch((cause) => cause);

    expect(error).toMatchObject({
      code: 'CONFLICT',
      message: 'Chat context command conflicts with current scope state',
    });
    expect(error.context).toBeUndefined();
    expect(String(error)).not.toContain(CHAT_CONTEXT_FIXTURE_CONVERSATION);
    expect(String(error)).not.toContain(privateText);
  });

  it('preserves structured not-found errors with a code-owned message', async () => {
    invokeMock.mockRejectedValueOnce({
      code: 'NOT_FOUND',
      message: 'scope missing',
      context: { operation: 'chat_context_get_scope_state' },
    });

    await expect(
      new TauriChatContextService().getScopeState(
        chatComposerScopeInput(CHAT_CONTEXT_FIXTURE_WORKSPACE, CHAT_CONTEXT_FIXTURE_CONVERSATION),
      ),
    ).rejects.toMatchObject({
      code: 'NOT_FOUND',
      message: 'Requested chat context scope was not found',
    });
  });

  it('normalizes legacy string rejections without leaking backend text', async () => {
    invokeMock.mockRejectedValueOnce('legacy chat context failure');

    await expect(
      new TauriChatContextService().getScopeState(
        chatComposerScopeInput(CHAT_CONTEXT_FIXTURE_WORKSPACE, CHAT_CONTEXT_FIXTURE_CONVERSATION),
      ),
    ).rejects.toMatchObject({
      code: 'IPC_ERROR',
      message: 'Chat context command failed',
    });
  });

  it('rejects empty scope and trigger inputs before issuing any command', async () => {
    const service = new TauriChatContextService();

    await expect(service.getScopeState(
      chatComposerScopeInput('  ', CHAT_CONTEXT_FIXTURE_CONVERSATION),
    )).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(service.compact(
      chatContextCompactionInput(CHAT_CONTEXT_FIXTURE_WORKSPACE, '  ', 'manual'),
      () => {},
    )).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(invokeMock).not.toHaveBeenCalled();
  });
});

describe('Tauri Message Bus transport', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('maps execution_coordination_message_load responses and locks the command payload', async () => {
    invokeMock.mockResolvedValueOnce(createMessageBusSnapshotPayload());

    const snapshot = await new TauriMessageBusService().loadMessages({
      workspacePath: MESSAGE_BUS_FIXTURE_WORKSPACE,
    });

    expect(snapshot.revision).toBe(2);
    expect(snapshot.agentCatalogRevision).toBe(1);
    expect(snapshot.messages).toHaveLength(2);
    expect(snapshot.capabilities.persistence).toBe('config');
    expect(invokeMock).toHaveBeenCalledWith('execution_coordination_message_load', {
      input: { workspacePath: MESSAGE_BUS_FIXTURE_WORKSPACE },
    });
  });

  it('maps execution_coordination_message_send responses and locks the command payload', async () => {
    invokeMock.mockResolvedValueOnce(createMessageBusSnapshotPayload({ revision: 3 }));

    const snapshot = await new TauriMessageBusService().sendMessage({
      workspacePath: MESSAGE_BUS_FIXTURE_WORKSPACE,
      expectedRevision: 2,
      expectedAgentCatalogRevision: 1,
      sourceAgentId: 'orchestrator-main',
      targetAgentId: 'research-specialist',
      body: 'Inspect the policy boundary.',
    });

    expect(snapshot.revision).toBe(3);
    expect(invokeMock).toHaveBeenCalledWith('execution_coordination_message_send', {
      input: {
        workspacePath: MESSAGE_BUS_FIXTURE_WORKSPACE,
        expectedRevision: 2,
        expectedAgentCatalogRevision: 1,
        sourceAgentId: 'orchestrator-main',
        targetAgentId: 'research-specialist',
        body: 'Inspect the policy boundary.',
      },
    });
  });

  it('rejects a load response whose scope does not match the request', async () => {
    invokeMock.mockResolvedValueOnce(createMessageBusSnapshotPayload({
      workspacePath: '/workspace/other',
    }));

    await expect(
      new TauriMessageBusService().loadMessages({ workspacePath: MESSAGE_BUS_FIXTURE_WORKSPACE }),
    ).rejects.toMatchObject({ code: 'IPC_ERROR', message: 'Message Bus command failed' });
  });

  it('rejects malformed message bus payloads as stable IPC errors', async () => {
    invokeMock.mockResolvedValueOnce({
      ...createMessageBusSnapshotPayload(),
      messages: null,
    });

    await expect(
      new TauriMessageBusService().loadMessages({ workspacePath: MESSAGE_BUS_FIXTURE_WORKSPACE }),
    ).rejects.toMatchObject({ code: 'IPC_ERROR' });
  });

  it('redacts structured backend errors without leaking bodies or paths', async () => {
    invokeMock.mockRejectedValueOnce({
      code: 'VALIDATION_ERROR',
      message: `participant ghost at ${MESSAGE_BUS_FIXTURE_WORKSPACE} body Inspect the policy boundary`,
      context: {
        operation: 'execution_coordination_message_send',
        field: 'participant',
        workspacePath: MESSAGE_BUS_FIXTURE_WORKSPACE,
        body: 'Inspect the policy boundary',
      },
    });

    const error = await new TauriMessageBusService().sendMessage({
      workspacePath: MESSAGE_BUS_FIXTURE_WORKSPACE,
      expectedRevision: 2,
      expectedAgentCatalogRevision: 1,
      sourceAgentId: 'orchestrator-main',
      targetAgentId: 'ghost-agent',
      body: 'Inspect the policy boundary.',
    }).catch((cause) => cause);

    expect(error.code).toBe('VALIDATION_ERROR');
    expect(error.message).toBe('Message Bus input is invalid');
    expect(error.context).toBeUndefined();
    expect(String(error)).not.toContain(MESSAGE_BUS_FIXTURE_WORKSPACE);
    expect(String(error)).not.toContain('Inspect the policy boundary');
  });

  it('normalizes legacy string rejections without leaking backend text', async () => {
    invokeMock.mockRejectedValueOnce('legacy message bus failure');

    await expect(
      new TauriMessageBusService().loadMessages({ workspacePath: MESSAGE_BUS_FIXTURE_WORKSPACE }),
    ).rejects.toMatchObject({
      code: 'IPC_ERROR',
      message: 'Message Bus command failed',
    });
  });

  it('rejects empty workspace scopes before issuing any command', async () => {
    await expect(
      new TauriMessageBusService().loadMessages({ workspacePath: '  ' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(
      new TauriMessageBusService().sendMessage({
        workspacePath: '',
        expectedRevision: 1,
        expectedAgentCatalogRevision: 1,
        sourceAgentId: 'orchestrator-main',
        targetAgentId: 'research-specialist',
        body: 'Body',
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(invokeMock).not.toHaveBeenCalled();
  });
});

describe('Tauri Todo transport', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('maps execution_coordination_todo_load responses and locks the command payload', async () => {
    invokeMock.mockResolvedValueOnce(createTodoSnapshotPayload());

    const snapshot = await new TauriTodoService().loadTodos({
      workspacePath: MESSAGE_BUS_FIXTURE_WORKSPACE,
    });

    expect(snapshot.revision).toBe(3);
    expect(snapshot.items).toHaveLength(2);
    expect(snapshot.capabilities.persistence).toBe('config');
    expect(invokeMock).toHaveBeenCalledWith('execution_coordination_todo_load', {
      input: { workspacePath: MESSAGE_BUS_FIXTURE_WORKSPACE },
    });
  });

  it.each([
    ['create-todo', {
      action: 'create-todo' as const,
      workspacePath: MESSAGE_BUS_FIXTURE_WORKSPACE,
      expectedRevision: 3,
      title: 'New Todo',
      description: 'A fresh item.',
    }],
    ['update-todo', {
      action: 'update-todo' as const,
      workspacePath: MESSAGE_BUS_FIXTURE_WORKSPACE,
      expectedRevision: 3,
      todoId: 'todo-1',
      title: 'Updated Todo',
      description: '',
    }],
    ['set-status', {
      action: 'set-status' as const,
      workspacePath: MESSAGE_BUS_FIXTURE_WORKSPACE,
      expectedRevision: 3,
      todoId: 'todo-1',
      status: 'completed' as const,
    }],
    ['remove-todo', {
      action: 'remove-todo' as const,
      workspacePath: MESSAGE_BUS_FIXTURE_WORKSPACE,
      expectedRevision: 3,
      todoId: 'todo-1',
    }],
  ])('maps an execution_coordination_todo_mutate %s response and locks the payload', async (_, input) => {
    invokeMock.mockResolvedValueOnce(createTodoSnapshotPayload({ revision: 4 }));

    const snapshot = await new TauriTodoService().mutateTodo(input);

    expect(snapshot.revision).toBe(4);
    expect(invokeMock).toHaveBeenCalledWith('execution_coordination_todo_mutate', { input });
  });

  it('rejects a mutate response whose scope does not match the request', async () => {
    invokeMock.mockResolvedValueOnce(createTodoSnapshotPayload({
      workspacePath: '/workspace/other',
    }));

    await expect(
      new TauriTodoService().loadTodos({ workspacePath: MESSAGE_BUS_FIXTURE_WORKSPACE }),
    ).rejects.toMatchObject({ code: 'IPC_ERROR', message: 'Todo command failed' });
  });

  it('rejects malformed todo payloads as stable IPC errors', async () => {
    invokeMock.mockResolvedValueOnce({
      ...createTodoSnapshotPayload(),
      items: null,
    });

    await expect(
      new TauriTodoService().loadTodos({ workspacePath: MESSAGE_BUS_FIXTURE_WORKSPACE }),
    ).rejects.toMatchObject({ code: 'IPC_ERROR' });
  });

  it('redacts structured backend errors without leaking titles or paths', async () => {
    invokeMock.mockRejectedValueOnce({
      code: 'CONFLICT',
      message: `stale revision for todo-1 at ${MESSAGE_BUS_FIXTURE_WORKSPACE}`,
      context: {
        operation: 'execution_coordination_todo_mutate',
        resource: 'todo_item',
        todoId: 'todo-1',
        workspacePath: MESSAGE_BUS_FIXTURE_WORKSPACE,
      },
    });

    const error = await new TauriTodoService().mutateTodo({
      action: 'set-status',
      workspacePath: MESSAGE_BUS_FIXTURE_WORKSPACE,
      expectedRevision: 99,
      todoId: 'todo-1',
      status: 'completed',
    }).catch((cause) => cause);

    expect(error.code).toBe('CONFLICT');
    expect(error.message).toBe('Todo command conflicts with current application state');
    expect(error.context).toBeUndefined();
    expect(String(error)).not.toContain('todo-1');
    expect(String(error)).not.toContain(MESSAGE_BUS_FIXTURE_WORKSPACE);
  });

  it('normalizes legacy string rejections without leaking backend text', async () => {
    invokeMock.mockRejectedValueOnce('legacy todo failure');

    await expect(
      new TauriTodoService().loadTodos({ workspacePath: MESSAGE_BUS_FIXTURE_WORKSPACE }),
    ).rejects.toMatchObject({
      code: 'IPC_ERROR',
      message: 'Todo command failed',
    });
  });

  it('rejects empty workspace scopes before issuing any command', async () => {
    await expect(
      new TauriTodoService().loadTodos({ workspacePath: '  ' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(
      new TauriTodoService().mutateTodo({
        action: 'remove-todo',
        workspacePath: '',
        expectedRevision: 1,
        todoId: 'todo-1',
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(invokeMock).not.toHaveBeenCalled();
  });
});

function createCronTaskSnapshotPayload(): {
  catalogRevision: number;
  capabilities: Record<string, unknown>;
  tasks: Array<{
    id: string;
    revision: number;
    enabled: boolean;
    name: string;
    description: string | null;
    cronExpression: string;
    remainingRuns: number | null;
    nextRunAt: string | null;
    createdAt: string;
    updatedAt: string;
    action: Record<string, unknown>;
  }>;
} {
  return {
    catalogRevision: 1,
    capabilities: {
      adapter: 'tauri',
      persistence: 'config',
      scheduler: 'simulated',
      mutations: 'simulated',
      hostExecution: 'disabled',
      networkAccess: 'disabled',
      modelExecution: 'disabled',
      logs: 'simulated',
      results: 'simulated',
      promptHandoff: 'simulated',
    },
    tasks: [
      {
        id: 'cron-workspace-check',
        revision: 1,
        enabled: true,
        name: 'Workspace health check',
        description: 'A finite Bash configuration.',
        cronExpression: '*/30 * * * *',
        remainingRuns: 6,
        nextRunAt: '2026-07-18T00:30:00.000Z',
        createdAt: '2026-07-17T08:00:00.000Z',
        updatedAt: '2026-07-17T08:00:00.000Z',
        action: { kind: 'bash', script: 'pnpm check', workingDirectory: '/workspace/nona' },
      },
    ],
  };
}

function createCronRunSnapshotPayload(): {
  history: Record<string, unknown>;
  taskSnapshot: ReturnType<typeof createCronTaskSnapshotPayload>;
  runs: Array<Record<string, unknown>>;
} {
  const taskSnapshot = createCronTaskSnapshotPayload();
  const httpRun: Record<string, unknown> = {
    id: 'cron-run-http-1',
    taskId: 'cron-http-summary',
    taskRevision: 1,
    attempt: 1,
    trigger: 'manual',
    retryOf: null,
    status: 'failed',
    startedAt: '2026-07-17T09:15:00.000Z',
    completedAt: '2026-07-17T09:15:00.000Z',
    durationMs: 24,
    logs: [
      {
        timestamp: '2026-07-17T09:15:00.000Z',
        level: 'warn',
        message: 'Mock HTTP action failed without network access.',
      },
    ],
    result: null,
    failure: {
      code: 'SIMULATED_HTTP_FAILURE',
      message: 'The Mock HTTP action was rejected without contacting the configured endpoint.',
      retryable: true,
    },
    handoff: null,
  };
  const bashRun: Record<string, unknown> = {
    id: 'cron-run-bash-1',
    taskId: 'cron-workspace-check',
    taskRevision: 1,
    attempt: 1,
    trigger: 'manual',
    retryOf: null,
    status: 'succeeded',
    startedAt: '2026-07-17T08:30:00.000Z',
    completedAt: '2026-07-17T08:30:00.000Z',
    durationMs: 18,
    logs: [
      {
        timestamp: '2026-07-17T08:30:00.000Z',
        level: 'info',
        message: 'Mock Bash action completed without host execution.',
      },
    ],
    result: { kind: 'bash', exitCode: 0, summary: 'Mock Bash action completed in 18 ms.' },
    failure: null,
    handoff: null,
  };
  const runs = [httpRun, bashRun];
  const history: Record<string, unknown> = {
    historyRevision: 1,
    capabilities: {
      adapter: 'tauri',
      persistence: 'config',
      execution: 'simulated',
      logs: 'simulated',
      results: 'simulated',
      retry: 'simulated',
      promptHandoff: 'simulated',
      hostExecution: 'disabled',
      networkAccess: 'disabled',
      modelExecution: 'disabled',
    },
    filter: { taskId: null, status: null },
    // The bounded history read always reports whether older runs were dropped, so the
    // mapped snapshot carries this key even when nothing was truncated.
    hasMore: false,
    runs,
  };
  return { history, taskSnapshot, runs };
}

function createPayload(action: string, fields: Record<string, unknown>): Record<string, unknown> {
  return { action, ...fields };
}

function draftPayload(draft: CronTaskDraft): Record<string, unknown> {
  return {
    name: draft.name,
    description: draft.description,
    cronExpression: draft.cronExpression,
    remainingRuns: draft.remainingRuns,
    action: draft.action.kind === 'http'
      ? {
          kind: 'http',
          method: draft.action.method,
          url: draft.action.url,
          headers: draft.action.headers.map((header) => ({ name: header.name, value: header.value })),
          body: draft.action.body,
        }
      : draft.action.kind === 'bash'
        ? { kind: 'bash', script: draft.action.script, workingDirectory: draft.action.workingDirectory }
        : { kind: 'prompt', prompt: draft.action.prompt, workingDirectory: draft.action.workingDirectory },
  };
}
