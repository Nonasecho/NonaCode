import { describe, expect, it } from 'vitest';
import {
  CLAW_HUB_CONFLICT_POLICY_OPTIONS,
  CLAW_HUB_INSTALL_STATUSES,
  CLAW_HUB_SORT_OPTIONS,
  buildClawHubMutationInput,
  clawHubCapabilities,
  clawHubBrowseResultValidationError,
  clawHubCatalogStateValidationError,
  clawHubEntryMatchesQuery,
  clawHubInstallStatusLabel,
  compareClawHubVersions,
  createClawHubBrowseInput,
  createClawHubMutationInput,
  mergeClawHubDetailMutationResult,
  mergeClawHubMutationResult,
  normalizeClawHubQuery,
  projectClawHubEntry,
  sortClawHubEntries,
} from './clawHub';
import type { ClawHubDetail, ClawHubMutationIntent } from './clawHub';
import { createClawHubFixture } from '../mocks/fixtures/clawHubFixtures';
import { createSkillLibraryFixture } from '../mocks/fixtures/skillLibraryFixtures';
import {
  completeClawHubTestStoreMutation,
  createClawHubTestBrowseResult,
  createClawHubTestMutationInput,
  createClawHubTestStores,
  findClawHubTestEntry,
} from '../test/clawHubTestUtils';

