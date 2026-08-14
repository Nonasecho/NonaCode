import { AppError } from '../shared/types';

export const MCP_HUB_INSTALLATION_STATUSES = ['available', 'installing', 'installed'] as const;
export type McpHubInstallationStatus = (typeof MCP_HUB_INSTALLATION_STATUSES)[number];

export const MCP_HUB_ID_MAX_LENGTH = 96;
export const MCP_HUB_QUERY_MAX_LENGTH = 200;
export const MCP_HUB_NAME_MAX_LENGTH = 120;
export const MCP_HUB_PUBLISHER_MAX_LENGTH = 120;
export const MCP_HUB_SUMMARY_MAX_LENGTH = 500;
export const MCP_HUB_TAG_MAX_LENGTH = 60;
export const MCP_HUB_CATEGORY_LABEL_MAX_LENGTH = 80;
export const MCP_HUB_CATEGORY_DESCRIPTION_MAX_LENGTH = 240;
export const MCP_HUB_MAX_CATEGORIES = 24;
export const MCP_HUB_MAX_ENTRIES = 100;
export const MCP_HUB_MAX_TAGS_PER_ENTRY = 12;
export const MCP_HUB_MAX_CATEGORIES_PER_ENTRY = 8;

export interface McpHubCapabilities {
  adapter: 'mock-scenario' | 'tauri';
  catalog: 'fixture' | 'config';
  installation: 'simulated';
  persistence: 'session-only' | 'config';
  networkAccess: 'disabled';
  serverManagement: 'unavailable';
  toolDiscovery: 'unavailable';
  pagination: 'bounded-complete';
  scope: 'application';
}

export interface McpHubCategory {
  id: string;
  sortOrder: number;
  label: string;
  description: string | null;
}

export interface McpHubCatalogEntry {
  id: string;
  sortOrder: number;
  name: string;
  publisher: string;
  summary: string;
  tags: string[];
  categoryIds: string[];
  installationStatus: McpHubInstallationStatus;
  installedAt: string | null;
}

export interface McpHubCatalogState {
  revision: number;
  categories: McpHubCategory[];
  entries: McpHubCatalogEntry[];
}

export interface McpHubBrowseInput {
  query: string;
  categoryId: string | null;
}

export interface McpHubBrowseResult {
  revision: number;
  capabilities: McpHubCapabilities;
  categories: McpHubCategory[];
  entries: McpHubCatalogEntry[];
  normalizedQuery: string;
  categoryId: string | null;
  total: number;
  hasMore: false;
  nextCursor: null;
}

export interface McpHubInstallInput {
  action: 'install';
  entryId: string;
  expectedRevision: number;
}

export interface McpHubInstallResult {
  revision: number;
  entry: McpHubCatalogEntry;
}

export const mcpHubCapabilities: McpHubCapabilities = {
  adapter: 'mock-scenario',
  catalog: 'fixture',
  installation: 'simulated',
  persistence: 'session-only',
  networkAccess: 'disabled',
  serverManagement: 'unavailable',
  toolDiscovery: 'unavailable',
  pagination: 'bounded-complete',
  scope: 'application',
};

/**
 * Tauri 真实路由的能力投影（Task 8.1.1）：config DB 持久化目录缓存、
 * 模拟安装、网络访问禁用。与 Rust `mcp_hub::store::capabilities()` 一致，
 * 由 `TauriMcpHubService.getCapabilities()` 同步返回（与 Skill Library
 * 的 Tauri 能力常量同一模式）。
 */
export const mcpHubTauriCapabilities: McpHubCapabilities = {
  adapter: 'tauri',
  catalog: 'config',
  installation: 'simulated',
  persistence: 'config',
  networkAccess: 'disabled',
  serverManagement: 'unavailable',
  toolDiscovery: 'unavailable',
  pagination: 'bounded-complete',
  scope: 'application',
};

