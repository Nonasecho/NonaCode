import { describe, expect, it } from 'vitest';
import { appUpdateTauriCapabilities } from '../../../domain/appSettings';
import { createAppUpdateFixture } from '../../../mocks/fixtures/appSettingsFixtures';
import { AppError } from '../../../shared/types';
import { mapAppUpdateSnapshotIpc } from './appUpdateMapper';

function appUpdateSnapshotPayload(
  overrides: Partial<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    revision: 2,
    capabilities: { ...appUpdateTauriCapabilities },
    currentVersion: '0.1.0',
    latestVersion: '0.2.0',
    status: 'available',
    release: {
      version: '0.2.0',
      name: 'Mock Settings Refresh',
      notes: '新增设置与确定性更新流程，用于桌面交互验收。',
      publishedAt: '2026-07-23T00:00:00.000Z',
      sizeLabel: '18 MB (Mock)',
    },
    checkedAt: null,
    downloadedAt: null,
    progress: 0,
    ...overrides,
  };
}

describe('mapAppUpdateSnapshotIpc', () => {
  it('maps a valid Tauri snapshot to detached domain data', () => {
    const payload = appUpdateSnapshotPayload();
    const mapped = mapAppUpdateSnapshotIpc(payload);

    expect(mapped).toMatchObject({
      revision: 2,
      currentVersion: '0.1.0',
      latestVersion: '0.2.0',
      status: 'available',
      checkedAt: null,
      downloadedAt: null,
      progress: 0,
    });
    expect(mapped).not.toBe(payload);
    expect(mapped.release).not.toBe(payload.release);
    expect(mapped.capabilities).toEqual({ ...appUpdateTauriCapabilities });
  });

  it('accepts the Mock capability variant as well', () => {
    const fixture = createAppUpdateFixture();
    expect(mapAppUpdateSnapshotIpc({
      ...fixture,
      capabilities: { ...fixture.capabilities },
    }).capabilities).toMatchObject({
      adapter: 'mock-scenario',
      persistence: 'session-only',
      check: 'simulated',
      download: 'simulated',
    });
  });

  it('rejects malformed scalar, enum, and capability fields', () => {
    expect(() => mapAppUpdateSnapshotIpc({
      ...appUpdateSnapshotPayload(),
      revision: 'one',
    })).toThrow(AppError);

    expect(() => mapAppUpdateSnapshotIpc({
      ...appUpdateSnapshotPayload(),
      status: 'installing',
    })).toThrow(AppError);

    expect(() => mapAppUpdateSnapshotIpc({
      ...appUpdateSnapshotPayload(),
      progress: 'fast',
    })).toThrow(AppError);

    expect(() => mapAppUpdateSnapshotIpc({
      ...appUpdateSnapshotPayload(),
      capabilities: { ...appUpdateTauriCapabilities, download: 'native' },
    })).toThrow(AppError);

    expect(() => mapAppUpdateSnapshotIpc({
      ...appUpdateSnapshotPayload(),
      capabilities: { ...appUpdateTauriCapabilities, extra: 'unknown' },
    })).toThrow(AppError);
  });

  it('rejects malformed nullable and nested release fields', () => {
    expect(() => mapAppUpdateSnapshotIpc({
      ...appUpdateSnapshotPayload(),
      release: null,
      status: 'up-to-date',
      currentVersion: '0.2.0',
    })).not.toThrow(AppError);

    expect(() => mapAppUpdateSnapshotIpc({
      ...appUpdateSnapshotPayload(),
      release: 'not-an-object',
    })).toThrow(AppError);

    expect(() => mapAppUpdateSnapshotIpc({
      ...appUpdateSnapshotPayload(),
      release: { ...(appUpdateSnapshotPayload().release as Record<string, unknown>), publishedAt: 'yesterday' },
    })).toThrow(AppError);

    expect(() => mapAppUpdateSnapshotIpc({
      ...appUpdateSnapshotPayload(),
      checkedAt: '2026-07-23',
    })).toThrow(AppError);
  });

  it('rejects payloads that violate the domain update invariants', () => {
    expect(() => mapAppUpdateSnapshotIpc({
      ...appUpdateSnapshotPayload(),
      status: 'up-to-date',
    })).toThrow(/App update snapshot/);

    expect(() => mapAppUpdateSnapshotIpc({
      ...appUpdateSnapshotPayload(),
      status: 'available',
      currentVersion: '0.3.0',
    })).toThrow(/App update snapshot/);
  });
});
