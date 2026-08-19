import { describe, it, expect, vi } from 'vitest';
import {
  DEV_SERVER_HOST,
  DEV_SERVER_PORT,
  DEV_SERVER_URL,
  isTauriAvailable,
  isChatRuntimeAvailable,
  createDefaultRuntimeConfig,
  resolveEffectiveDataSource,
  RUNTIME_FEATURE_KEYS,
  type RuntimeConfig,
} from '../app/runtimeConfig';

describe('runtimeConfig', () => {
  describe('dev server constants', () => {
    it('exports a fixed host, port and URL', () => {
      expect(DEV_SERVER_HOST).toBe('0.0.0.0');
      expect(DEV_SERVER_PORT).toBe(1420);
      expect(DEV_SERVER_URL).toBe('http://localhost:1420');
    });
  });

  describe('isTauriAvailable', () => {
    it('returns true for the Tauri v2 marker when the legacy global API is absent', () => {
      Reflect.deleteProperty(window, '__TAURI__');
      vi.stubGlobal('isTauri', true);

      expect('__TAURI__' in window).toBe(false);
      expect(isTauriAvailable()).toBe(true);
    });

    it('returns false when the Tauri v2 marker is absent', () => {
      vi.stubGlobal('isTauri', false);
      expect(isTauriAvailable()).toBe(false);
    });
  });

  describe('createDefaultRuntimeConfig', () => {
    it('should default to mock when Tauri is not available', () => {
      vi.stubGlobal('isTauri', false);

      const config = createDefaultRuntimeConfig();

      expect(config.dataSource).toBe('mock');
      expect(config.features.workspace).toBe('mock');
      expect(config.features.pipeline).toBe('mock');
      expect(config.features.health).toBe('mock');
      expect(config.features.conversationCatalog).toBe('mock');
      expect(config.features.chatTranscript).toBe('mock');
      expect(config.features.historySearch).toBe('mock');
      expect(config.features.providerModelSettings).toBe('mock');
      expect(config.features.agentCatalog).toBe('mock');
      expect(config.features.delegation).toBe('mock');
      expect(config.features.stageWorkflow).toBe('mock');
      expect(config.features.skillLibrary).toBe('mock');
      expect(config.features.chatTurnQueue).toBe('mock');
      expect(config.features.appSettings).toBe('mock');
      expect(config.platform).toBe('mock');
    });

    it('should default to tauri when Tauri is available', () => {
      vi.stubGlobal('isTauri', true);

      const config = createDefaultRuntimeConfig();

      expect(config.dataSource).toBe('tauri');
      expect(config.features.workspace).toBe('tauri');
      expect(config.features.pipeline).toBe('tauri');
      expect(config.features.health).toBe('tauri');
      expect(config.features.conversationCatalog).toBe('tauri');
      expect(config.features.chatTranscript).toBe('tauri');
      expect(config.features.historySearch).toBe('tauri');
      expect(config.features.providerModelSettings).toBe('tauri');
      expect(config.features.agentCatalog).toBe('tauri');
      expect(config.features.delegation).toBe('tauri');
      expect(config.features.stageWorkflow).toBe('tauri');
      expect(config.features.skillLibrary).toBe('tauri');
      expect(config.features.chatTurnQueue).toBe('tauri');
      expect(config.features.appSettings).toBe('tauri');
      expect(config.platform).toBe('tauri');
    });

    it('should allow overriding dataSource', () => {
      vi.stubGlobal('isTauri', false);

      const config = createDefaultRuntimeConfig({ dataSource: 'tauri' });

      expect(config.dataSource).toBe('tauri');
      expect(config.features.workspace).toBe('tauri');
      expect(config.platform).toBe('tauri');
    });

    it('should allow partial feature overrides', () => {
      vi.stubGlobal('isTauri', true);

      const config = createDefaultRuntimeConfig({
        features: { workspace: 'mock', pipeline: 'tauri', health: 'tauri' },
      });

      expect(config.dataSource).toBe('tauri');
      expect(config.features.workspace).toBe('mock');
      expect(config.features.pipeline).toBe('tauri');
      expect(config.features.conversationCatalog).toBe('tauri');
      expect(config.features.providerModelSettings).toBe('tauri');
    });

    it('should allow a single-key partial feature override with the rest defaulted', () => {
      vi.stubGlobal('isTauri', true);

      const config = createDefaultRuntimeConfig({ features: { pipeline: 'mock' } });

      expect(config.features.pipeline).toBe('mock');
      expect(config.features.workspace).toBe('tauri');
      expect(config.features.health).toBe('tauri');
      expect(config.features.conversationCatalog).toBe('tauri');
    });

    it('should allow overriding conversationCatalog independently', () => {
      vi.stubGlobal('isTauri', true);

      const config = createDefaultRuntimeConfig({ features: { conversationCatalog: 'mock' } });

      expect(config.features.conversationCatalog).toBe('mock');
      expect(config.features.workspace).toBe('tauri');
      expect(config.features.pipeline).toBe('tauri');
      expect(config.features.health).toBe('tauri');
      expect(config.features.chatTranscript).toBe('tauri');
    });

    it('should allow overriding chatTranscript independently', () => {
      vi.stubGlobal('isTauri', true);

      const config = createDefaultRuntimeConfig({ features: { chatTranscript: 'mock' } });

      expect(config.features.chatTranscript).toBe('mock');
      expect(config.features.workspace).toBe('tauri');
      expect(config.features.pipeline).toBe('tauri');
      expect(config.features.health).toBe('tauri');
      expect(config.features.conversationCatalog).toBe('tauri');
      expect(config.features.historySearch).toBe('tauri');
    });

    it('should allow overriding historySearch independently', () => {
      vi.stubGlobal('isTauri', true);

      const config = createDefaultRuntimeConfig({ features: { historySearch: 'mock' } });

      expect(config.features.historySearch).toBe('mock');
      expect(config.features.workspace).toBe('tauri');
      expect(config.features.pipeline).toBe('tauri');
      expect(config.features.health).toBe('tauri');
      expect(config.features.conversationCatalog).toBe('tauri');
      expect(config.features.chatTranscript).toBe('tauri');
    });

    it('should allow overriding providerModelSettings independently', () => {
      vi.stubGlobal('isTauri', true);

      const config = createDefaultRuntimeConfig({ features: { providerModelSettings: 'mock' } });

      expect(config.features.providerModelSettings).toBe('mock');
      expect(config.features.workspace).toBe('tauri');
      expect(config.features.pipeline).toBe('tauri');
      expect(config.features.conversationCatalog).toBe('tauri');
      expect(config.features.chatTranscript).toBe('tauri');
      expect(config.features.historySearch).toBe('tauri');
    });

    it('should allow overriding Agent Catalog and Delegation independently', () => {
      vi.stubGlobal('isTauri', true);

      const catalogRollback = createDefaultRuntimeConfig({ features: { agentCatalog: 'mock' } });
      const delegationRollback = createDefaultRuntimeConfig({ features: { delegation: 'mock' } });

      expect(catalogRollback.features.agentCatalog).toBe('mock');
      expect(catalogRollback.features.delegation).toBe('tauri');
      expect(delegationRollback.features.agentCatalog).toBe('tauri');
      expect(delegationRollback.features.delegation).toBe('mock');
    });

    it('should allow overriding Stage Workflow independently', () => {
      vi.stubGlobal('isTauri', true);

      const config = createDefaultRuntimeConfig({ features: { stageWorkflow: 'mock' } });

      expect(config.features.stageWorkflow).toBe('mock');
      expect(config.features.workspace).toBe('tauri');
      expect(config.features.agentCatalog).toBe('tauri');
      expect(config.features.delegation).toBe('tauri');
      expect(config.features.skillLibrary).toBe('tauri');
    });

    it('should allow overriding Skill Library independently', () => {
      vi.stubGlobal('isTauri', true);

      const config = createDefaultRuntimeConfig({ features: { skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const } });

      expect(config.features.skillLibrary).toBe('mock');
      expect(config.features.workspace).toBe('tauri');
      expect(config.features.agentCatalog).toBe('tauri');
      expect(config.features.delegation).toBe('tauri');
      expect(config.features.providerModelSettings).toBe('tauri');
    });

    it('should allow overriding cronTasks independently', () => {
      vi.stubGlobal('isTauri', true);

      const config = createDefaultRuntimeConfig({ features: { cronTasks: 'mock' } });

      expect(config.features.cronTasks).toBe('mock');
      expect(config.features.workspace).toBe('tauri');
      expect(config.features.pipeline).toBe('tauri');
      expect(config.features.memoryOrganizer).toBe('tauri');
      expect(config.features.skillLibrary).toBe('tauri');
    });

    it('should allow overriding systemToolSettings and hooks independently', () => {
      vi.stubGlobal('isTauri', true);

      const toolsRollback = createDefaultRuntimeConfig({ features: { systemToolSettings: 'mock' } });
      const hooksRollback = createDefaultRuntimeConfig({ features: { hooks: 'mock' } });

      expect(toolsRollback.features.systemToolSettings).toBe('mock');
      expect(toolsRollback.features.hooks).toBe('tauri');
      expect(hooksRollback.features.systemToolSettings).toBe('tauri');
      expect(hooksRollback.features.hooks).toBe('mock');
      expect(hooksRollback.features.workspace).toBe('tauri');
    });

    it('should allow overriding appSettings independently', () => {
      vi.stubGlobal('isTauri', true);

      const config = createDefaultRuntimeConfig({ features: { appSettings: 'mock' } });

      expect(config.features.appSettings).toBe('mock');
      expect(config.features.workspace).toBe('tauri');
      expect(config.features.systemToolSettings).toBe('tauri');
      expect(config.features.hooks).toBe('tauri');
    });

    it('should allow overriding appUpdates independently', () => {
      vi.stubGlobal('isTauri', true);

      const config = createDefaultRuntimeConfig({ features: { appUpdates: 'mock' } });

      expect(config.features.appUpdates).toBe('mock');
      expect(config.features.appSettings).toBe('tauri');
      expect(config.features.workspace).toBe('tauri');
      expect(config.features.systemToolSettings).toBe('tauri');
      expect(config.features.hooks).toBe('tauri');
    });

    it('keeps RUNTIME_FEATURE_KEYS consistent with the generated features keys', () => {
      const config = createDefaultRuntimeConfig();

      expect(Object.keys(config.features).sort()).toEqual([...RUNTIME_FEATURE_KEYS].sort());
    });

    it('should allow overriding platform independently', () => {
      vi.stubGlobal('isTauri', true);

      const config = createDefaultRuntimeConfig({ platform: 'mock' });

      expect(config.dataSource).toBe('tauri');
      expect(config.platform).toBe('mock');
    });

    it('should return a config with all fields for a full override', () => {
      const config = createDefaultRuntimeConfig({
        dataSource: 'mock',
        features: { workspace: 'mock', pipeline: 'mock', health: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
        platform: 'mock',
      });

      const expected: RuntimeConfig = {
        dataSource: 'mock',
        features: { workspace: 'mock', pipeline: 'mock', health: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
        platform: 'mock',
      };

      expect(config).toEqual(expected);
    });
  });

  describe('resolveEffectiveDataSource', () => {
    it('falls back to mock when tauri is requested without a Tauri runtime', () => {
      vi.stubGlobal('isTauri', false);
      expect(resolveEffectiveDataSource('tauri')).toBe('mock');
    });

    it('keeps tauri when the Tauri runtime is available', () => {
      vi.stubGlobal('isTauri', true);
      expect(resolveEffectiveDataSource('tauri')).toBe('tauri');
    });

    it('keeps mock regardless of Tauri availability', () => {
      vi.stubGlobal('isTauri', false);
      expect(resolveEffectiveDataSource('mock')).toBe('mock');
      vi.stubGlobal('isTauri', true);
      expect(resolveEffectiveDataSource('mock')).toBe('mock');
    });
  });

  describe('isChatRuntimeAvailable', () => {
    it('allows chat mutations when the whole chat chain shares one aggregate source', () => {
      vi.stubGlobal('isTauri', true);
      const mockConfig = createDefaultRuntimeConfig({ dataSource: 'mock' });
      const tauriConfig = createDefaultRuntimeConfig({ dataSource: 'tauri' });
      const mixedConfig = createDefaultRuntimeConfig({
        dataSource: 'mock',
        features: { chatTranscript: 'tauri' },
      });

      expect(isChatRuntimeAvailable(mockConfig)).toBe(true);
      expect(isChatRuntimeAvailable(tauriConfig)).toBe(true);
      expect(isChatRuntimeAvailable(mixedConfig)).toBe(false);
    });

    it('rejects a chat write feature routed away from the shared aggregate', () => {
      vi.stubGlobal('isTauri', true);
      const mixedConfig = createDefaultRuntimeConfig({
        dataSource: 'tauri',
        features: { chatComposer: 'mock' },
      });

      expect(isChatRuntimeAvailable(mixedConfig)).toBe(false);
    });

    it('uses effective browser fallback when evaluating chat coherence', () => {
      vi.stubGlobal('isTauri', false);
      const requestedTauri = createDefaultRuntimeConfig({ dataSource: 'tauri' });

      expect(isChatRuntimeAvailable(requestedTauri)).toBe(true);
    });
  });
});
