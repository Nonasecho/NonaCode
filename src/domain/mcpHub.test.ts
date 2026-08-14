import { describe, expect, it } from 'vitest';
import { createMcpHubFixture } from '../mocks/fixtures/mcpHubFixtures';
import {
  cloneMcpHubBrowseResult,
  cloneMcpHubCatalogState,
  createMcpHubBrowseInput,
  createMcpHubInstallInput,
  mcpHubAdapterLabel,
  mcpHubBrowseResultValidationError,
  mcpHubCapabilities,
  mcpHubCatalogLabel,
  mcpHubCatalogStateValidationError,
  mcpHubEntryMatchesQuery,
  mcpHubInstallationStatusLabel,
  mcpHubPersistenceLabel,
  mcpHubScopeDescription,
  mcpHubTauriCapabilities,
  mergeMcpHubInstallResult,
  normalizeMcpHubQuery,
  projectMcpHubEntryInstallation,
  type McpHubBrowseResult,
} from './mcpHub';

function result(): McpHubBrowseResult {
  const fixture = createMcpHubFixture();
  return {
    revision: fixture.revision,
    capabilities: { ...mcpHubCapabilities },
    categories: fixture.categories,
    entries: fixture.entries,
    normalizedQuery: '',
    categoryId: null,
    total: fixture.entries.length,
    hasMore: false,
    nextCursor: null,
  };
}

describe('MCP Hub domain', () => {
  it('constructs normalized browse and install inputs', () => {
    expect(createMcpHubBrowseInput('  Repo  ', 'developer-tools')).toEqual({
      query: 'Repo',
      categoryId: 'developer-tools',
    });
    expect(createMcpHubInstallInput('repo-navigator', 1)).toEqual({
      action: 'install',
      entryId: 'repo-navigator',
      expectedRevision: 1,
    });
    expect(normalizeMcpHubQuery('  RePo  ')).toBe('repo');
    expect(() => createMcpHubBrowseInput('x'.repeat(201), null)).toThrow('too long');
    expect(() => createMcpHubBrowseInput('', 'bad category')).toThrow('category ID');
    expect(() => createMcpHubInstallInput('repo-navigator', 0)).toThrow('revision');
  });

  it('validates ordered fixture collections and complete result metadata', () => {
    const fixture = createMcpHubFixture();
    expect(mcpHubCatalogStateValidationError(fixture)).toBeNull();
    expect(mcpHubBrowseResultValidationError(result())).toBeNull();
    expect(mcpHubBrowseResultValidationError({
      ...result(),
      capabilities: { ...mcpHubTauriCapabilities },
    })).toBeNull();
    expect(mcpHubCatalogStateValidationError({
      ...fixture,
      categories: [...fixture.categories, { ...fixture.categories[0] }],
    })).toContain('Duplicate');
    expect(mcpHubCatalogStateValidationError({
      ...fixture,
      entries: fixture.entries.map((entry, index) => index === 0
        ? { ...entry, categoryIds: ['missing-category'] }
        : entry),
    })).toContain('unknown category');
    expect(mcpHubCatalogStateValidationError({
      ...fixture,
      entries: fixture.entries.map((entry, index) => index === 1
        ? { ...entry, sortOrder: fixture.entries[0].sortOrder }
        : entry),
    })).toContain('order');
    expect(mcpHubBrowseResultValidationError({ ...result(), hasMore: true })).toContain('bounded-result');
    expect(mcpHubBrowseResultValidationError({ ...result(), nextCursor: 'cursor' })).toContain('bounded-result');
    expect(mcpHubBrowseResultValidationError({ ...result(), total: 999 })).toContain('total');
    expect(mcpHubBrowseResultValidationError({
      ...result(),
      capabilities: { ...mcpHubCapabilities, adapter: 'cloud' },
    })).toContain('capabilities');
    expect(mcpHubBrowseResultValidationError({
      ...result(),
      capabilities: { ...mcpHubTauriCapabilities, networkAccess: 'enabled' },
    })).toContain('capabilities');
  });

  it('enforces installation timestamp invariants', () => {
    const fixture = createMcpHubFixture();
    expect(mcpHubCatalogStateValidationError({
      ...fixture,
      entries: fixture.entries.map((entry, index) => index === 0
        ? { ...entry, installationStatus: 'installed', installedAt: null }
        : entry),
    })).toContain('requires installedAt');
    expect(mcpHubCatalogStateValidationError({
      ...fixture,
      entries: fixture.entries.map((entry, index) => index === 0
        ? { ...entry, installationStatus: 'available', installedAt: '2026-07-18T00:00:00.000Z' }
        : entry),
    })).toContain('cannot have installedAt');
  });

  it('matches only approved searchable fields case-insensitively', () => {
    const entry = createMcpHubFixture().entries[0];
    expect(mcpHubEntryMatchesQuery(entry, 'repo')).toBe(true);
    expect(mcpHubEntryMatchesQuery(entry, 'nona labs')).toBe(true);
    expect(mcpHubEntryMatchesQuery(entry, '项目地图')).toBe(true);
    expect(mcpHubEntryMatchesQuery(entry, 'symbols')).toBe(true);
    expect(mcpHubEntryMatchesQuery(entry, 'developer-tools')).toBe(false);
  });

  it('returns detached values and projects transient and installed states', () => {
    const original = result();
    const clone = cloneMcpHubBrowseResult(original);
    expect(clone).toEqual(original);
    expect(clone).not.toBe(original);
    expect(clone.entries[0]).not.toBe(original.entries[0]);
    clone.entries[0].tags[0] = 'changed';
    expect(original.entries[0].tags[0]).toBe('repository');

    const installing = projectMcpHubEntryInstallation(
      original,
      'repo-navigator',
      'installing',
      null,
    );
    expect(installing.entries[0].installationStatus).toBe('installing');
    expect(original.entries[0].installationStatus).toBe('available');

    const installed = mergeMcpHubInstallResult(installing, {
      revision: 2,
      entry: {
        ...installing.entries[0],
        installationStatus: 'installed',
        installedAt: '2026-07-18T00:02:00.000Z',
      },
    });
    expect(installed.revision).toBe(2);
    expect(installed.entries.find((entry) => entry.id === 'repo-navigator')).toMatchObject({
      installationStatus: 'installed',
      installedAt: '2026-07-18T00:02:00.000Z',
    });
    expect(cloneMcpHubCatalogState(createMcpHubFixture())).not.toBe(createMcpHubFixture());
    expect(mcpHubInstallationStatusLabel('available')).toBe('可安装');
    expect(mcpHubInstallationStatusLabel('installing')).toBe('正在安装');
    expect(mcpHubInstallationStatusLabel('installed')).toBe('已安装');
  });

  it('reports implementation-aware capability labels and descriptions', () => {
    expect(mcpHubAdapterLabel(mcpHubCapabilities)).toBe('Mock 场景');
    expect(mcpHubAdapterLabel(mcpHubTauriCapabilities)).toBe('Tauri 后端');
    expect(mcpHubCatalogLabel(mcpHubCapabilities)).toBe('Mock 目录');
    expect(mcpHubCatalogLabel(mcpHubTauriCapabilities)).toBe('持久化目录');
    expect(mcpHubPersistenceLabel(mcpHubCapabilities)).toBe('仅当前会话');
    expect(mcpHubPersistenceLabel(mcpHubTauriCapabilities)).toBe('跨会话持久化');
    expect(mcpHubScopeDescription(mcpHubCapabilities)).toContain('模拟安装');
    expect(mcpHubScopeDescription(mcpHubTauriCapabilities)).toContain('跨会话保留');
  });
});
