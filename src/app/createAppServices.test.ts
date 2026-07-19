import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createAppServices } from '../app/createAppServices';
import { MockHealthService } from '../services/MockHealthService';
import { TauriHealthService } from '../services/TauriHealthService';
import { MockWorkspaceService } from '../services/MockWorkspaceService';
import { TauriWorkspaceService } from '../services/TauriWorkspaceService';
import { MockPipelineService } from '../services/MockPipelineService';
import { TauriPipelineService } from '../services/TauriPipelineService';
import { MockPlatformPort } from '../services/MockPlatformPort';
import { TauriPlatformPort } from '../services/TauriPlatformPort';
import { MockConversationCatalogService } from '../services/MockConversationCatalogService';
import { MockHistorySearchService } from '../services/MockHistorySearchService';
import { MockChatTranscriptService } from '../services/MockChatTranscriptService';
import { MockChatComposerService } from '../services/MockChatComposerService';
import { MockChatStreamingService } from '../services/MockChatStreamingService';
import { MockChatTurnQueueService } from '../services/MockChatTurnQueueService';
import { MockChatContextService } from '../services/MockChatContextService';
import { MockFileTreeService } from '../services/MockFileTreeService';
import { MockWorkspaceDocumentService } from '../services/MockWorkspaceDocumentService';
import { chatComposerScopeInput, sendChatMessageInput } from '../domain/chatComposer';
import { chatTranscriptInput } from '../domain/chatTranscript';
import { historySearchInput, loadHistorySegmentInput } from '../domain/historySearch';
import { startChatResponseInput } from '../domain/chatStreaming';