export function createMcpHubBrowseInput(
  query: string,
  categoryId: string | null,
): McpHubBrowseInput {
  const input: McpHubBrowseInput = {
    query: query.trim(),
    categoryId,
  };
  const error = mcpHubBrowseInputValidationError(input);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  return { ...input };
}

export function createMcpHubInstallInput(
  entryId: string,
  expectedRevision: number,
): McpHubInstallInput {
  const input: McpHubInstallInput = {
    action: 'install',
    entryId,
    expectedRevision,
  };
  const error = mcpHubInstallInputValidationError(input);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  return { ...input };
}

export function normalizeMcpHubQuery(value: string): string {
  return value.trim().toLocaleLowerCase('en-US');
}

export function mcpHubEntryMatchesQuery(entry: McpHubCatalogEntry, normalizedQuery: string): boolean {
  if (!normalizedQuery) return true;
  return [entry.name, entry.publisher, entry.summary, ...entry.tags]
    .some((value) => normalizeMcpHubQuery(value).includes(normalizedQuery));
}

export function mcpHubInstallationStatusLabel(status: McpHubInstallationStatus): string {
  switch (status) {
    case 'available': return '可安装';
    case 'installing': return '正在安装';
    case 'installed': return '已安装';
    default: return assertNever(status);
  }
}

export function cloneMcpHubCategory(category: McpHubCategory): McpHubCategory {
  return { ...category };
}

export function cloneMcpHubCatalogEntry(entry: McpHubCatalogEntry): McpHubCatalogEntry {
  return {
    ...entry,
    tags: [...entry.tags],
    categoryIds: [...entry.categoryIds],
  };
}

export function cloneMcpHubCatalogState(state: McpHubCatalogState): McpHubCatalogState {
  return {
    revision: state.revision,
    categories: state.categories.map(cloneMcpHubCategory),
    entries: state.entries.map(cloneMcpHubCatalogEntry),
  };
}

export function cloneMcpHubBrowseInput(input: McpHubBrowseInput): McpHubBrowseInput {
  return { ...input };
}

export function cloneMcpHubBrowseResult(result: McpHubBrowseResult): McpHubBrowseResult {
  return {
    ...result,
    capabilities: { ...result.capabilities },
    categories: result.categories.map(cloneMcpHubCategory),
    entries: result.entries.map(cloneMcpHubCatalogEntry),
  };
}

export function cloneMcpHubInstallInput(input: McpHubInstallInput): McpHubInstallInput {
  return { ...input };
}

export function cloneMcpHubInstallResult(result: McpHubInstallResult): McpHubInstallResult {
  return {
    revision: result.revision,
    entry: cloneMcpHubCatalogEntry(result.entry),
  };
}

export function projectMcpHubEntryInstallation(
  result: McpHubBrowseResult,
  entryId: string,
  installationStatus: McpHubInstallationStatus,
  installedAt: string | null,
): McpHubBrowseResult {
  const current = result.entries.find((entry) => entry.id === entryId);
  if (!current) throw new AppError('VALIDATION_ERROR', `MCP Hub entry is not visible: ${entryId}`);
  const projected: McpHubBrowseResult = {
    ...cloneMcpHubBrowseResult(result),
    entries: result.entries.map((entry) => entry.id === entryId
      ? cloneMcpHubCatalogEntry({ ...entry, installationStatus, installedAt })
      : cloneMcpHubCatalogEntry(entry)),
  };
  const error = mcpHubBrowseResultValidationError(projected);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  return projected;
}

export function mergeMcpHubInstallResult(
  browseResult: McpHubBrowseResult,
  installResult: McpHubInstallResult,
): McpHubBrowseResult {
  const installError = mcpHubInstallResultValidationError(installResult);
  if (installError) throw new AppError('VALIDATION_ERROR', installError);
  const next: McpHubBrowseResult = {
    ...cloneMcpHubBrowseResult(browseResult),
    revision: installResult.revision,
    entries: browseResult.entries.map((entry) => entry.id === installResult.entry.id
      ? cloneMcpHubCatalogEntry(installResult.entry)
      : cloneMcpHubCatalogEntry(entry)),
  };
  const error = mcpHubBrowseResultValidationError(next);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  return next;
}

