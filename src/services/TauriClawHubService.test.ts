import { invoke } from '@tauri-apps/api/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clawHubTauriCapabilities } from '../domain/clawHub';
import { TauriClawHubService } from './TauriClawHubService';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);

describe('TauriClawHubService', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('reports only the capabilities this route can execute', () => {
    const service = new TauriClawHubService();
    const capabilities = service.getCapabilities();

    expect(capabilities).toEqual(clawHubTauriCapabilities);
    expect(capabilities).not.toBe(clawHubTauriCapabilities);
    expect(capabilities).toMatchObject({
      adapter: 'tauri',
      catalog: 'config',
      detail: 'fixture',
      installation: 'simulated',
      update: 'simulated',
      conflictResolution: 'simulated',
      librarySync: 'canonical-skill-library',
      persistence: 'config',
      networkAccess: 'disabled',
      filesystemAccess: 'disabled',
      packageExecution: 'disabled',
      pagination: 'bounded-truncated',
      scope: 'application',
    });
  });

  it('invokes the exact browse/detail/mutate commands with camelCase arguments', async () => {
    const service = new TauriClawHubService();
    invokeMock
      .mockResolvedValueOnce(createBrowsePayload())
      .mockResolvedValueOnce(createDetailPayload())
      .mockResolvedValueOnce(createMutationPayload());

    const browse = await service.browse({ query: 'review', sort: 'relevance' });
    const detail = await service.loadDetail({ entryId: 'clawhub.change-review', expectedCatalogRevision: 1 });
    const mutation = await service.mutate({
      action: 'install',
      entryId: 'clawhub.context-lens',
      targetVersion: '1.4.0',
      conflictPolicy: 'backup',
      expectedCatalogRevision: 1,
      expectedLibraryCatalogRevision: 1,
      expectedInstalledSkillId: null,
      expectedInstalledSkillRevision: null,
    });

    expect(browse).toMatchObject({ catalogRevision: 1, total: 1 });
    expect(detail).toMatchObject({ catalogRevision: 1 });
    expect(mutation).toMatchObject({ action: 'install', outcome: 'installed' });
    expect(invokeMock.mock.calls).toEqual([
      ['claw_hub_browse', { input: { query: 'review', sort: 'relevance' } }],
      ['claw_hub_load_detail', { input: { entryId: 'clawhub.change-review', expectedCatalogRevision: 1 } }],
      ['claw_hub_mutate', {
        input: {
          action: 'install',
          entryId: 'clawhub.context-lens',
          targetVersion: '1.4.0',
          conflictPolicy: 'backup',
          expectedCatalogRevision: 1,
          expectedLibraryCatalogRevision: 1,
          expectedInstalledSkillId: null,
          expectedInstalledSkillRevision: null,
        },
      }],
    ]);
  });

  it('returns mapper output rather than the raw wire object', async () => {
    const payload = createBrowsePayload();
    invokeMock.mockResolvedValueOnce(payload);

    const mapped = await new TauriClawHubService().browse({ query: '', sort: 'relevance' });

    expect(mapped).not.toBe(payload);
    expect(mapped.capabilities).not.toBe(payload.capabilities);
    expect(mapped.entries[0]).not.toBe((payload.entries as WireEntryProjection[])[0]);
  });

  it('closes the request DTOs against hostile extra fields including secrets', async () => {
    invokeMock
      .mockResolvedValueOnce(createBrowsePayload())
      .mockResolvedValueOnce(createDetailPayload())
      .mockResolvedValueOnce(createMutationPayload());

    const service = new TauriClawHubService();
    await service.browse({
      query: 'review',
      sort: 'relevance',
      secret: 'browse-secret-must-not-cross-ipc',
    } as never);
    await service.loadDetail({
      entryId: 'clawhub.change-review',
      expectedCatalogRevision: 1,
      secret: 'detail-secret-must-not-cross-ipc',
    } as never);
    await service.mutate({
      action: 'install',
      entryId: 'clawhub.context-lens',
      targetVersion: '1.4.0',
      conflictPolicy: 'backup',
      expectedCatalogRevision: 1,
      expectedLibraryCatalogRevision: 1,
      expectedInstalledSkillId: null,
      expectedInstalledSkillRevision: null,
      secret: 'mutate-secret-must-not-cross-ipc',
    } as never);

    expect(invokeMock.mock.calls[0]).toEqual([
      'claw_hub_browse',
      { input: { query: 'review', sort: 'relevance' } },
    ]);
    expect(invokeMock.mock.calls[1]).toEqual([
      'claw_hub_load_detail',
      { input: { entryId: 'clawhub.change-review', expectedCatalogRevision: 1 } },
    ]);
    expect(invokeMock.mock.calls[2]).toEqual([
      'claw_hub_mutate',
      {
        input: {
          action: 'install',
          entryId: 'clawhub.context-lens',
          targetVersion: '1.4.0',
          conflictPolicy: 'backup',
          expectedCatalogRevision: 1,
          expectedLibraryCatalogRevision: 1,
          expectedInstalledSkillId: null,
          expectedInstalledSkillRevision: null,
        },
      },
    ]);
    expect(JSON.stringify(invokeMock.mock.calls)).not.toContain('must-not-cross-ipc');
  });

  it('preserves the validated code but replaces backend text for structured failures', async () => {
    const privateText = 'private-skill-identity';
    invokeMock.mockRejectedValueOnce({
      code: 'VALIDATION_ERROR',
      message: `Installed Skill target changed before the ClawHub operation: ${privateText}`,
      context: { field: 'expectedInstalledSkillId' },
    });

    const error = await new TauriClawHubService().mutate({
      action: 'install',
      entryId: 'clawhub.context-lens',
      targetVersion: '1.4.0',
      conflictPolicy: 'backup',
      expectedCatalogRevision: 1,
      expectedLibraryCatalogRevision: 1,
      expectedInstalledSkillId: null,
      expectedInstalledSkillRevision: null,
    }).catch((cause: unknown) => cause);

    expect(error).toMatchObject({
      code: 'VALIDATION_ERROR',
      message: 'ClawHub input is invalid',
    });
    expect(error).toHaveProperty('context', undefined);
    expect(String(error)).not.toContain(privateText);
  });

  it('normalizes legacy string, native, mapper, and hostile failures to IPC_ERROR', async () => {
    const privateText = 'private-clawhub-failure';
    const service = new TauriClawHubService();

    invokeMock.mockRejectedValueOnce(`legacy ClawHub failure ${privateText}`);
    const legacyError = await service.browse({ query: '', sort: 'relevance' })
      .catch((cause: unknown) => cause);
    expect(legacyError).toMatchObject({ code: 'IPC_ERROR', message: 'ClawHub command failed' });
    expect(String(legacyError)).not.toContain(privateText);

    invokeMock.mockRejectedValueOnce(new Error(`native ClawHub failure ${privateText}`));
    const nativeError = await service.browse({ query: '', sort: 'relevance' })
      .catch((cause: unknown) => cause);
    expect(nativeError).toMatchObject({ code: 'IPC_ERROR', message: 'ClawHub command failed' });
    expect(String(nativeError)).not.toContain(privateText);

    invokeMock.mockResolvedValueOnce({ ...createBrowsePayload(), catalogRevision: privateText });
    const mapperError = await service.browse({ query: '', sort: 'relevance' })
      .catch((cause: unknown) => cause);
    expect(mapperError).toMatchObject({ code: 'IPC_ERROR', message: 'ClawHub command failed' });
    expect(mapperError).toHaveProperty('context', undefined);
    expect(String(mapperError)).not.toContain(privateText);

    const hostile = new Proxy({}, {
      getPrototypeOf() {
        throw new Error(privateText);
      },
    });
    invokeMock.mockRejectedValueOnce(hostile);
    const hostileError = await service.browse({ query: '', sort: 'relevance' })
      .catch((cause: unknown) => cause);
    expect(hostileError).toMatchObject({ code: 'IPC_ERROR', message: 'ClawHub command failed' });
    expect(String(hostileError)).not.toContain(privateText);
  });
});