describe('createAppServices', () => {
  let originalTauri: unknown;

  beforeEach(() => {
    originalTauri = (window as any).__TAURI__;
  });

  afterEach(() => {
    if (originalTauri !== undefined) {
      (window as any).__TAURI__ = originalTauri;
    } else {
      delete (window as any).__TAURI__;
    }
  });

  it('should create mock services when dataSource is mock', () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: {
        health: 'mock',
        workspace: 'mock',
        pipeline: 'mock',
      },
      platform: 'mock',
    });

    expect(services.health).toBeInstanceOf(MockHealthService);
    expect(services.workspace).toBeInstanceOf(MockWorkspaceService);
    expect(services.pipeline).toBeInstanceOf(MockPipelineService);
    expect(services.conversationCatalog).toBeInstanceOf(MockConversationCatalogService);
    expect(services.historySearch).toBeInstanceOf(MockHistorySearchService);
    expect(services.chatTranscript).toBeInstanceOf(MockChatTranscriptService);
    expect(services.chatComposer).toBeInstanceOf(MockChatComposerService);
    expect(services.chatStreaming).toBeInstanceOf(MockChatStreamingService);
    expect(services.chatToolApproval).toBe(services.chatStreaming);
    expect(services.chatTurnQueue).toBeInstanceOf(MockChatTurnQueueService);
    expect(services.chatContext).toBeInstanceOf(MockChatContextService);
    expect(services.fileTree).toBeInstanceOf(MockFileTreeService);
    expect(services.workspaceDocument).toBeInstanceOf(MockWorkspaceDocumentService);
    expect(services.platform).toBeInstanceOf(MockPlatformPort);
  });

  it('should create tauri services when dataSource is tauri', () => {
    (window as any).__TAURI__ = { invoke: () => {} };

    const services = createAppServices({
      dataSource: 'tauri',
      features: {
        health: 'tauri',
        workspace: 'tauri',
        pipeline: 'tauri',
      },
      platform: 'tauri',
    });

    expect(services.health).toBeInstanceOf(TauriHealthService);
    expect(services.workspace).toBeInstanceOf(TauriWorkspaceService);
    expect(services.pipeline).toBeInstanceOf(TauriPipelineService);
    expect(services.conversationCatalog).toBeInstanceOf(MockConversationCatalogService);
    expect(services.historySearch).toBeInstanceOf(MockHistorySearchService);
    expect(services.chatTranscript).toBeInstanceOf(MockChatTranscriptService);
    expect(services.chatComposer).toBeInstanceOf(MockChatComposerService);
    expect(services.chatStreaming).toBeInstanceOf(MockChatStreamingService);
    expect(services.chatToolApproval).toBe(services.chatStreaming);
    expect(services.chatTurnQueue).toBeInstanceOf(MockChatTurnQueueService);
    expect(services.chatContext).toBeInstanceOf(MockChatContextService);
    expect(services.fileTree).toBeInstanceOf(MockFileTreeService);
    expect(services.workspaceDocument).toBeInstanceOf(MockWorkspaceDocumentService);
    expect(services.platform).toBeInstanceOf(TauriPlatformPort);
  });

  it('should support mixed service implementations', () => {
    (window as any).__TAURI__ = { invoke: () => {} };

    const services = createAppServices({
      dataSource: 'tauri',
      features: {
        health: 'mock',
        workspace: 'tauri',
        pipeline: 'mock',
      },
      platform: 'mock',
    });

    expect(services.health).toBeInstanceOf(MockHealthService);
    expect(services.workspace).toBeInstanceOf(TauriWorkspaceService);
    expect(services.pipeline).toBeInstanceOf(MockPipelineService);
    expect(services.platform).toBeInstanceOf(MockPlatformPort);
  });

  it('shares one canonical message source across composer, transcript, search, and locator', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: {
        health: 'mock',
        workspace: 'mock',
        pipeline: 'mock',
      },
      platform: 'mock',
    });
    const workspacePath = '/mock/workspace';
    const conversationId = 'conversation-architecture';

    const adapterBaseline = await services.historySearch.search(historySearchInput(workspacePath, 'adapter'));
    expect(adapterBaseline.total).toBe(6);

    const configuration = await services.chatComposer.loadConfiguration(chatComposerScopeInput(
      workspacePath,
      conversationId,
    ));
    const sent = await services.chatComposer.sendMessage(sendChatMessageInput(
      workspacePath,
      conversationId,
      'C04 canonical shared message',
      configuration.defaultContext,
    ));
    const streamed = await services.chatStreaming.startResponse(startChatResponseInput(
      workspacePath,
      conversationId,
      sent.message.id,
      sent.acceptedContext.modelId,
      sent.acceptedContext.modeId,
    ), () => {});

    const transcript = await services.chatTranscript.listMessages(chatTranscriptInput(
      workspacePath,
      conversationId,
    ));
    expect(transcript.items.at(-2)).toEqual(sent.message);
    expect(transcript.items.at(-1)).toEqual(streamed.message);

    const search = await services.historySearch.search(historySearchInput(workspacePath, 'canonical shared'));
    expect(search.items).toHaveLength(1);
    expect(search.items[0].messageId).toBe(sent.message.id);
    const segment = await services.historySearch.loadSegment(loadHistorySegmentInput(
      workspacePath,
      search.items[0].locator,
    ));
    expect(segment.targetMessageId).toBe(sent.message.id);
    expect(segment.messages.some((message) => message.id === sent.message.id)).toBe(true);
  });

  it('shares one canonical workspace file store across tree and document services', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: {
        health: 'mock',
        workspace: 'mock',
        pipeline: 'mock',
      },
      platform: 'mock',
    });
    const workspacePath = '/mock/workspace';
    const nodeId = 'file-root-readme';
    const originalPath = '/mock/workspace/README.md';
    const document = await services.workspaceDocument.load({ workspacePath, nodeId, path: originalPath });
    const saved = await services.workspaceDocument.save({
      workspacePath,
      nodeId,
      path: originalPath,
      baseRevision: document.revision,
      content: '# Shared canonical save',
    });
    expect((await services.fileTree.load({ workspacePath })).revision).toBe(saved.snapshot.revision);

    const renamed = await services.fileTree.rename({
      workspacePath,
      path: originalPath,
      name: 'GUIDE.md',
    });
    const nextPath = renamed.selectedPath;
    await expect(services.workspaceDocument.load({ workspacePath, nodeId, path: nextPath })).resolves.toMatchObject({
      nodeId,
      path: nextPath,
      name: 'GUIDE.md',
      content: '# Shared canonical save',
    });
  });
});
