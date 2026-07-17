import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { isTauriAvailable, createDefaultRuntimeConfig, type RuntimeConfig } from '../app/runtimeConfig';

describe('runtimeConfig', () => {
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
    });

    it('should default to tauri when Tauri is available', () => {
      (window as any).__TAURI__ = {};

      const config = createDefaultRuntimeConfig();

      expect(config.dataSource).toBe('tauri');
      expect(config.features.workspace).toBe('tauri');
      expect(config.features.pipeline).toBe('tauri');
      expect(config.features.health).toBe('tauri');
    });

    it('should allow overriding dataSource', () => {
      delete (window as any).__TAURI__;

      const config = createDefaultRuntimeConfig({ dataSource: 'tauri' });

      expect(config.dataSource).toBe('tauri');
      expect(config.features.workspace).toBe('tauri');
    });

    it('should allow partial feature overrides', () => {
      (window as any).__TAURI__ = {};

      const config = createDefaultRuntimeConfig({
        features: {
          workspace: 'mock',
          pipeline: 'tauri',
          health: 'tauri',
        },
      });

      expect(config.dataSource).toBe('tauri');
      expect(config.features.workspace).toBe('mock');
      expect(config.features.pipeline).toBe('tauri');
      expect(config.features.health).toBe('tauri');
    });
  });
});
