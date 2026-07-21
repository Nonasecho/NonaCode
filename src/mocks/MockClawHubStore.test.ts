import { describe, expect, it } from 'vitest';
import { createClawHubBrowseInput } from '../domain/clawHub';
import {
  completeClawHubTestStoreMutation,
  createClawHubTestBrowseResult,
  createClawHubTestMutationInput,
  createClawHubTestStores,
  findClawHubTestEntry,
} from '../test/clawHubTestUtils';

describe('MockClawHubStore', () => {
  it('browses, filters, sorts, loads detached detail, and derives all default states', () => {
    const stores = createClawHubTestStores();
    const browse = createClawHubTestBrowseResult(stores);
    expect(browse.entries.map((entry) => [entry.id, entry.installStatus])).toEqual([
      ['clawhub.change-review', 'conflict'],
      ['clawhub.dependency-ledger', 'installed'],
      ['clawhub.planning-compass', 'update-available'],
      ['clawhub.release-notes', 'conflict'],
      ['clawhub.context-lens', 'not-installed'],
      ['clawhub.long-context-atlas', 'protected-conflict'],
    ]);
    const filtered = stores.clawHub.browse(createClawHubBrowseInput('  ownership  ', 'downloads'));
    expect(filtered.normalizedQuery).toBe('ownership');
    expect(filtered.entries.map((entry) => entry.id)).toEqual(['clawhub.context-lens']);

    const detail = stores.clawHub.loadDetail({
      entryId: 'clawhub.context-lens',
      expectedCatalogRevision: browse.catalogRevision,
    });
    detail.entry.tags.push('changed');
    const reloaded = stores.clawHub.loadDetail({
      entryId: 'clawhub.context-lens',
      expectedCatalogRevision: browse.catalogRevision,
    });
    expect(reloaded.entry.tags).not.toContain('changed');
    expect(() => stores.clawHub.loadDetail({
      entryId: 'clawhub.context-lens',
      expectedCatalogRevision: 2,
    })).toThrow('stale');
  });

  it('returns blocked outcomes without changing canonical Skill state', () => {
    const stores = createClawHubTestStores();
    const before = stores.skillLibrary.read();
    const conflict = completeClawHubTestStoreMutation(
      stores,
      createClawHubTestMutationInput(stores, 'clawhub.release-notes', undefined, 'fail'),
      'conflict',
    );
    const protectedResult = completeClawHubTestStoreMutation(
      stores,
      createClawHubTestMutationInput(stores, 'clawhub.long-context-atlas', undefined, 'overwrite'),
      'protected',
    );
    expect(conflict).toMatchObject({ outcome: 'blocked', conflictResolution: 'conflict-blocked' });
    expect(protectedResult).toMatchObject({ outcome: 'blocked', conflictResolution: 'protected-blocked' });
    expect(stores.skillLibrary.read()).toEqual(before);
  });

  it('installs, updates, and replaces through one canonical Skill store', () => {
    const stores = createClawHubTestStores();
    const installed = completeClawHubTestStoreMutation(
      stores,
      createClawHubTestMutationInput(stores, 'clawhub.context-lens'),
      'install',
    );
    expect(installed).toMatchObject({
      outcome: 'installed',
      libraryCatalogRevision: 2,
      skill: { source: 'clawhub', revision: 1, enabled: false, version: '1.4.0' },
    });

    const updated = completeClawHubTestStoreMutation(
      stores,
      createClawHubTestMutationInput(stores, 'clawhub.planning-compass'),
      'update',
    );
    expect(updated).toMatchObject({
      outcome: 'updated',
      libraryCatalogRevision: 2,
      skill: {
        id: 'planning-compass',
        revision: 2,
        version: '1.6.0',
        enablementPolicy: 'always-on',
        enabled: true,
      },
    });

    const replaced = completeClawHubTestStoreMutation(
      stores,
      createClawHubTestMutationInput(stores, 'clawhub.release-notes', undefined, 'backup'),
      'replace',
    );
    expect(replaced).toMatchObject({
      outcome: 'replaced',
      conflictResolution: 'backup-recorded',
      libraryCatalogRevision: 2,
      skill: {
        id: 'release-notes',
        revision: 2,
        source: 'clawhub',
        enablementPolicy: 'user-controlled',
        enabled: false,
      },
    });
    expect(stores.skillLibrary.read().skills).toHaveLength(8);
  });

  it('keeps the first same-entry mutation authoritative and clears locks on rollback or reset', () => {
    const stores = createClawHubTestStores();
    const input = createClawHubTestMutationInput(stores, 'clawhub.context-lens');
    const first = stores.clawHub.beginMutation(input, 'first-operation');
    expect(() => stores.clawHub.beginMutation(input, 'second-operation')).toThrow('already in progress');
    stores.clawHub.rollbackMutation(first);
    const retry = stores.clawHub.beginMutation(input, 'retry-operation');
    stores.clawHub.reset();
    expect(stores.clawHub.getGeneration()).toBe(1);
    expect(() => stores.clawHub.assertMutationCurrent(retry)).toThrow('changed');
    expect(findClawHubTestEntry(createClawHubTestBrowseResult(stores), input.entryId).installStatus)
      .toBe('not-installed');
  });
});
