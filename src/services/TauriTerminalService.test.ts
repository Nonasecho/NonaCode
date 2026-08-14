import { invoke } from '@tauri-apps/api/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { terminalTauriCapabilities } from '../domain/terminalJobs';
import { TauriTerminalService } from './TauriTerminalService';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);

function snapshotPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    workspacePath: '/mock/workspace',
    revision: 2,
    capabilities: {
      adapter: 'tauri',
      execution: 'simulated',
      persistence: 'config',
      hostExecution: 'disabled',
      scope: 'workspace',
    },
    sessions: [
      {
        id: 'terminal-session-1',
        label: 'Terminal 1',
        status: 'running',
        columns: 100,
        rows: 28,
        createdAt: '2026-08-16T09:30:00.000Z',
        updatedAt: '2026-08-16T09:30:00.000Z',
        exitedAt: null,
        exitCode: null,
        lines: [
          {
            sequence: 1,
            kind: 'system',
            text: 'Terminal session created; no host process was started.',
            timestamp: '2026-08-16T09:30:00.000Z',
          },
        ],
      },
    ],
    ...overrides,
  };
}

describe('TauriTerminalService', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('reports only the capabilities this route can execute', () => {
    const capabilities = new TauriTerminalService().getCapabilities();

    expect(capabilities).toEqual(terminalTauriCapabilities);
    expect(capabilities).not.toBe(terminalTauriCapabilities);
    expect(capabilities).toMatchObject({
      adapter: 'tauri',
      execution: 'simulated',
      persistence: 'config',
      hostExecution: 'disabled',
      scope: 'workspace',
    });
  });

  it('invokes the exact Terminal commands with camelCase arguments', async () => {
    const service = new TauriTerminalService();
    invokeMock
      .mockResolvedValueOnce(snapshotPayload())
      .mockResolvedValueOnce(snapshotPayload())
      .mockResolvedValueOnce(snapshotPayload())
      .mockResolvedValueOnce(snapshotPayload())
      .mockResolvedValueOnce(snapshotPayload())
      .mockResolvedValueOnce(snapshotPayload());

    await service.loadSessions({ workspacePath: '/mock/workspace' });
    await service.createSession({ action: 'create-session', workspacePath: '/mock/workspace', expectedRevision: 1 });
    await service.submitInput({
      action: 'submit-input',
      workspacePath: '/mock/workspace',
      expectedRevision: 2,
      sessionId: 'terminal-session-1',
      input: 'status',
    });
    await service.resizeSession({
      action: 'resize-session',
      workspacePath: '/mock/workspace',
      expectedRevision: 2,
      sessionId: 'terminal-session-1',
      columns: 120,
      rows: 40,
    });
    await service.stopSession({
      action: 'stop-session',
      workspacePath: '/mock/workspace',
      expectedRevision: 2,
      sessionId: 'terminal-session-1',
    });
    await service.closeSession({
      action: 'close-session',
      workspacePath: '/mock/workspace',
      expectedRevision: 2,
      sessionId: 'terminal-session-1',
    });

    expect(invokeMock.mock.calls).toEqual([
      ['terminal_load_sessions', { input: { workspacePath: '/mock/workspace' } }],
      ['terminal_create_session', { input: { action: 'create-session', workspacePath: '/mock/workspace', expectedRevision: 1 } }],
      ['terminal_submit_input', { input: { action: 'submit-input', workspacePath: '/mock/workspace', expectedRevision: 2, sessionId: 'terminal-session-1', input: 'status' } }],
      ['terminal_resize_session', { input: { action: 'resize-session', workspacePath: '/mock/workspace', expectedRevision: 2, sessionId: 'terminal-session-1', columns: 120, rows: 40 } }],
      ['terminal_stop_session', { input: { action: 'stop-session', workspacePath: '/mock/workspace', expectedRevision: 2, sessionId: 'terminal-session-1' } }],
      ['terminal_close_session', { input: { action: 'close-session', workspacePath: '/mock/workspace', expectedRevision: 2, sessionId: 'terminal-session-1' } }],
    ]);
  });

  it('returns mapper output rather than the raw wire object', async () => {
    const payload = snapshotPayload();
    invokeMock.mockResolvedValueOnce(payload);

    const mapped = await new TauriTerminalService().loadSessions({ workspacePath: '/mock/workspace' });

    expect(mapped).not.toBe(payload);
    expect(mapped.capabilities).not.toBe((payload as Record<string, unknown>).capabilities);
    expect(mapped.sessions[0]).not.toBe(((payload as Record<string, unknown>).sessions as unknown[])[0]);
  });

  it('closes the request DTOs against hostile extra fields including secrets', async () => {
    invokeMock.mockResolvedValueOnce(snapshotPayload()).mockResolvedValueOnce(snapshotPayload());

    const service = new TauriTerminalService();
    await service.createSession({
      action: 'create-session',
      workspacePath: '/mock/workspace',
      expectedRevision: 1,
      secret: 'terminal-secret-must-not-cross-ipc',
    } as never);
    await service.submitInput({
      action: 'submit-input',
      workspacePath: '/mock/workspace',
      expectedRevision: 2,
      sessionId: 'terminal-session-1',
      input: 'status',
      secret: 'input-secret-must-not-cross-ipc',
    } as never);

    expect(invokeMock.mock.calls[0]).toEqual([
      'terminal_create_session',
      { input: { action: 'create-session', workspacePath: '/mock/workspace', expectedRevision: 1 } },
    ]);
    expect(invokeMock.mock.calls[1]).toEqual([
      'terminal_submit_input',
      {
        input: {
          action: 'submit-input',
          workspacePath: '/mock/workspace',
          expectedRevision: 2,
          sessionId: 'terminal-session-1',
          input: 'status',
        },
      },
    ]);
    expect(JSON.stringify(invokeMock.mock.calls)).not.toContain('must-not-cross-ipc');
  });

  it('preserves the validated code but replaces backend text for structured failures', async () => {
    const privateText = 'private-terminal-input';
    invokeMock.mockRejectedValueOnce({
      code: 'VALIDATION_ERROR',
      message: `Terminal rejected authored input ${privateText}`,
      context: { field: 'input' },
    });

    const error = await new TauriTerminalService().submitInput({
      action: 'submit-input',
      workspacePath: '/mock/workspace',
      expectedRevision: 2,
      sessionId: 'terminal-session-1',
      input: 'status',
    }).catch((cause: unknown) => cause);

    expect(error).toMatchObject({
      code: 'VALIDATION_ERROR',
      message: 'Terminal input is invalid',
    });
    expect(error).toHaveProperty('context', undefined);
    expect(String(error)).not.toContain(privateText);
  });

  it('normalizes legacy string, native, mapper, and hostile failures to IPC_ERROR', async () => {
    const privateText = 'private-terminal-failure';
    const service = new TauriTerminalService();

    invokeMock.mockRejectedValueOnce(`legacy Terminal failure ${privateText}`);
    const legacyError = await service.loadSessions({ workspacePath: '/mock/workspace' }).catch((cause: unknown) => cause);
    expect(legacyError).toMatchObject({ code: 'IPC_ERROR', message: 'Terminal command failed' });
    expect(String(legacyError)).not.toContain(privateText);

    invokeMock.mockRejectedValueOnce(new Error(`native Terminal failure ${privateText}`));
    const nativeError = await service.loadSessions({ workspacePath: '/mock/workspace' }).catch((cause: unknown) => cause);
    expect(nativeError).toMatchObject({ code: 'IPC_ERROR', message: 'Terminal command failed' });
    expect(String(nativeError)).not.toContain(privateText);

    invokeMock.mockResolvedValueOnce({ ...snapshotPayload(), revision: privateText });
    const mapperError = await service.loadSessions({ workspacePath: '/mock/workspace' }).catch((cause: unknown) => cause);
    expect(mapperError).toMatchObject({ code: 'IPC_ERROR', message: 'Terminal command failed' });
    expect(String(mapperError)).not.toContain(privateText);

    const hostile = new Proxy({}, {
      getPrototypeOf() {
        throw new Error(privateText);
      },
    });
    invokeMock.mockRejectedValueOnce(hostile);
    const hostileError = await service.loadSessions({ workspacePath: '/mock/workspace' }).catch((cause: unknown) => cause);
    expect(hostileError).toMatchObject({ code: 'IPC_ERROR', message: 'Terminal command failed' });
    expect(String(hostileError)).not.toContain(privateText);
  });
});