export function mcpHubBrowseInputValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'MCP Hub browse input must be an object';
  if (typeof value.query !== 'string') return 'MCP Hub query must be text';
  if (value.query.trim().length > MCP_HUB_QUERY_MAX_LENGTH) return 'MCP Hub query is too long';
  return value.categoryId === null ? null : mcpHubIdValidationError(value.categoryId, 'MCP Hub category ID');
}

export function mcpHubInstallInputValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'MCP Hub install input must be an object';
  if (value.action !== 'install') return 'MCP Hub install action is invalid';
  return mcpHubIdValidationError(value.entryId, 'MCP Hub entry ID')
    ?? (isPositiveInteger(value.expectedRevision) ? null : 'Expected revision must be positive');
}

export function mcpHubCategoryValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'MCP Hub category must be an object';
  return mcpHubIdValidationError(value.id, 'MCP Hub category ID')
    ?? (isPositiveInteger(value.sortOrder) ? null : 'MCP Hub category order must be positive')
    ?? (canonicalText(value.label, MCP_HUB_CATEGORY_LABEL_MAX_LENGTH)
      ? null
      : 'MCP Hub category label is required, trimmed, and bounded')
    ?? nullableCanonicalTextError(
      value.description,
      MCP_HUB_CATEGORY_DESCRIPTION_MAX_LENGTH,
      'MCP Hub category description',
    );
}

export function mcpHubCatalogEntryValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'MCP Hub entry must be an object';
  const shapeError = mcpHubIdValidationError(value.id, 'MCP Hub entry ID')
    ?? (isPositiveInteger(value.sortOrder) ? null : 'MCP Hub entry order must be positive')
    ?? (canonicalText(value.name, MCP_HUB_NAME_MAX_LENGTH)
      ? null
      : 'MCP Hub entry name is required, trimmed, and bounded')
    ?? (canonicalText(value.publisher, MCP_HUB_PUBLISHER_MAX_LENGTH)
      ? null
      : 'MCP Hub publisher is required, trimmed, and bounded')
    ?? (canonicalText(value.summary, MCP_HUB_SUMMARY_MAX_LENGTH)
      ? null
      : 'MCP Hub summary is required, trimmed, and bounded')
    ?? stringArrayValidationError(value.tags, MCP_HUB_MAX_TAGS_PER_ENTRY, MCP_HUB_TAG_MAX_LENGTH, 'MCP Hub tag')
    ?? idArrayValidationError(value.categoryIds, MCP_HUB_MAX_CATEGORIES_PER_ENTRY, 'MCP Hub category ID')
    ?? enumValidationError(value.installationStatus, MCP_HUB_INSTALLATION_STATUSES, 'MCP Hub installation status')
    ?? nullableTimestampValidationError(value.installedAt, 'MCP Hub installedAt');
  if (shapeError) return shapeError;
  return value.installationStatus === 'installed'
    ? (value.installedAt === null ? 'Installed MCP Hub entry requires installedAt' : null)
    : (value.installedAt === null ? null : 'Uninstalled MCP Hub entry cannot have installedAt');
}

export function mcpHubCatalogStateValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'MCP Hub catalog state must be an object';
  if (!isPositiveInteger(value.revision)) return 'MCP Hub revision must be positive';
  if (!Array.isArray(value.categories) || value.categories.length > MCP_HUB_MAX_CATEGORIES) {
    return 'MCP Hub categories must be a bounded array';
  }
  if (!Array.isArray(value.entries) || value.entries.length > MCP_HUB_MAX_ENTRIES) {
    return 'MCP Hub entries must be a bounded array';
  }
  return catalogCollectionsValidationError(value.categories, value.entries);
}

