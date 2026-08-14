/**
 * MCP Hub IPC wire types.
 *
 * These types document the transport shape only. The Tauri service projects
 * caller inputs onto the declared request DTOs and the mapper validates every
 * response from `unknown` before it becomes domain data.
 */

export interface McpHubCapabilitiesIpcDto {
  adapter: string;
  catalog: string;
  installation: string;
  persistence: string;
  networkAccess: string;
  serverManagement: string;
  toolDiscovery: string;
  pagination: string;
  scope: string;
}

export interface McpHubCategoryIpcDto {
  id: string;
  sortOrder: number;
  label: string;
  description: string | null;
}

export interface McpHubCatalogEntryIpcDto {
  id: string;
  sortOrder: number;
  name: string;
  publisher: string;
  summary: string;
  tags: string[];
  categoryIds: string[];
  installationStatus: 'available' | 'installing' | 'installed';
  installedAt: string | null;
}

export interface McpHubBrowseResultIpcDto {
  revision: number;
  capabilities: McpHubCapabilitiesIpcDto;
  categories: McpHubCategoryIpcDto[];
  entries: McpHubCatalogEntryIpcDto[];
  normalizedQuery: string;
  categoryId: string | null;
  total: number;
  hasMore: false;
  nextCursor: null;
}

export interface McpHubInstallResultIpcDto {
  revision: number;
  entry: McpHubCatalogEntryIpcDto;
}

/** Browse command takes one `input` argument. */
export interface McpHubBrowseIpcArgs extends Record<string, unknown> {
  input: {
    query: string;
    categoryId: string | null;
  };
}

/** Install command takes one `input` argument. */
export interface McpHubInstallIpcArgs extends Record<string, unknown> {
  input: {
    action: 'install';
    entryId: string;
    expectedRevision: number;
  };
}
