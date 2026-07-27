import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  DEV_SERVER_HOST,
  DEV_SERVER_PORT,
  DEV_SERVER_URL,
  isTauriAvailable,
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

    it('should return true when __TAURI__ is present', () => {
      (window as any).__TAURI__ = {};
      expect(isTauriAvailable()).toBe(true);
    });

    it('should return false when __TAURI__ is absent', () => {
      delete (window as any).__TAURI__;
      expect(isTauriAvailable()).toBe(false);
    });
  });

  describe('createDefaultRuntimeConfig', () => {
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

    it('should default to mock when Tauri is not available', () => {
      delete (window as any).__TAURI__;

      const config = createDefaultRuntimeConfig();

      expect(config.dataSource).toBe('mock');
      expect(config.features.workspace).toBe('mock');
      expect(config.features.pipeline).toBe('mock');
      expect(config.features.health).toBe('mock');
      expect(config.features.conversationCatalog).toBe('mock');
      expect(config.features.chatTranscript).toBe('mock');
      expect(config.features.historySearch).toBe('mock');
      expect(config.features.providerModelSettings).toBe('mock');
      expect(config.platform).toBe('mock');
    });

    it('should default to tauri when Tauri is available', () => {
      (window as any).__TAURI__ = {};

      const config = createDefaultRuntimeConfig();

      expect(config.dataSource).toBe('tauri');
      expect(config.features.workspace).toBe('tauri');
      expect(config.features.pipeline).toBe('tauri');
      expect(config.features.health).toBe('tauri');
      expect(config.features.conversationCatalog).toBe('tauri');
      expect(config.features.chatTranscript).toBe('tauri');
      expect(config.features.historySearch).toBe('tauri');
      expect(config.features.providerModelSettings).toBe('tauri');
      expect(config.platform).toBe('tauri');
    });

    it('should allow overriding dataSource', () => {
      delete (window as any).__TAURI__;

      const config = createDefaultRuntimeConfig({ dataSource: 'tauri' });

      expect(config.dataSource).toBe('tauri');
      expect(config.features.workspace).toBe('tauri');
      expect(config.platform).toBe('tauri');
    });

    it('should allow partial feature overrides', () => {
      (window as any).__TAURI__ = {};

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
      (window as any).__TAURI__ = {};

      const config = createDefaultRuntimeConfig({ features: { pipeline: 'mock' } });

      expect(config.features.pipeline).toBe('mock');
      expect(config.features.workspace).toBe('tauri');
      expect(config.features.health).toBe('tauri');
      expect(config.features.conversationCatalog).toBe('tauri');
    });

    it('should allow overriding conversationCatalog independently', () => {
      (window as any).__TAURI__ = {};

      const config = createDefaultRuntimeConfig({ features: { conversationCatalog: 'mock' } });

      expect(config.features.conversationCatalog).toBe('mock');
      expect(config.features.workspace).toBe('tauri');
      expect(config.features.pipeline).toBe('tauri');
      expect(config.features.health).toBe('tauri');
      expect(config.features.chatTranscript).toBe('tauri');
    });

    it('should allow overriding chatTranscript independently', () => {
      (window as any).__TAURI__ = {};

      const config = createDefaultRuntimeConfig({ features: { chatTranscript: 'mock' } });

      expect(config.features.chatTranscript).toBe('mock');
      expect(config.features.workspace).toBe('tauri');
      expect(config.features.pipeline).toBe('tauri');
      expect(config.features.health).toBe('tauri');
      expect(config.features.conversationCatalog).toBe('tauri');
      expect(config.features.historySearch).toBe('tauri');
    });

    it('should allow overriding historySearch independently', () => {
      (window as any).__TAURI__ = {};

      const config = createDefaultRuntimeConfig({ features: { historySearch: 'mock' } });

      expect(config.features.historySearch).toBe('mock');
      expect(config.features.workspace).toBe('tauri');
      expect(config.features.pipeline).toBe('tauri');
      expect(config.features.health).toBe('tauri');
      expect(config.features.conversationCatalog).toBe('tauri');
      expect(config.features.chatTranscript).toBe('tauri');
    });

    it('should allow overriding providerModelSettings independently', () => {
      (window as any).__TAURI__ = {};

      const config = createDefaultRuntimeConfig({ features: { providerModelSettings: 'mock' } });

      expect(config.features.providerModelSettings).toBe('mock');
      expect(config.features.workspace).toBe('tauri');
      expect(config.features.pipeline).toBe('tauri');
      expect(config.features.conversationCatalog).toBe('tauri');
      expect(config.features.chatTranscript).toBe('tauri');
      expect(config.features.historySearch).toBe('tauri');
    });

    it('keeps RUNTIME_FEATURE_KEYS consistent with the generated features keys', () => {
      const config = createDefaultRuntimeConfig();

      expect(Object.keys(config.features).sort()).toEqual([...RUNTIME_FEATURE_KEYS].sort());
    });

    it('should allow overriding platform independently', () => {
      (window as any).__TAURI__ = {};

      const config = createDefaultRuntimeConfig({ platform: 'mock' });

      expect(config.dataSource).toBe('tauri');
      expect(config.platform).toBe('mock');
    });

    it('should return a config with all fields for a full override', () => {
      const config = createDefaultRuntimeConfig({
        dataSource: 'mock',
        features: { workspace: 'mock', pipeline: 'mock', health: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock' },
        platform: 'mock',
      });

      const expected: RuntimeConfig = {
        dataSource: 'mock',
        features: { workspace: 'mock', pipeline: 'mock', health: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock' },
        platform: 'mock',
      };

      expect(config).toEqual(expected);
    });
  });

  describe('resolveEffectiveDataSource', () => {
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

    it('falls back to mock when tauri is requested without a Tauri runtime', () => {
      delete (window as any).__TAURI__;
      expect(resolveEffectiveDataSource('tauri')).toBe('mock');
    });

    it('keeps tauri when the Tauri runtime is available', () => {
      (window as any).__TAURI__ = {};
      expect(resolveEffectiveDataSource('tauri')).toBe('tauri');
    });

    it('keeps mock regardless of Tauri availability', () => {
      delete (window as any).__TAURI__;
      expect(resolveEffectiveDataSource('mock')).toBe('mock');
      (window as any).__TAURI__ = {};
      expect(resolveEffectiveDataSource('mock')).toBe('mock');
    });
  });
});