export function mcpHubBrowseResultValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'MCP Hub browse result must be an object';
  if (!isPositiveInteger(value.revision)) return 'MCP Hub revision must be positive';
  if (!capabilitiesEqual(value.capabilities)) return 'MCP Hub capabilities are invalid';
  if (!Array.isArray(value.categories) || value.categories.length > MCP_HUB_MAX_CATEGORIES) {
    return 'MCP Hub categories must be a bounded array';
  }
  if (!Array.isArray(value.entries) || value.entries.length > MCP_HUB_MAX_ENTRIES) {
    return 'MCP Hub entries must be a bounded array';
  }
  const collectionsError = catalogCollectionsValidationError(value.categories, value.entries);
  if (collectionsError) return collectionsError;
  if (typeof value.normalizedQuery !== 'string'
    || value.normalizedQuery.length > MCP_HUB_QUERY_MAX_LENGTH
    || value.normalizedQuery !== normalizeMcpHubQuery(value.normalizedQuery)) {
    return 'MCP Hub normalized query is invalid';
  }
  if (value.categoryId !== null) {
    const categoryError = mcpHubIdValidationError(value.categoryId, 'MCP Hub category ID');
    if (categoryError) return categoryError;
    if (!(value.categories as McpHubCategory[]).some((category) => category.id === value.categoryId)) {
      return 'MCP Hub result category is unavailable';
    }
  }
  if (!Number.isInteger(value.total) || value.total !== value.entries.length) {
    return 'MCP Hub result total is inconsistent';
  }
  if (value.hasMore !== false || value.nextCursor !== null) {
    return 'MCP Hub bounded-result metadata is invalid';
  }
  return null;
}

export function mcpHubInstallResultValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'MCP Hub install result must be an object';
  if (!isPositiveInteger(value.revision)) return 'MCP Hub revision must be positive';
  return mcpHubCatalogEntryValidationError(value.entry);
}

function catalogCollectionsValidationError(
  categories: unknown[],
  entries: unknown[],
): string | null {
  const categoryIds = new Set<string>();
  const categoryOrders = new Set<number>();
  let previousCategoryOrder = 0;
  for (const category of categories) {
    const error = mcpHubCategoryValidationError(category);
    if (error) return error;
    const typed = category as McpHubCategory;
    if (categoryIds.has(typed.id)) return `Duplicate MCP Hub category ID: ${typed.id}`;
    if (categoryOrders.has(typed.sortOrder) || typed.sortOrder <= previousCategoryOrder) {
      return 'MCP Hub category order is invalid';
    }
    categoryIds.add(typed.id);
    categoryOrders.add(typed.sortOrder);
    previousCategoryOrder = typed.sortOrder;
  }

  const entryIds = new Set<string>();
  const entryOrders = new Set<number>();
  let previousEntryOrder = 0;
  for (const entry of entries) {
    const error = mcpHubCatalogEntryValidationError(entry);
    if (error) return error;
    const typed = entry as McpHubCatalogEntry;
    if (entryIds.has(typed.id)) return `Duplicate MCP Hub entry ID: ${typed.id}`;
    if (entryOrders.has(typed.sortOrder) || typed.sortOrder <= previousEntryOrder) {
      return 'MCP Hub entry order is invalid';
    }
    const unknownCategory = typed.categoryIds.find((categoryId) => !categoryIds.has(categoryId));
    if (unknownCategory) return `MCP Hub entry references unknown category: ${unknownCategory}`;
    entryIds.add(typed.id);
    entryOrders.add(typed.sortOrder);
    previousEntryOrder = typed.sortOrder;
  }
  return null;
}

function idArrayValidationError(value: unknown, maximumItems: number, label: string): string | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > maximumItems) {
    return `${label} list must be non-empty and bounded`;
  }
  const ids = new Set<string>();
  for (const item of value) {
    const error = mcpHubIdValidationError(item, label);
    if (error) return error;
    if (ids.has(item as string)) return `Duplicate ${label}: ${String(item)}`;
    ids.add(item as string);
  }
  return null;
}