interface WireEntryProjection {
  id: string;
  sortOrder: number;
  slug: string;
  name: string;
  publisher: string;
  summary: string;
  tags: string[];
  versions: string[];
  latestVersion: string;
  updatedAt: string;
  downloads: number;
  installStatus: string;
  installedSkillId: string | null;
  installedSkillRevision: number | null;
  installedVersion: string | null;
  conflictReason: string | null;
}

function createEntryProjection(): WireEntryProjection {
  return {
    id: 'clawhub.change-review',
    sortOrder: 10,
    slug: 'change-review',
    name: 'Change Review',
    publisher: 'Northstar Labs',
    summary: 'Reviews bounded changes against local contracts and records evidence.',
    tags: ['review', 'contracts'],
    versions: ['2.3.0', '2.1.0'],
    latestVersion: '2.3.0',
    updatedAt: '2026-07-20T09:30:00.000Z',
    downloads: 18_420,
    installStatus: 'not-installed',
    installedSkillId: null,
    installedSkillRevision: null,
    installedVersion: null,
    conflictReason: null,
  };
}

function createBrowsePayload(): Record<string, unknown> {
  return {
    catalogRevision: 1,
    libraryCatalogRevision: 1,
    capabilities: { ...clawHubTauriCapabilities },
    normalizedQuery: 'review',
    sort: 'relevance',
    entries: [createEntryProjection()],
    total: 1,
    hasMore: false,
    nextCursor: null,
  };
}

function createDetailPayload(): Record<string, unknown> {
  return {
    catalogRevision: 1,
    libraryCatalogRevision: 1,
    entry: createEntryProjection(),
    description: 'A bounded description.',
    markdown: '# Detail',
  };
}

function createMutationPayload(): Record<string, unknown> {
  const skill = {
    id: 'clawhub-skill-1',
    revision: 1,
    sortOrder: 1,
    name: 'Context Lens',
    description: 'Summarizes bounded repository context.',
    version: '1.4.0',
    source: 'clawhub',
    enablementPolicy: 'user-controlled',
    enabled: false,
    health: 'ready',
    healthDetail: null,
    tags: ['context'],
    installedAt: '2026-07-20T09:30:00.000Z',
    updatedAt: '2026-07-20T09:30:00.000Z',
    checkedAt: '2026-07-20T09:30:00.000Z',
  };
  return {
    action: 'install',
    outcome: 'installed',
    conflictPolicy: 'backup',
    conflictResolution: 'none',
    targetVersion: '1.4.0',
    catalogRevision: 1,
    libraryCatalogRevision: 2,
    entry: {
      ...createEntryProjection(),
      id: 'clawhub.context-lens',
      name: 'Context Lens',
      installStatus: 'installed',
      installedSkillId: skill.id,
      installedSkillRevision: skill.revision,
      installedVersion: skill.version,
    },
    skill,
    preview: {
      skillId: skill.id,
      skillRevision: skill.revision,
      name: skill.name,
      description: skill.description,
      version: skill.version,
      markdown: '# Context Lens',
    },
  };
}
