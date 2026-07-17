import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createAppServices } from '../app/createAppServices';
import { MockHealthService } from '../services/MockHealthService';
import { TauriHealthService } from '../services/TauriHealthService';
import { MockWorkspaceService } from '../services/MockWorkspaceService';
import { TauriWorkspaceService } from '../services/TauriWorkspaceService';
import { MockPipelineService } from '../services/MockPipelineService';
import { TauriPipelineService } from '../services/TauriPipelineService';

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
    });

    expect(services.health).toBeInstanceOf(MockHealthService);
    expect(services.workspace).toBeInstanceOf(MockWorkspaceService);
    expect(services.pipeline).toBeInstanceOf(MockPipelineService);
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
    });

    expect(services.health).toBeInstanceOf(TauriHealthService);
    expect(services.workspace).toBeInstanceOf(TauriWorkspaceService);
    expect(services.pipeline).toBeInstanceOf(TauriPipelineService);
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
    });

    expect(services.health).toBeInstanceOf(MockHealthService);
    expect(services.workspace).toBeInstanceOf(TauriWorkspaceService);
    expect(services.pipeline).toBeInstanceOf(MockPipelineService);
  });
});
