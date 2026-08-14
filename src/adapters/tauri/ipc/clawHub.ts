/**
 * ClawHub IPC wire types (Task 8.3.1).
 *
 * These types document the transport shape only. The Tauri service projects
 * caller inputs onto the declared request DTOs and the mapper validates every
 * response from `unknown` before it becomes domain data.
 */

export interface ClawHubCapabilitiesIpcDto {
  adapter: string;
  catalog: string;
  detail: string;
  installation: string;
  update: string;
  conflictResolution: string;
  librarySync: string;
  persistence: string;
  networkAccess: string;
  filesystemAccess: string;
  packageExecution: string;
  pagination: string;
  scope: string;
}

export interface ClawHubCatalogEntryIpcDto {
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
}

export interface ClawHubEntryProjectionIpcDto extends ClawHubCatalogEntryIpcDto {
  installStatus: string;
  installedSkillId: string | null;
  installedSkillRevision: number | null;
  installedVersion: string | null;
  conflictReason: string | null;
}

export interface ClawHubBrowseResultIpcDto {
  catalogRevision: number;
  libraryCatalogRevision: number;
  capabilities: ClawHubCapabilitiesIpcDto;
  normalizedQuery: string;
  sort: string;
  entries: ClawHubEntryProjectionIpcDto[];
  total: number;
  hasMore: boolean;
  nextCursor: string | null;
}

export interface ClawHubDetailIpcDto {
  catalogRevision: number;
  libraryCatalogRevision: number;
  entry: ClawHubEntryProjectionIpcDto;
  description: string;
  markdown: string;
}

/** Canonical Skill library item carried by a successful mutation result. */
export interface ClawHubSkillItemIpcDto {
  id: string;
  revision: number;
  sortOrder: number;
  name: string;
  description: string;
  version: string;
  source: string;
  enablementPolicy: string;
  enabled: boolean;
  health: string;
  healthDetail: string | null;
  tags: string[];
  installedAt: string;
  updatedAt: string;
  checkedAt: string;
}

export interface ClawHubSkillPreviewIpcDto {
  skillId: string;
  skillRevision: number;
  name: string;
  description: string;
  version: string;
  markdown: string | null;
}

export interface ClawHubMutationResultIpcDto {
  action: string;
  outcome: string;
  conflictPolicy: string;
  conflictResolution: string;
  targetVersion: string;
  catalogRevision: number;
  libraryCatalogRevision: number;
  entry: ClawHubEntryProjectionIpcDto;
  skill: ClawHubSkillItemIpcDto | null;
  preview: ClawHubSkillPreviewIpcDto | null;
}

/** Browse command takes one `input` argument. */
export interface ClawHubBrowseIpcArgs extends Record<string, unknown> {
  input: {
    query: string;
    sort: string;
  };
}

/** Detail command takes one `input` argument. */
export interface ClawHubDetailIpcArgs extends Record<string, unknown> {
  input: {
    entryId: string;
    expectedCatalogRevision: number;
  };
}

/** Mutate command takes one `input` argument. */
export interface ClawHubMutationIpcArgs extends Record<string, unknown> {
  input: {
    action: string;
    entryId: string;
    targetVersion: string;
    conflictPolicy: string;
    expectedCatalogRevision: number;
    expectedLibraryCatalogRevision: number;
    expectedInstalledSkillId: string | null;
    expectedInstalledSkillRevision: number | null;
  };
}
