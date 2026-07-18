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
});
