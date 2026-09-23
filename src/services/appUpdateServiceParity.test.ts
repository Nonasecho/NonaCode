import { invoke } from '@tauri-apps/api/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppUpdateCommandInput, AppUpdateSnapshot } from '../domain/appSettings';
import { MockAppSettingsStore } from '../mocks/MockAppSettingsStore';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { AppError } from '../shared/types';
import { MockAppUpdateService } from './MockAppUpdateService';
import { TauriAppUpdateService } from './TauriAppUpdateService';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);

const SNAPSHOT_KEYS = [
  'capabilities',
  'checkedAt',
  'currentVersion',
  'downloadedAt',
  'latestVersion',
  'progress',
  'release',
  'revision',
  'status',
];

type RuntimeStub = ScenarioRuntimeLike & {
  logEvent: ReturnType<typeof vi.fn>;
  maybeThrow: ReturnType<typeof vi.fn>;
  delay: ReturnType<typeof vi.fn>;
};

/**
 * Implements every member of ScenarioRuntimeLike. An earlier version of this stub only
 * provided the three methods this file appeared to need and cast away the rest, which
 * hid a missing `isoNow` until the store actually called it — so the full surface is
 * spelled out here on purpose.
 */
function createRuntime(): RuntimeStub {
  const stub: ScenarioRuntimeLike = {
    now: () => Date.parse('2026-01-01T00:00:00.000Z'),
    isoNow: () => '2026-01-01T00:00:00.000Z',
    nextId: (prefix: string) => `${prefix}-1`,
    delay: async () => undefined,
    reset: () => undefined,
    step: () => undefined,
    injectError: () => undefined,
    clearError: () => undefined,
    maybeThrow: () => undefined,
    logEvent: () => undefined,
    getEvents: () => [],
  };
  return Object.assign(stub, {
    logEvent: vi.fn(),
    maybeThrow: vi.fn(),
    delay: vi.fn(async () => undefined),
  }) as RuntimeStub;
}

function mockService(runtime = createRuntime()): MockAppUpdateService {
  return new MockAppUpdateService(runtime, new MockAppSettingsStore(runtime));
}

/**
 * The adapter maps the IPC response, so an unknown payload makes it throw — which is
 * fine here: the assertions below are about what reached `invoke`, not about the
 * mapped result. The mapper itself is covered by appUpdateMapper.test.ts.
 */
async function callsMadeBy(action: () => Promise<unknown>): Promise<void> {
  await action().catch(() => undefined);
}

describe('AppUpdateService: the mock and the Tauri adapter agree on the contract', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockRejectedValue(new Error('payload not stubbed'));
  });

  it('projects a command onto the closed wire shape, dropping stray fields', async () => {
    const hostile = {
      expectedRevision: 3,
      secret: 'should-never-cross-ipc',
      sourceText: 'nor-this',
    } as unknown as AppUpdateCommandInput;

    await callsMadeBy(() => new TauriAppUpdateService().checkForUpdates(hostile));

    expect(invokeMock).toHaveBeenCalledWith('check_for_updates', { input: { expectedRevision: 3 } });
    const payload = invokeMock.mock.calls[0][1] as { input: Record<string, unknown> };
    expect(Object.keys(payload.input)).toEqual(['expectedRevision']);
    expect(JSON.stringify(invokeMock.mock.calls[0])).not.toContain('should-never-cross-ipc');
  });

  it('projects download the same way and keeps the distinct command names', async () => {
    await callsMadeBy(() => new TauriAppUpdateService().downloadUpdate({ expectedRevision: 7 }));

    expect(invokeMock).toHaveBeenCalledWith('download_update', { input: { expectedRevision: 7 } });
  });

  it('loads without any arguments at all', async () => {
    await callsMadeBy(() => new TauriAppUpdateService().loadUpdate());

    expect(invokeMock).toHaveBeenCalledWith('app_update_load');
    expect(invokeMock.mock.calls[0]).toHaveLength(1);
  });

  it('wraps every failed IPC call as an AppError', async () => {
    const service = new TauriAppUpdateService();

    await expect(service.loadUpdate()).rejects.toBeInstanceOf(AppError);
    await expect(service.checkForUpdates({ expectedRevision: 1 })).rejects.toBeInstanceOf(AppError);
    await expect(service.downloadUpdate({ expectedRevision: 1 })).rejects.toBeInstanceOf(AppError);
  });

  it('the mock returns exactly the snapshot shape the store produces', async () => {
    const runtime = createRuntime();
    const store = new MockAppSettingsStore(runtime);
    const fromStore: AppUpdateSnapshot = store.readUpdate();

    const fromMock = await new MockAppUpdateService(runtime, store).loadUpdate();

    expect(Object.keys(fromMock).sort()).toEqual(Object.keys(fromStore).sort());
    expect(Object.keys(fromMock).sort()).toEqual(SNAPSHOT_KEYS);
  });

  it('reports a distinct scenario event per operation', async () => {
    const load = createRuntime();
    await mockService(load).loadUpdate();
    expect(load.logEvent).toHaveBeenCalledWith('appUpdate.load');

    const check = createRuntime();
    await mockService(check).checkForUpdates({ expectedRevision: 1 });
    expect(check.logEvent).toHaveBeenCalledWith('appUpdate.check');

    const download = createRuntime();
    await mockService(download).downloadUpdate({ expectedRevision: 1 });
    expect(download.logEvent).toHaveBeenCalledWith('appUpdate.download');
  });

  it('accepts a positive revision and rejects a non-positive one', async () => {
    await expect(mockService().checkForUpdates({ expectedRevision: 1 })).resolves.toBeDefined();

    await expect(mockService().checkForUpdates({ expectedRevision: 0 })).rejects.toBeInstanceOf(AppError);
    await expect(mockService().downloadUpdate({} as AppUpdateCommandInput)).rejects.toBeInstanceOf(AppError);
  });
});
