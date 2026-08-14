import type {
  McpHubBrowseResult,
  McpHubCapabilities,
  McpHubCategory,
  McpHubCatalogEntry,
  McpHubInstallResult,
} from '../../../domain/mcpHub';
import {
  mcpHubBrowseResultValidationError,
  mcpHubInstallResultValidationError,
} from '../../../domain/mcpHub';
import { AppError } from '../../../shared/types';
import {
  expectArray,
  expectBoolean,
  expectEnum,
  expectNullableString,
  expectNumber,
  expectRecord,
  expectRecordField,
  expectString,
} from './validation';

const CAPABILITY_ADAPTERS = ['mock-scenario', 'tauri'] as const;
const CAPABILITY_CATALOGS = ['fixture', 'config'] as const;
const CAPABILITY_PERSISTENCE = ['session-only', 'config'] as const;
const SIMULATED_CAPABILITIES = ['simulated'] as const;
const DISABLED_CAPABILITIES = ['disabled'] as const;
const UNAVAILABLE_CAPABILITIES = ['unavailable'] as const;
const BOUNDED_COMPLETE_CAPABILITIES = ['bounded-complete'] as const;
const APPLICATION_CAPABILITIES = ['application'] as const;
const INSTALLATION_STATUSES = ['available', 'installing', 'installed'] as const;

export function mapMcpHubCapabilitiesIpc(value: unknown): McpHubCapabilities {
  const context = 'MCP Hub capabilities';
  const dto = expectRecord(value, context);
  return {
    adapter: expectEnum(dto, 'adapter', CAPABILITY_ADAPTERS, context),
    catalog: expectEnum(dto, 'catalog', CAPABILITY_CATALOGS, context),
    installation: expectEnum(dto, 'installation', SIMULATED_CAPABILITIES, context),
    persistence: expectEnum(dto, 'persistence', CAPABILITY_PERSISTENCE, context),
    networkAccess: expectEnum(dto, 'networkAccess', DISABLED_CAPABILITIES, context),
    serverManagement: expectEnum(dto, 'serverManagement', UNAVAILABLE_CAPABILITIES, context),
    toolDiscovery: expectEnum(dto, 'toolDiscovery', UNAVAILABLE_CAPABILITIES, context),
    pagination: expectEnum(dto, 'pagination', BOUNDED_COMPLETE_CAPABILITIES, context),
    scope: expectEnum(dto, 'scope', APPLICATION_CAPABILITIES, context),
  };
}

export function mapMcpHubBrowseResultIpc(value: unknown): McpHubBrowseResult {
  const context = 'MCP Hub browse result';
  const dto = expectRecord(value, context);
  const hasMore = expectBoolean(dto, 'hasMore', context);
  const nextCursor = expectNullableString(dto, 'nextCursor', context);
  if (hasMore !== false || nextCursor !== null) {
    throw invalidDomain(context, 'bounded-result metadata is invalid');
  }
  const result: McpHubBrowseResult = {
    revision: expectNumber(dto, 'revision', context),
    capabilities: mapMcpHubCapabilitiesIpc(expectRecordField(dto, 'capabilities', context)),
    categories: expectArray(dto, 'categories', context).map((category, index) =>
      mapCategory(category, `MCP Hub category ${index}`)),
    entries: expectArray(dto, 'entries', context).map((entry, index) =>
      mapEntry(entry, `MCP Hub entry ${index}`)),
    normalizedQuery: expectString(dto, 'normalizedQuery', context),
    categoryId: expectNullableString(dto, 'categoryId', context),
    total: expectNumber(dto, 'total', context),
    hasMore,
    nextCursor,
  };
  const validationError = mcpHubBrowseResultValidationError(result);
  if (validationError) throw invalidDomain(context, validationError);
  return result;
}

export function mapMcpHubInstallResultIpc(value: unknown): McpHubInstallResult {
  const context = 'MCP Hub install result';
  const dto = expectRecord(value, context);
  const result: McpHubInstallResult = {
    revision: expectNumber(dto, 'revision', context),
    entry: mapEntry(expectRecordField(dto, 'entry', context), `${context} entry`),
  };
  const validationError = mcpHubInstallResultValidationError(result);
  if (validationError) throw invalidDomain(context, validationError);
  return result;
}

function mapCategory(value: unknown, context: string): McpHubCategory {
  const dto = expectRecord(value, context);
  return {
    id: expectString(dto, 'id', context),
    sortOrder: expectNumber(dto, 'sortOrder', context),
    label: expectString(dto, 'label', context),
    description: expectNullableString(dto, 'description', context),
  };
}

function mapEntry(value: unknown, context: string): McpHubCatalogEntry {
  const dto = expectRecord(value, context);
  return {
    id: expectString(dto, 'id', context),
    sortOrder: expectNumber(dto, 'sortOrder', context),
    name: expectString(dto, 'name', context),
    publisher: expectString(dto, 'publisher', context),
    summary: expectString(dto, 'summary', context),
    tags: expectArray(dto, 'tags', context).map((tag, index) =>
      expectStringLike(tag, `${context} tag ${index}`)),
    categoryIds: expectArray(dto, 'categoryIds', context).map((categoryId, index) =>
      expectStringLike(categoryId, `${context} categoryId ${index}`)),
    installationStatus: expectEnum(dto, 'installationStatus', INSTALLATION_STATUSES, context),
    installedAt: expectNullableString(dto, 'installedAt', context),
  };
}

function expectStringLike(value: unknown, context: string): string {
  if (typeof value !== 'string') {
    throw invalidDomain(context, `array item must be a string`);
  }
  return value;
}

function invalidDomain(context: string, detail: string): AppError {
  return new AppError('IPC_ERROR', `Invalid ${context} payload`, { context, detail });
}
