import { invoke } from '@tauri-apps/api/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mcpHubTauriCapabilities } from '../domain/mcpHub';
import { TauriMcpHubService } from './TauriMcpHubService';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);

describe('TauriMcpHubService', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('reports only the capabilities this route can execute', () => {
    const service = new TauriMcpHubService();
    const capabilities = service.getCapabilities();

    expect(capabilities).toEqual(mcpHubTauriCapabilities);
    expect(capabilities).not.toBe(mcpHubTauriCapabilities);
    expect(capabilities).toMatchObject({
      adapter: 'tauri',
      catalog: 'config',
      installation: 'simulated',
      persistence: 'config',
      networkAccess: 'disabled',
      serverManagement: 'unavailable',
      toolDiscovery: 'unavailable',
      pagination: 'bounded-complete',
      scope: 'application',
    });
  });

  it('invokes the exact browse and install commands with camelCase arguments', async () => {
    const browsePayload = createBrowsePayload();
    const installPayload = createInstallPayload();
    const service = new TauriMcpHubService();
    invokeMock
      .mockResolvedValueOnce(browsePayload)
      .mockResolvedValueOnce(installPayload);

    const browse = await service.browse({ query: '  Repo ', categoryId: 'developer-tools' });
    const install = await service.install({
      action: 'install',
      entryId: 'repo-navigator',
      expectedRevision: 1,
    });

    expect(browse).toMatchObject({ revision: 1, normalizedQuery: '' });
    expect(install).toMatchObject({ revision: 2 });
    expect(invokeMock.mock.calls).toEqual([
      ['mcp_hub_browse', {
        input: { query: '  Repo ', categoryId: 'developer-tools' },
      }],
      ['mcp_hub_install', {
        input: { action: 'install', entryId: 'repo-navigator', expectedRevision: 1 },
      }],
    ]);
  });

  it('returns mapper output rather than the raw wire object', async () => {
    const browsePayload = createBrowsePayload();
    invokeMock.mockResolvedValueOnce(browsePayload);

    const mapped = await new TauriMcpHubService().browse({ query: '', categoryId: null });

    expect(mapped).not.toBe(browsePayload);
    expect(mapped.capabilities).not.toBe(browsePayload.capabilities);
    expect(mapped.entries[0]).not.toBe(browsePayload.entries[0]);
    expect(mapped.entries[0].tags).not.toBe(browsePayload.entries[0].tags);
  });

  it('closes the browse and install DTOs against hostile extra fields', async () => {
    invokeMock
      .mockResolvedValueOnce(createBrowsePayload())
      .mockResolvedValueOnce(createInstallPayload());

    await new TauriMcpHubService().browse({
      query: 'repo',
      categoryId: null,
      secret: 'must-not-cross-ipc',
    } as never);
    await new TauriMcpHubService().install({
      action: 'install',
      entryId: 'repo-navigator',
      expectedRevision: 1,
      secret: 'install-secret-must-not-cross-ipc',
    } as never);

    expect(invokeMock.mock.calls[0]).toEqual([
      'mcp_hub_browse',
      { input: { query: 'repo', categoryId: null } },
    ]);
    expect(invokeMock.mock.calls[1]).toEqual([
      'mcp_hub_install',
      { input: { action: 'install', entryId: 'repo-navigator', expectedRevision: 1 } },
    ]);
    expect(JSON.stringify(invokeMock.mock.calls)).not.toContain('must-not-cross-ipc');
  });

  it('preserves the validated code but replaces backend text for structured failures', async () => {
    const privateText = 'private-entry-summary';
    invokeMock.mockRejectedValueOnce({
      code: 'NOT_FOUND',
      message: `Missing MCP Hub entry ${privateText}`,
      context: { entryId: privateText },
    });

    const error = await new TauriMcpHubService().install({
      action: 'install',
      entryId: 'missing-entry',
      expectedRevision: 1,
    }).catch((cause: unknown) => cause);

    expect(error).toMatchObject({
      code: 'NOT_FOUND',
      message: 'Requested MCP Hub resource was not found',
    });
    expect(error).toHaveProperty('context', undefined);
    expect(String(error)).not.toContain(privateText);
  });

  it('normalizes stale-revision conflicts to the validated code with fixed text', async () => {
    invokeMock.mockRejectedValueOnce({
      code: 'VALIDATION_ERROR',
      message: 'Expected revision 3 for private-entry-summary',
    });

    const error = await new TauriMcpHubService().install({
      action: 'install',
      entryId: 'repo-navigator',
      expectedRevision: 1,
    }).catch((cause: unknown) => cause);

    expect(error).toMatchObject({
      code: 'VALIDATION_ERROR',
      message: 'MCP Hub input is invalid',
    });
    expect(String(error)).not.toContain('private');
  });

  it('normalizes legacy string, native, mapper, and hostile failures to IPC_ERROR', async () => {
    const privateText = 'private-catalog-failure';
    const service = new TauriMcpHubService();

    invokeMock.mockRejectedValueOnce(`legacy MCP Hub failure ${privateText}`);
    const legacyError = await service.browse({ query: '', categoryId: null }).catch((cause: unknown) => cause);
    expect(legacyError).toMatchObject({ code: 'IPC_ERROR', message: 'MCP Hub command failed' });
    expect(String(legacyError)).not.toContain(privateText);

    invokeMock.mockRejectedValueOnce(new Error(`native MCP Hub failure ${privateText}`));
    const nativeError = await service.browse({ query: '', categoryId: null }).catch((cause: unknown) => cause);
    expect(nativeError).toMatchObject({ code: 'IPC_ERROR', message: 'MCP Hub command failed' });
    expect(String(nativeError)).not.toContain(privateText);

    invokeMock.mockResolvedValueOnce({ ...createBrowsePayload(), revision: privateText });
    const mapperError = await service.browse({ query: '', categoryId: null }).catch((cause: unknown) => cause);
    expect(mapperError).toMatchObject({ code: 'IPC_ERROR', message: 'MCP Hub command failed' });
    expect(mapperError).toHaveProperty('context', undefined);
    expect(String(mapperError)).not.toContain(privateText);

    const hostile = new Proxy({}, {
      getPrototypeOf() {
        throw new Error(privateText);
      },
    });
    invokeMock.mockRejectedValueOnce(hostile);
    const hostileError = await service.browse({ query: '', categoryId: null }).catch((cause: unknown) => cause);
    expect(hostileError).toMatchObject({ code: 'IPC_ERROR', message: 'MCP Hub command failed' });
    expect(String(hostileError)).not.toContain(privateText);
  });
});

