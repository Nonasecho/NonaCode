import { invoke } from '@tauri-apps/api/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TauriHealthService } from './TauriHealthService';
import { TauriPipelineService } from './TauriPipelineService';
import { TauriWorkspaceService } from './TauriWorkspaceService';
import { TauriConversationCatalogService } from './TauriConversationCatalogService';
import { TauriChatTranscriptService } from './TauriChatTranscriptService';
import { TauriHistorySearchService } from './TauriHistorySearchService';
import { TauriProviderModelSettingsService } from './TauriProviderModelSettingsService';
import { pipelineLifecycleMutationInput, pipelineLifecycleScopeInput } from '../domain/pipeline';
import { chatTranscriptInput } from '../domain/chatTranscript';
import { historySearchInput, loadHistorySegmentInput } from '../domain/historySearch';
import { createProviderModelSettingsFixture } from '../mocks/fixtures/providerModelSettingsFixtures';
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
  createPipelineSummaryPayload,
  createWorkspacePayload,
} from '../test/tauriPayloadFixtures';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);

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
      lifecycleMutations: 'unavailable',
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

  it('rejects lifecycle reads and mutations without invoking a Tauri command', async () => {
    const service = new TauriPipelineService();
    await expect(service.queryLifecycle(pipelineLifecycleScopeInput('D:/code/NonaCode', 'pipeline-1')))
      .rejects.toMatchObject({ code: 'UNSUPPORTED_OPERATION' });
    await expect(service.mutateLifecycle(pipelineLifecycleMutationInput(
      'D:/code/NonaCode',
      'pipeline-1',
      1,
      'complete-stage',
    ))).rejects.toMatchObject({ code: 'UNSUPPORTED_OPERATION' });
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('runs the registered ledger create workflow in order', async () => {
    const pipelinePayload = createPipelineSummaryPayload();
    invokeMock
      .mockResolvedValueOnce('pipeline-1')
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce([pipelinePayload]);

    await expect(new TauriPipelineService().create({
      cwd: 'D:/code/NonaCode',
      taskSummary: 'Map contracts',
    })).resolves.toMatchObject({ pipelineId: 'pipeline-1', pipelineStatus: 'running' });
    expect(invokeMock.mock.calls).toEqual([
      ['create_pipeline', {
        expectedWorkspacePath: 'D:/code/NonaCode',
        taskSummary: 'Map contracts',
        stagesSnapshotJson: null,
      }],
      ['start_pipeline', { pipelineId: 'pipeline-1' }],
      ['append_stage_entry', {
        pipelineId: 'pipeline-1',
        stageId: 'intake',
        subagentRunId: null,
        providerId: null,
        model: null,
      }],
      ['query_active_pipelines', { cwd: 'D:/code/NonaCode' }],
    ]);
  });

  it.each([
    ['create_pipeline', [new Error('create failed')]],
    ['start_pipeline', ['pipeline-1', new Error('start failed')]],
    ['append_stage_entry', ['pipeline-1', undefined, new Error('append failed')]],
  ])('normalizes %s workflow failures and stops subsequent commands', async (command, outcomes) => {
    if (command === 'create_pipeline') {
      invokeMock.mockRejectedValueOnce(outcomes[0]);
    } else if (command === 'start_pipeline') {
      invokeMock.mockResolvedValueOnce(outcomes[0]).mockRejectedValueOnce(outcomes[1]);
    } else {
      invokeMock
        .mockResolvedValueOnce(outcomes[0])
        .mockResolvedValueOnce(outcomes[1])
        .mockRejectedValueOnce(outcomes[2]);
    }

    await expect(new TauriPipelineService().create({
      cwd: 'D:/code/NonaCode',
      taskSummary: 'Map contracts',
    })).rejects.toMatchObject({ code: 'IPC_ERROR' });
    const expectedCommands = command === 'create_pipeline'
      ? ['create_pipeline']
      : command === 'start_pipeline'
        ? ['create_pipeline', 'start_pipeline']
        : ['create_pipeline', 'start_pipeline', 'append_stage_entry'];
    expect(invokeMock.mock.calls.map(([name]) => name)).toEqual(expectedCommands);
  });

  it('does not call an unregistered request_new_pipeline command', async () => {
    const pipelinePayload = createPipelineSummaryPayload();
    invokeMock
      .mockResolvedValueOnce('pipeline-1')
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce([pipelinePayload]);

    await new TauriPipelineService().create({
      cwd: 'D:/code/NonaCode',
      taskSummary: 'Map contracts',
    });
    expect(invokeMock.mock.calls.some(([name]) => name === 'request_new_pipeline')).toBe(false);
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

  it('preserves structured conflicts and short-circuits the create workflow', async () => {
    invokeMock
      .mockResolvedValueOnce('pipeline-1')
      .mockRejectedValueOnce({
        code: 'CONFLICT',
        message: 'Command conflicts with current application state',
        context: { operation: 'start_pipeline', resource: 'pipeline' },
      });

    await expect(new TauriPipelineService().create({
      cwd: 'D:/code/NonaCode',
      taskSummary: 'Map contracts',
    })).rejects.toMatchObject({
      code: 'CONFLICT',
      message: 'Command conflicts with current application state',
      context: { operation: 'start_pipeline', resource: 'pipeline' },
    });
    expect(invokeMock.mock.calls.map(([name]) => name)).toEqual([
      'create_pipeline',
      'start_pipeline',
    ]);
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
      enabled: true,
    };
    const sourceText = '{"version":1,"providers":[]}';
    invokeMock
      .mockResolvedValueOnce(snapshot)
      .mockResolvedValueOnce({ ...snapshot, revision: 2 })
      .mockResolvedValueOnce(preview)
      .mockResolvedValueOnce({ ...snapshot, revision: 2 });

    await expect(service.loadSettings()).resolves.toEqual(snapshot);
    await expect(service.mutateSettings(mutation)).resolves.toMatchObject({ revision: 2 });
    await expect(service.previewImport({ sourceText })).resolves.toEqual(preview);
    await expect(service.applyImport({
      previewId: preview.id,
      expectedRevision: 1,
    })).resolves.toMatchObject({ revision: 2 });

    expect(invokeMock.mock.calls).toEqual([
      ['provider_model_settings_load'],
      ['provider_model_settings_mutate', { input: mutation }],
      ['provider_model_settings_preview_import', { input: { sourceText } }],
      ['provider_model_settings_apply_import', {
        input: { previewId: preview.id, expectedRevision: 1 },
      }],
    ]);
  });

  it('projects provider mutations onto closed IPC DTOs', async () => {
    const snapshot = createProviderModelSettingsFixture();
    const service = new TauriProviderModelSettingsService();
    invokeMock.mockResolvedValue(snapshot);

    await service.mutateSettings({
      action: 'update-provider',
      expectedRevision: 1,
      providerId: 'anthropic',
      displayName: 'Anthropic',
      baseUrl: 'https://api.anthropic.com',
      enabled: true,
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
        enabled: true,
        secret: 'nested-must-not-cross-ipc',
      },
    } as never);

    expect(invokeMock.mock.calls).toEqual([
      ['provider_model_settings_mutate', {
        input: {
          action: 'update-provider',
          expectedRevision: 1,
          providerId: 'anthropic',
          displayName: 'Anthropic',
          baseUrl: 'https://api.anthropic.com',
          enabled: true,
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
            enabled: true,
          },
        },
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
  };
}
