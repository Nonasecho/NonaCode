import type {
  ClawHubBrowseResult,
  ClawHubConflictPolicy,
  ClawHubEntryProjection,
  ClawHubMutationInput,
  ClawHubMutationResult,
  ClawHubSort,
} from '../domain/clawHub';
import {
  clawHubMutationActionForStatus,
  createClawHubBrowseInput,
  createClawHubMutationInput,
} from '../domain/clawHub';
import { MockClawHubStore } from '../mocks/MockClawHubStore';
import {
  MockSkillLibraryStore,
  createSkillLibraryRegistryMutationRequest,
} from '../mocks/MockSkillLibraryStore';

export const CLAW_HUB_TEST_NOW = '2026-07-21T08:00:00.000Z';

export interface ClawHubTestStores {
  skillLibrary: MockSkillLibraryStore;
  clawHub: MockClawHubStore;
}

export function createClawHubTestStores(): ClawHubTestStores {
  const skillLibrary = new MockSkillLibraryStore();
  return { skillLibrary, clawHub: new MockClawHubStore(skillLibrary) };
}

export function createClawHubTestBrowseResult(
  stores: ClawHubTestStores = createClawHubTestStores(),
  query = '',
  sort: ClawHubSort = 'relevance',
): ClawHubBrowseResult {
  return stores.clawHub.browse(createClawHubBrowseInput(query, sort));
}

export function findClawHubTestEntry(
  browse: ClawHubBrowseResult,
  entryId: string,
): ClawHubEntryProjection {
  const entry = browse.entries.find((candidate) => candidate.id === entryId);
  if (!entry) throw new Error(`Missing ClawHub test entry: ${entryId}`);
  return entry;
}

export function createClawHubTestMutationInput(
  stores: ClawHubTestStores,
  entryId: string,
  targetVersion?: string,
  conflictPolicy: ClawHubConflictPolicy = 'backup',
): ClawHubMutationInput {
  const browse = createClawHubTestBrowseResult(stores);
  const entry = findClawHubTestEntry(browse, entryId);
  return createClawHubMutationInput(
    clawHubMutationActionForStatus(entry.installStatus) ?? 'install',
    entry.id,
    targetVersion ?? entry.latestVersion,
    conflictPolicy,
    browse.catalogRevision,
    browse.libraryCatalogRevision,
    entry.installedSkillId,
    entry.installedSkillRevision,
  );
}

export function completeClawHubTestStoreMutation(
  stores: ClawHubTestStores,
  input: ClawHubMutationInput,
  operationSuffix = '1',
): ClawHubMutationResult {
  const transaction = stores.clawHub.beginMutation(input, `clawhub-test-${operationSuffix}`);
  if (transaction.registryAction === null) {
    return stores.clawHub.completeBlockedMutation(transaction);
  }
  const registryTransaction = stores.skillLibrary.beginRegistryMutation(
    createSkillLibraryRegistryMutationRequest(
      transaction.registryAction,
      transaction.input.expectedLibraryCatalogRevision,
      transaction.registryAction === 'install' ? null : transaction.input.expectedInstalledSkillId,
      transaction.registryAction === 'install' ? null : transaction.input.expectedInstalledSkillRevision,
      transaction.registryAction === 'install' ? `skill-clawhub-test-${operationSuffix}` : null,
      transaction.candidate,
    ),
    `registry-test-${operationSuffix}`,
  );
  const registryResult = stores.skillLibrary.completeRegistryMutation(
    registryTransaction,
    CLAW_HUB_TEST_NOW,
  );
  return stores.clawHub.completeMutation(transaction, registryResult);
}
