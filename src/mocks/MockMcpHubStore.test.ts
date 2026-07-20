import { describe, expect, it } from 'vitest';
import type { McpHubCatalogState } from '../domain/mcpHub';
import { createMcpHubFixture } from './fixtures/mcpHubFixtures';
import { MockMcpHubStore } from './MockMcpHubStore';

describe('MockMcpHubStore', () => {
  it('composes category and query filters without reordering results', () => {
    const store = new MockMcpHubStore();
    const all = store.browse({ query: '', categoryId: null });
    expect(all).toMatchObject({ total: 6, hasMore: false, nextCursor: null });
    expect(all.entries.map((entry) => entry.id)).toEqual([
      'repo-navigator',
      'schema-lens',
      'task-weaver',
      'incident-compass',
      'context-vault',
      'release-observer',
    ]);
    expect(store.browse({ query: '  NONA LABS  ', categoryId: null }).entries.map((entry) => entry.id))
      .toEqual(['repo-navigator']);
    expect(store.browse({ query: 'status', categoryId: 'observability' }).entries.map((entry) => entry.id))
      .toEqual(['release-observer']);
    expect(store.browse({ query: 'missing', categoryId: null })).toMatchObject({ total: 0, entries: [] });
    expect(() => store.browse({ query: '', categoryId: 'missing-category' })).toThrow('unavailable');
  });

  it('returns deeply detached state and browse results', () => {
    const store = new MockMcpHubStore();
    const state = store.read();
    const result = store.browse({ query: '', categoryId: null });
    state.entries[0].tags[0] = 'changed';
    result.categories[0].label = 'Changed';
    expect(store.read().entries[0].tags[0]).toBe('repository');
    expect(store.browse({ query: '', categoryId: null }).categories[0].label).toBe('开发工具');
  });

  it('exposes installing without a revision change and commits exactly once', () => {
    const store = new MockMcpHubStore();
    const transaction = store.beginInstall({
      action: 'install', entryId: 'repo-navigator', expectedRevision: 1,
    }, 'mcp-install-1');
    const installing = store.read();
    expect(installing.revision).toBe(1);
    expect(installing.entries.find((entry) => entry.id === 'repo-navigator')).toMatchObject({
      installationStatus: 'installing',
      installedAt: null,
    });
    expect(store.browse({ query: 'repo', categoryId: null }).entries[0].installationStatus).toBe('installing');
    const installed = store.completeInstall(transaction, '2026-07-18T00:03:00.000Z');
    expect(installed).toMatchObject({
      revision: 2,
      entry: {
        id: 'repo-navigator',
        installationStatus: 'installed',
        installedAt: '2026-07-18T00:03:00.000Z',
      },
    });
    expect(store.read().revision).toBe(2);
    expect(() => store.completeInstall(transaction, '2026-07-18T00:04:00.000Z')).toThrow('stale');
  });

  it('rolls failures back atomically and permits retry at the same revision', () => {
    const store = new MockMcpHubStore();
    const first = store.beginInstall({
      action: 'install', entryId: 'repo-navigator', expectedRevision: 1,
    }, 'mcp-install-1');
    store.rollbackInstall(first);
    const rolledBack = store.read();
    expect(rolledBack.revision).toBe(1);
    expect(rolledBack.entries.find((entry) => entry.id === 'repo-navigator')).toMatchObject({
      installationStatus: 'available',
      installedAt: null,
    });
    const retry = store.beginInstall({
      action: 'install', entryId: 'repo-navigator', expectedRevision: 1,
    }, 'mcp-install-2');
    expect(store.completeInstall(retry, '2026-07-18T00:05:00.000Z').revision).toBe(2);
  });

  it('rejects stale, concurrent, installed, missing, and invalid operations without partial state', () => {
    const store = new MockMcpHubStore();
    const before = store.read();
    expect(() => store.beginInstall({
      action: 'install', entryId: 'repo-navigator', expectedRevision: 2,
    }, 'mcp-install-1')).toThrow('stale');
    expect(() => store.beginInstall({
      action: 'install', entryId: 'missing-entry', expectedRevision: 1,
    }, 'mcp-install-2')).toThrow('not found');
    expect(() => store.beginInstall({
      action: 'install', entryId: 'schema-lens', expectedRevision: 1,
    }, 'mcp-install-3')).toThrow('not available');
    expect(store.read()).toEqual(before);

    const pending = store.beginInstall({
      action: 'install', entryId: 'repo-navigator', expectedRevision: 1,
    }, 'mcp-install-4');
    const pendingState = store.read();
    expect(() => store.beginInstall({
      action: 'install', entryId: 'task-weaver', expectedRevision: 1,
    }, 'mcp-install-5')).toThrow('already in progress');
    expect(store.read()).toEqual(pendingState);
    store.rollbackInstall(pending);
    expect(() => store.beginInstall({
      action: 'install', entryId: 'repo-navigator', expectedRevision: 1,
    }, 'bad operation id')).toThrow('operation ID');
  });

  it('resets generation and isolates store instances', () => {
    const first = new MockMcpHubStore();
    const second = new MockMcpHubStore();
    const generation = first.getGeneration();
    const transaction = first.beginInstall({
      action: 'install', entryId: 'repo-navigator', expectedRevision: 1,
    }, 'mcp-install-1');
    first.reset();
    expect(() => first.assertGeneration(generation)).toThrow('changed during the operation');
    expect(() => first.completeInstall(transaction, '2026-07-18T00:06:00.000Z')).toThrow('changed');
    expect(first.read().entries[0].installationStatus).toBe('available');
    expect(second.read().entries[0].installationStatus).toBe('available');
  });

  it('rejects malformed fixture state at construction', () => {
    const invalid = (): McpHubCatalogState => {
      const fixture = createMcpHubFixture();
      return { ...fixture, revision: 0 };
    };
    expect(() => new MockMcpHubStore(invalid)).toThrow('revision');
  });
});
