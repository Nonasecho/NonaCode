import { describe, expect, it, vi } from 'vitest';
import type { TunnelService } from '../../contracts/TunnelService';
import { tunnelCapabilities, type TunnelWorkspaceSnapshot } from '../../domain/tunnel';
import { TunnelController } from './TunnelController';

const empty: TunnelWorkspaceSnapshot = {
  workspacePath: '/workspace',
  revision: 1,
  capabilities: { ...tunnelCapabilities },
  tunnel: null,
};

const active: TunnelWorkspaceSnapshot = {
  ...empty,
  revision: 2,
  tunnel: {
    id: 'local-tunnel-1',
    localPort: 8_080,
    publicUrl: 'https://local-tunnel.preview.invalid/local-tunnel-1',
    status: 'active',
    createdAt: '2026-07-18T00:00:00.000Z',
    updatedAt: '2026-07-18T00:00:00.000Z',
    stoppedAt: null,
    failureMessage: null,
  },
};

function service(overrides: Partial<TunnelService> = {}): TunnelService {
  return {
    getCapabilities: () => ({ ...tunnelCapabilities }),
    load: vi.fn().mockResolvedValue(empty),
    create: vi.fn().mockResolvedValue(active),
    stop: vi.fn().mockResolvedValue({
      ...active,
      revision: 3,
      tunnel: {
        ...active.tunnel!,
        status: 'stopped',
        updatedAt: '2026-07-18T00:01:00.000Z',
        stoppedAt: '2026-07-18T00:01:00.000Z',
      },
    }),
    ...overrides,
  };
}

describe('TunnelController', () => {
  it('owns active scope, normalizes it, validates results, and detaches output', async () => {
    const adapter = service();
    const controller = new TunnelController(adapter);
    await expect(controller.refresh()).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    controller.setActiveWorkspace(' /workspace ');
    const snapshot = await controller.refresh();
    expect(snapshot).toEqual(empty);
    expect(snapshot).not.toBe(empty);
    expect(adapter.load).toHaveBeenCalledWith({ workspacePath: '/workspace' });
  });

  it('rejects malformed, mismatched, or non-corresponding adapter output', async () => {
    const malformed = new TunnelController(service({ load: vi.fn().mockResolvedValue({ ...empty, revision: 0 }) }));
    malformed.setActiveWorkspace('/workspace');
    await expect(malformed.refresh()).rejects.toMatchObject({ code: 'IPC_ERROR' });

    const mismatched = new TunnelController(service({ load: vi.fn().mockResolvedValue({ ...empty, workspacePath: '/other' }) }));
    mismatched.setActiveWorkspace('/workspace');
    await expect(mismatched.refresh()).rejects.toMatchObject({ code: 'IPC_ERROR' });

    const wrongCreate = new TunnelController(service({ create: vi.fn().mockResolvedValue({ ...active, tunnel: { ...active.tunnel!, localPort: 9_999 } }) }));
    wrongCreate.setActiveWorkspace('/workspace');
    await expect(wrongCreate.create({
      action: 'create-tunnel', workspacePath: '/workspace', expectedRevision: 1, localPort: 8_080,
    })).rejects.toMatchObject({ code: 'IPC_ERROR' });

    const wrongStop = new TunnelController(service({
      stop: vi.fn().mockResolvedValue({
        ...active,
        revision: 3,
        tunnel: {
          ...active.tunnel!,
          id: 'different-tunnel',
          status: 'stopped',
          updatedAt: '2026-07-18T00:01:00.000Z',
          stoppedAt: '2026-07-18T00:01:00.000Z',
        },
      }),
    }));
    wrongStop.setActiveWorkspace('/workspace');
    await expect(wrongStop.stop({
      action: 'stop-tunnel', workspacePath: '/workspace', expectedRevision: 2, tunnelId: 'local-tunnel-1',
    })).rejects.toMatchObject({ code: 'IPC_ERROR' });
  });

  it('invalidates an older read when mutation starts', async () => {
    const read = deferred<TunnelWorkspaceSnapshot>();
    const controller = new TunnelController(service({ load: vi.fn().mockImplementation(() => read.promise) }));
    controller.setActiveWorkspace('/workspace');
    const staleRead = controller.refresh();
    const mutation = controller.create({
      action: 'create-tunnel', workspacePath: '/workspace', expectedRevision: 1, localPort: 8_080,
    });
    read.resolve(empty);
    await expect(staleRead).resolves.toBeNull();
    await expect(mutation).resolves.toMatchObject({ revision: 2 });
  });

  it('drops late success/failure and rejects wrong-scope mutation before service calls', async () => {
    const read = deferred<TunnelWorkspaceSnapshot>();
    const adapter = service({ load: vi.fn().mockImplementation(() => read.promise) });
    const controller = new TunnelController(adapter);
    controller.setActiveWorkspace('/workspace');
    const stale = controller.refresh();
    controller.setActiveWorkspace('/other');
    read.reject(new Error('late failure'));
    await expect(stale).resolves.toBeNull();
    await expect(controller.create({
      action: 'create-tunnel', workspacePath: '/workspace', expectedRevision: 1, localPort: 8_080,
    })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(adapter.create).not.toHaveBeenCalled();
  });

  it('drops obsolete mutation success and failure after scope replacement', async () => {
    const success = deferred<TunnelWorkspaceSnapshot>();
    const failure = deferred<TunnelWorkspaceSnapshot>();
    const adapter = service({
      create: vi.fn()
        .mockImplementationOnce(() => success.promise)
        .mockImplementationOnce(() => failure.promise),
    });
    const controller = new TunnelController(adapter);
    controller.setActiveWorkspace('/workspace');

    const lateSuccess = controller.create({
      action: 'create-tunnel', workspacePath: '/workspace', expectedRevision: 1, localPort: 8_080,
    });
    controller.setActiveWorkspace('/other');
    success.resolve(active);
    await expect(lateSuccess).resolves.toBeNull();

    controller.setActiveWorkspace('/workspace');
    const lateFailure = controller.create({
      action: 'create-tunnel', workspacePath: '/workspace', expectedRevision: 1, localPort: 8_080,
    });
    controller.setActiveWorkspace('/other');
    failure.reject(new Error('late mutation failure'));
    await expect(lateFailure).resolves.toBeNull();
  });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}