function stringArrayValidationError(
  value: unknown,
  maximumItems: number,
  maximumLength: number,
  label: string,
): string | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > maximumItems) {
    return `${label} list must be non-empty and bounded`;
  }
  const normalized = new Set<string>();
  for (const item of value) {
    if (!canonicalText(item, maximumLength)) return `${label} is invalid`;
    const key = normalizeMcpHubQuery(item);
    if (normalized.has(key)) return `Duplicate ${label}: ${String(item)}`;
    normalized.add(key);
  }
  return null;
}

function mcpHubIdValidationError(value: unknown, label: string): string | null {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= MCP_HUB_ID_MAX_LENGTH
    && value === value.trim()
    && /^[a-z0-9]+(?:[._:-][a-z0-9]+)*$/.test(value)
    ? null
    : `${label} is invalid`;
}

function nullableCanonicalTextError(value: unknown, maximumLength: number, label: string): string | null {
  return value === null || canonicalText(value, maximumLength) ? null : `${label} is invalid`;
}

function nullableTimestampValidationError(value: unknown, label: string): string | null {
  return value === null || (typeof value === 'string' && !Number.isNaN(Date.parse(value)))
    ? null
    : `${label} is invalid`;
}

function enumValidationError<T extends readonly string[]>(
  value: unknown,
  values: T,
  label: string,
): string | null {
  return typeof value === 'string' && values.includes(value as T[number]) ? null : `${label} is invalid`;
}

function capabilitiesEqual(value: unknown): value is McpHubCapabilities {
  if (!isRecord(value)) return false;
  // The adapter/catalog/persistence fields vary by implementation (Mock vs
  // Tauri, 7.1.1/7.2.1 pattern); every other field is fixed across variants.
  return (value.adapter === 'mock-scenario' || value.adapter === 'tauri')
    && (value.catalog === 'fixture' || value.catalog === 'config')
    && value.installation === mcpHubCapabilities.installation
    && (value.persistence === 'session-only' || value.persistence === 'config')
    && value.networkAccess === mcpHubCapabilities.networkAccess
    && value.serverManagement === mcpHubCapabilities.serverManagement
    && value.toolDiscovery === mcpHubCapabilities.toolDiscovery
    && value.pagination === mcpHubCapabilities.pagination
    && value.scope === mcpHubCapabilities.scope;
}

export function mcpHubAdapterLabel(capabilities: McpHubCapabilities): string {
  switch (capabilities.adapter) {
    case 'mock-scenario': return 'Mock 场景';
    case 'tauri': return 'Tauri 后端';
    default: return assertNever(capabilities.adapter);
  }
}

export function mcpHubCatalogLabel(capabilities: McpHubCapabilities): string {
  switch (capabilities.catalog) {
    case 'fixture': return 'Mock 目录';
    case 'config': return '持久化目录';
    default: return assertNever(capabilities.catalog);
  }
}

export function mcpHubPersistenceLabel(capabilities: McpHubCapabilities): string {
  switch (capabilities.persistence) {
    case 'session-only': return '仅当前会话';
    case 'config': return '跨会话持久化';
    default: return assertNever(capabilities.persistence);
  }
}

export function mcpHubScopeDescription(capabilities: McpHubCapabilities): string {
  switch (capabilities.adapter) {
    case 'mock-scenario':
      return '浏览并模拟安装 MCP 连接器。安装不会自动创建 Server；已安装条目可转到 Servers 区域配置。';
    case 'tauri':
      return '浏览持久化的 MCP 连接器目录并模拟安装，安装状态跨会话保留。安装不会自动创建 Server；已安装条目可转到 Servers 区域配置。';
    default: return assertNever(capabilities.adapter);
  }
}

function canonicalText(value: unknown, maximumLength: number): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= maximumLength
    && value === value.trim();
}

function isPositiveInteger(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) > 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertNever(value: never): never {
  throw new Error(`Unhandled MCP Hub value: ${String(value)}`);
}