interface BrowseEntryPayload {
  id: string;
  sortOrder: number;
  name: string;
  publisher: string;
  summary: string;
  tags: string[];
  categoryIds: string[];
  installationStatus: string;
  installedAt: string | null;
}

interface BrowsePayload {
  revision: number;
  capabilities: Record<string, unknown>;
  categories: Record<string, unknown>[];
  entries: BrowseEntryPayload[];
  normalizedQuery: string;
  categoryId: string | null;
  total: number;
  hasMore: boolean;
  nextCursor: string | null;
}

function createBrowsePayload(): BrowsePayload {
  return {
    revision: 1,
    capabilities: { ...mcpHubTauriCapabilities },
    categories: [
      {
        id: 'developer-tools',
        sortOrder: 10,
        label: '开发工具',
        description: '面向代码理解、仓库导航与日常研发协作的连接器。',
      },
    ],
    entries: [
      {
        id: 'repo-navigator',
        sortOrder: 10,
        name: 'Repo Navigator',
        publisher: 'Nona Labs',
        summary: '按符号、路径和变更上下文浏览代码仓库。',
        tags: ['repository', 'symbols', 'navigation'],
        categoryIds: ['developer-tools'],
        installationStatus: 'available',
        installedAt: null,
      },
    ],
    normalizedQuery: '',
    categoryId: null,
    total: 1,
    hasMore: false,
    nextCursor: null,
  };
}

function createInstallPayload(): Record<string, unknown> {
  const browse = createBrowsePayload();
  return {
    revision: 2,
    entry: {
      ...browse.entries[0],
      installationStatus: 'installed',
      installedAt: '2026-08-16T09:30:00.000Z',
    },
  };
}