describe('clawHub domain', () => {
  it('owns typed catalogs, capabilities, labels, and bounded input factories', () => {
    expect(CLAW_HUB_SORT_OPTIONS.map((option) => option.value)).toEqual([
      'relevance', 'recent', 'downloads', 'name',
    ]);
    expect(CLAW_HUB_CONFLICT_POLICY_OPTIONS.map((option) => option.value)).toEqual([
      'backup', 'fail', 'overwrite',
    ]);
    expect(CLAW_HUB_INSTALL_STATUSES.map(clawHubInstallStatusLabel)).toEqual([
      '未安装', '已安装', '可更新', '名称冲突', '受保护冲突',
    ]);
    expect(clawHubCapabilities).toMatchObject({
      adapter: 'mock-scenario',
      librarySync: 'canonical-skill-library',
      persistence: 'session-only',
      networkAccess: 'disabled',
      filesystemAccess: 'disabled',
      packageExecution: 'disabled',
    });
    expect(createClawHubBrowseInput('  Context  ', 'name')).toEqual({ query: 'Context', sort: 'name' });
    expect(() => createClawHubBrowseInput('x'.repeat(201), 'relevance')).toThrow('query');
    expect(() => createClawHubMutationInput(
      'install', 'clawhub.context-lens', '1.4.0', 'backup', 1, 1, null, 1,
    )).toThrow('together');
  });

  it('searches all declared fields, compares semantic versions, and sorts deterministically', () => {
    const entries = createClawHubFixture().catalog.entries;
    const context = entries.find((entry) => entry.id === 'clawhub.context-lens');
    if (!context) throw new Error('Expected Context Lens fixture');
    expect(normalizeClawHubQuery('  NORTHSTAR LABS  ')).toBe('northstar labs');
    expect(clawHubEntryMatchesQuery(context, 'frame works')).toBe(true);
    expect(clawHubEntryMatchesQuery(context, 'ownership')).toBe(true);
    expect(clawHubEntryMatchesQuery(context, 'missing')).toBe(false);
    expect(compareClawHubVersions('1.10.0', '1.9.9')).toBeGreaterThan(0);
    expect(compareClawHubVersions('2.0.0', '2.0.0')).toBe(0);
    expect(() => compareClawHubVersions('latest', '1.0.0')).toThrow('semantic');
    expect(sortClawHubEntries(entries, 'downloads', '')[0]?.id).toBe('clawhub.planning-compass');
    expect(sortClawHubEntries(entries, 'recent', '')[0]?.id).toBe('clawhub.change-review');
    expect(sortClawHubEntries(entries, 'name', '')[0]?.name).toBe('Change Review');
    expect(sortClawHubEntries(entries, 'relevance', 'context')[0]?.id).toBe('clawhub.context-lens');
  });

  it('derives every install state from the canonical Skill library', () => {
    const catalog = createClawHubFixture().catalog;
    const library = createSkillLibraryFixture().snapshot;
    const statuses = Object.fromEntries(catalog.entries.map((entry) => [
      entry.id,
      projectClawHubEntry(entry, library).installStatus,
    ]));
    expect(statuses).toEqual({
      'clawhub.change-review': 'conflict',
      'clawhub.dependency-ledger': 'installed',
      'clawhub.planning-compass': 'update-available',
      'clawhub.release-notes': 'conflict',
      'clawhub.context-lens': 'not-installed',
      'clawhub.long-context-atlas': 'protected-conflict',
    });
  });

  it('accepts truncated browse metadata while keeping the cursor contract closed', () => {
    const browse = createClawHubTestBrowseResult();
    expect(clawHubBrowseResultValidationError(browse)).toBeNull();
    expect(clawHubBrowseResultValidationError({ ...browse, hasMore: true })).toBeNull();
    expect(clawHubBrowseResultValidationError({ ...browse, hasMore: true, nextCursor: 'cursor' }))
      .toBe('ClawHub bounded-result metadata is invalid');
    expect(clawHubBrowseResultValidationError({ ...browse, hasMore: 'yes' }))
      .toBe('ClawHub bounded-result metadata is invalid');
  });

  it('validates catalog invariants and merges detached mutation projections', () => {
    const fixture = createClawHubFixture();
    const invalid = createClawHubFixture().catalog;
    invalid.entries[1]!.sortOrder = invalid.entries[0]!.sortOrder;
    expect(clawHubCatalogStateValidationError(invalid)).toContain('order');

    const stores = createClawHubTestStores();
    const browse = createClawHubTestBrowseResult(stores);
    const detail = stores.clawHub.loadDetail({
      entryId: 'clawhub.context-lens',
      expectedCatalogRevision: browse.catalogRevision,
    });
    const result = completeClawHubTestStoreMutation(
      stores,
      createClawHubTestMutationInput(stores, 'clawhub.context-lens'),
    );
    const mergedBrowse = mergeClawHubMutationResult(browse, result);
    const mergedDetail = mergeClawHubDetailMutationResult(detail, result);
    expect(findClawHubTestEntry(mergedBrowse, result.entry.id)).toMatchObject({
      installStatus: 'installed',
      installedVersion: '1.4.0',
    });
    expect(mergedDetail.entry.installStatus).toBe('installed');
    mergedBrowse.entries[0]!.tags.push('mutated');
    expect(browse.entries[0]!.tags).not.toContain('mutated');
    expect(fixture.catalog.entries[0]!.tags).not.toContain('mutated');
  });

  it('builds a mutation input from the browse projection and refuses a disagreeing intent', () => {
    const stores = createClawHubTestStores();
    const browse = createClawHubTestBrowseResult(stores);
    const contextLens = findClawHubTestEntry(browse, 'clawhub.context-lens');
    const intent: ClawHubMutationIntent = {
      entryId: contextLens.id,
      action: 'install',
      targetVersion: contextLens.latestVersion,
      conflictPolicy: 'backup',
    };

    // No browse result, an entry the catalog does not carry, an action the projected
    // install status does not allow, and a version the entry does not publish.
    expect(buildClawHubMutationInput(intent, null, null)).toBeNull();
    expect(buildClawHubMutationInput({ ...intent, entryId: 'clawhub.missing' }, browse, null))
      .toBeNull();
    expect(buildClawHubMutationInput({ ...intent, action: 'update' }, browse, null)).toBeNull();
    expect(buildClawHubMutationInput({ ...intent, targetVersion: '99.0.0' }, browse, null))
      .toBeNull();

    expect(buildClawHubMutationInput(intent, browse, null)).toEqual({
      action: 'install',
      entryId: contextLens.id,
      targetVersion: contextLens.latestVersion,
      conflictPolicy: 'backup',
      expectedCatalogRevision: browse.catalogRevision,
      expectedLibraryCatalogRevision: browse.libraryCatalogRevision,
      expectedInstalledSkillId: null,
      expectedInstalledSkillRevision: null,
    });
  });

  it('lets the detail projection win only while its entry and both revisions still match', () => {
    const stores = createClawHubTestStores();
    const browse = createClawHubTestBrowseResult(stores);
    const contextLens = findClawHubTestEntry(browse, 'clawhub.context-lens');
    const detail = stores.clawHub.loadDetail({
      entryId: contextLens.id,
      expectedCatalogRevision: browse.catalogRevision,
    });
    const installed: ClawHubDetail = {
      ...detail,
      entry: {
        ...detail.entry,
        installStatus: 'installed',
        installedSkillId: 'skill-clawhub-context-lens',
        installedSkillRevision: 7,
        installedVersion: contextLens.latestVersion,
      },
    };
    const intent: ClawHubMutationIntent = {
      entryId: contextLens.id,
      action: 'update',
      targetVersion: contextLens.latestVersion,
      conflictPolicy: 'overwrite',
    };

    // The browse projection still says not-installed, so only a revision-consistent detail
    // can resolve an update intent - and it must carry the detail's library revision.
    expect(buildClawHubMutationInput(intent, browse, installed)).toEqual({
      action: 'update',
      entryId: contextLens.id,
      targetVersion: contextLens.latestVersion,
      conflictPolicy: 'overwrite',
      expectedCatalogRevision: browse.catalogRevision,
      expectedLibraryCatalogRevision: detail.libraryCatalogRevision,
      expectedInstalledSkillId: 'skill-clawhub-context-lens',
      expectedInstalledSkillRevision: 7,
    });
    expect(buildClawHubMutationInput(intent, browse, {
      ...installed,
      catalogRevision: browse.catalogRevision + 1,
    })).toBeNull();
    expect(buildClawHubMutationInput(intent, browse, {
      ...installed,
      libraryCatalogRevision: browse.libraryCatalogRevision + 1,
    })).toBeNull();
    expect(buildClawHubMutationInput(intent, browse, {
      ...installed,
      entry: { ...installed.entry, id: 'clawhub.planning-compass' },
    })).toBeNull();
  });
});
