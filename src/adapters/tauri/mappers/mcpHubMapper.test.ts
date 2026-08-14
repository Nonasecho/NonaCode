import { describe, expect, it } from 'vitest';
import { mcpHubTauriCapabilities } from '../../../domain/mcpHub';
import { createMcpHubFixture } from '../../../mocks/fixtures/mcpHubFixtures';
import { expectIpcMapperError } from '../../../test/tauriMapperTestUtils';
import {
  mapMcpHubBrowseResultIpc,
  mapMcpHubCapabilitiesIpc,
  mapMcpHubInstallResultIpc,
} from './mcpHubMapper';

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
  categories: unknown[];
  entries: BrowseEntryPayload[];
  normalizedQuery: string;
  categoryId: string | null;
  total: number;
  hasMore: boolean;
  nextCursor: string | null;
}

function createBrowsePayload(overrides: Partial<BrowsePayload> = {}): BrowsePayload {
  const fixture = createMcpHubFixture();
  return {
    revision: fixture.revision,
    capabilities: { ...mcpHubTauriCapabilities },
    categories: fixture.categories,
    entries: fixture.entries,
    normalizedQuery: '',
    categoryId: null,
    total: fixture.entries.length,
    hasMore: false,
    nextCursor: null,
    ...overrides,
  };
}

function createInstallPayload(): Record<string, unknown> {
  return {
    revision: 2,
    entry: createInstalledEntry(),
  };
}

function createInstalledEntry(): BrowseEntryPayload {
  const fixture = createMcpHubFixture();
  return {
    ...fixture.entries[0],
    installationStatus: 'installed',
    installedAt: '2026-08-16T09:30:00.000Z',
  };
}

describe('mcpHubMapper', () => {
  it('maps a valid browse result into a detached domain value', () => {
    const payload = createBrowsePayload();
    const result = mapMcpHubBrowseResultIpc(payload);

    expect(result).toEqual(payload);
    expect(result).not.toBe(payload);
    expect(result.capabilities).not.toBe(payload.capabilities);
    expect(result.categories).not.toBe(payload.categories);
    expect(result.entries).not.toBe(payload.entries);
    expect(result.entries[0]).not.toBe(payload.entries[0]);
    expect(result.entries[0].tags).not.toBe(payload.entries[0].tags);
    expect(result.entries[0].categoryIds).not.toBe(payload.entries[0].categoryIds);
    expect(result.capabilities).toMatchObject({
      adapter: 'tauri',
      catalog: 'config',
      persistence: 'config',
      networkAccess: 'disabled',
    });
  });

  it('maps capabilities and install results into detached domain values', () => {
    const capabilities = mapMcpHubCapabilitiesIpc({ ...mcpHubTauriCapabilities });
    expect(capabilities).toEqual(mcpHubTauriCapabilities);
    expect(capabilities).not.toBe(mcpHubTauriCapabilities);

    const payload = createInstallPayload();
    const result = mapMcpHubInstallResultIpc(payload);
    expect(result).toEqual(payload);
    expect(result).not.toBe(payload);
    expect(result.entry).not.toBe(payload.entry);
  });

  it('rejects malformed browse result fields', () => {
    expectIpcMapperError(
      () => mapMcpHubBrowseResultIpc({ ...createBrowsePayload(), revision: '1' }),
      { context: { context: 'MCP Hub browse result', field: 'revision' } },
    );
    expectIpcMapperError(
      () => mapMcpHubBrowseResultIpc({ ...createBrowsePayload(), categories: {} }),
      { context: { context: 'MCP Hub browse result', field: 'categories' } },
    );
    expectIpcMapperError(
      () => mapMcpHubBrowseResultIpc({ ...createBrowsePayload(), entries: {} }),
      { context: { context: 'MCP Hub browse result', field: 'entries' } },
    );
  });

  it('rejects unsupported capability enums', () => {
    const payload = createBrowsePayload();
    expectIpcMapperError(
      () => mapMcpHubBrowseResultIpc({
        ...payload,
        capabilities: { ...payload.capabilities, adapter: 'mock' },
      }),
      { context: { context: 'MCP Hub capabilities', field: 'adapter' } },
    );
    expectIpcMapperError(
      () => mapMcpHubBrowseResultIpc({
        ...payload,
        capabilities: { ...payload.capabilities, networkAccess: 'enabled' },
      }),
      { context: { context: 'MCP Hub capabilities', field: 'networkAccess' } },
    );
  });

  it('rejects malformed nested categories and entries', () => {
    const payload = createBrowsePayload();
    expectIpcMapperError(
      () => mapMcpHubBrowseResultIpc({ ...payload, categories: [null] }),
      { context: { context: 'MCP Hub category 0', field: 'payload' } },
    );
    expectIpcMapperError(
      () => mapMcpHubBrowseResultIpc({
        ...payload,
        entries: [{ ...payload.entries[0], tags: 'repository' }],
      }),
      { context: { context: 'MCP Hub entry 0', field: 'tags' } },
    );
    expectIpcMapperError(
      () => mapMcpHubBrowseResultIpc({
        ...payload,
        entries: [{ ...payload.entries[0], tags: ['repository', 7] }],
      }),
      { context: { context: 'MCP Hub entry 0 tag 1' } },
    );
    expectIpcMapperError(
      () => mapMcpHubBrowseResultIpc({
        ...payload,
        entries: [{ ...payload.entries[0], installationStatus: 'executing' }],
      }),
      { context: { context: 'MCP Hub entry 0', field: 'installationStatus' } },
    );
  });

  it('rejects aggregate invariants and bounded-result metadata', () => {
    expectIpcMapperError(
      () => mapMcpHubBrowseResultIpc(createBrowsePayload({ hasMore: true })),
      { context: { context: 'MCP Hub browse result' } },
    );
    expectIpcMapperError(
      () => mapMcpHubBrowseResultIpc(createBrowsePayload({ nextCursor: 'cursor' })),
      { context: { context: 'MCP Hub browse result' } },
    );
    expectIpcMapperError(
      () => mapMcpHubBrowseResultIpc(createBrowsePayload({ total: 999 })),
      { context: { context: 'MCP Hub browse result' } },
    );
    const duplicate = createBrowsePayload();
    duplicate.entries = [duplicate.entries[0], duplicate.entries[0]];
    expectIpcMapperError(
      () => mapMcpHubBrowseResultIpc(duplicate),
      { context: { context: 'MCP Hub browse result' } },
    );
  });

  it('rejects malformed install results', () => {
    expectIpcMapperError(
      () => mapMcpHubInstallResultIpc({ ...createInstallPayload(), revision: '2' }),
      { context: { context: 'MCP Hub install result', field: 'revision' } },
    );
    expectIpcMapperError(
      () => mapMcpHubInstallResultIpc({
        ...createInstallPayload(),
        entry: { ...createInstalledEntry(), installedAt: null },
      }),
      { context: { context: 'MCP Hub install result' } },
    );
  });

  it('rejects accessor-backed nested records without invoking the getter', () => {
    let accessed = false;
    const payload: Record<string, unknown> = { ...createBrowsePayload() };
    Object.defineProperty(payload, 'capabilities', {
      enumerable: true,
      get() {
        accessed = true;
        return {};
      },
    });

    expectIpcMapperError(
      () => mapMcpHubBrowseResultIpc(payload),
      { context: { context: 'MCP Hub browse result', field: 'capabilities' } },
    );
    expect(accessed).toBe(false);
  });
});
