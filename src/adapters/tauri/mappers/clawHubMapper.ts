import type {
  ClawHubBrowseResult,
  ClawHubCapabilities,
  ClawHubDetail,
  ClawHubEntryProjection,
  ClawHubMutationResult,
} from '../../../domain/clawHub';
import {
  CLAW_HUB_CAPABILITY_FIELDS,
  CLAW_HUB_CONFLICT_POLICIES,
  CLAW_HUB_INSTALL_STATUSES,
  CLAW_HUB_MUTATION_ACTIONS,
  CLAW_HUB_MUTATION_OUTCOMES,
  CLAW_HUB_CONFLICT_RESOLUTIONS,
  CLAW_HUB_SORTS,
  clawHubBrowseResultValidationError,
  clawHubCapabilitiesMatch,
  clawHubDetailValidationError,
  clawHubMutationResultValidationError,
} from '../../../domain/clawHub';
import {
  SKILL_LIBRARY_ENABLEMENT_POLICIES,
  SKILL_LIBRARY_HEALTHS,
  SKILL_LIBRARY_SOURCES,
  type SkillLibraryItem,
  type SkillLibraryPreview,
} from '../../../domain/skillLibrary';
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
  invalidEnum,
} from './validation';

export function mapClawHubBrowseResultIpc(value: unknown): ClawHubBrowseResult {
  const context = 'ClawHub browse result';
  const dto = expectRecord(value, context);
  const hasMore = expectBoolean(dto, 'hasMore', context);
  const nextCursor = expectNullableString(dto, 'nextCursor', context);
  // `hasMore` may be true now that the browse page is bounded, but the contract
  // has no continuation cursor, so a non-null cursor stays invalid.
  if (nextCursor !== null) {
    throw new AppError('IPC_ERROR', `Invalid ${context} payload: bounded metadata is invalid`, {
      context,
      field: 'pagination',
    });
  }
  const result: ClawHubBrowseResult = {
    catalogRevision: expectNumber(dto, 'catalogRevision', context),
    libraryCatalogRevision: expectNumber(dto, 'libraryCatalogRevision', context),
    capabilities: mapCapabilities(expectRecordField(dto, 'capabilities', context)),
    normalizedQuery: expectString(dto, 'normalizedQuery', context),
    sort: expectEnum(dto, 'sort', CLAW_HUB_SORTS, context),
    entries: expectArray(dto, 'entries', context).map((entry, index) => (
      mapEntryProjection(entry, index)
    )),
    total: expectNumber(dto, 'total', context),
    hasMore,
    nextCursor,
  };
  const validationError = clawHubBrowseResultValidationError(result);
  if (validationError) throw invalidDomain(context, validationError);
  return result;
}

export function mapClawHubDetailIpc(value: unknown): ClawHubDetail {
  const context = 'ClawHub detail';
  const dto = expectRecord(value, context);
  const detail: ClawHubDetail = {
    catalogRevision: expectNumber(dto, 'catalogRevision', context),
    libraryCatalogRevision: expectNumber(dto, 'libraryCatalogRevision', context),
    entry: mapEntryProjection(expectRecordField(dto, 'entry', context), 0),
    description: expectString(dto, 'description', context),
    markdown: expectString(dto, 'markdown', context),
  };
  const validationError = clawHubDetailValidationError(detail);
  if (validationError) throw invalidDomain(context, validationError);
  return detail;
}

export function mapClawHubMutationResultIpc(value: unknown): ClawHubMutationResult {
  const context = 'ClawHub mutation result';
  const dto = expectRecord(value, context);
  const skill = dto.skill === null ? null : mapSkillItem(dto.skill, 0);
  const preview = dto.preview === null ? null : mapSkillPreview(dto.preview, 0);
  const result: ClawHubMutationResult = {
    action: expectEnum(dto, 'action', CLAW_HUB_MUTATION_ACTIONS, context),
    outcome: expectEnum(dto, 'outcome', CLAW_HUB_MUTATION_OUTCOMES, context),
    conflictPolicy: expectEnum(dto, 'conflictPolicy', CLAW_HUB_CONFLICT_POLICIES, context),
    conflictResolution: expectEnum(
      dto,
      'conflictResolution',
      CLAW_HUB_CONFLICT_RESOLUTIONS,
      context,
    ),
    targetVersion: expectString(dto, 'targetVersion', context),
    catalogRevision: expectNumber(dto, 'catalogRevision', context),
    libraryCatalogRevision: expectNumber(dto, 'libraryCatalogRevision', context),
    entry: mapEntryProjection(expectRecordField(dto, 'entry', context), 0),
    skill,
    preview,
  };
  const validationError = clawHubMutationResultValidationError(result);
  if (validationError) throw invalidDomain(context, validationError);
  return result;
}

function mapEntryProjection(value: unknown, index: number): ClawHubEntryProjection {
  const context = `ClawHub entry projection ${index}`;
  const dto = expectRecord(value, context);
  const projection: ClawHubEntryProjection = {
    id: expectString(dto, 'id', context),
    sortOrder: expectNumber(dto, 'sortOrder', context),
    slug: expectString(dto, 'slug', context),
    name: expectString(dto, 'name', context),
    publisher: expectString(dto, 'publisher', context),
    summary: expectString(dto, 'summary', context),
    tags: expectArray(dto, 'tags', context).map((tag, tagIndex) => expectTag(tag, context, tagIndex)),
    versions: expectArray(dto, 'versions', context).map((version, versionIndex) => (
      expectVersion(version, context, versionIndex)
    )),
    latestVersion: expectString(dto, 'latestVersion', context),
    updatedAt: expectString(dto, 'updatedAt', context),
    downloads: expectNumber(dto, 'downloads', context),
    installStatus: expectEnum(dto, 'installStatus', CLAW_HUB_INSTALL_STATUSES, context),
    installedSkillId: expectNullableString(dto, 'installedSkillId', context),
    installedSkillRevision: nullablePositiveNumber(dto, 'installedSkillRevision', context),
    installedVersion: expectNullableString(dto, 'installedVersion', context),
    conflictReason: expectNullableString(dto, 'conflictReason', context),
  };
  return projection;
}

function mapCapabilities(dto: Record<string, unknown>): ClawHubCapabilities {
  const context = 'ClawHub capabilities';
  const matched = clawHubCapabilitiesMatch({
    adapter: expectString(dto, 'adapter', context),
    catalog: expectString(dto, 'catalog', context),
    detail: expectString(dto, 'detail', context),
    installation: expectString(dto, 'installation', context),
    update: expectString(dto, 'update', context),
    conflictResolution: expectString(dto, 'conflictResolution', context),
    librarySync: expectString(dto, 'librarySync', context),
    persistence: expectString(dto, 'persistence', context),
    networkAccess: expectString(dto, 'networkAccess', context),
    filesystemAccess: expectString(dto, 'filesystemAccess', context),
    packageExecution: expectString(dto, 'packageExecution', context),
    pagination: expectString(dto, 'pagination', context),
    scope: expectString(dto, 'scope', context),
  });
  if (!matched) return invalidEnum(context, 'capabilities', 'unsupported-combination');
  return { ...matched };
}

function mapSkillItem(value: unknown, index: number): SkillLibraryItem {
  const context = `ClawHub skill item ${index}`;
  const dto = expectRecord(value, context);
  const skill: SkillLibraryItem = {
    id: expectString(dto, 'id', context),
    revision: expectNumber(dto, 'revision', context),
    sortOrder: expectNumber(dto, 'sortOrder', context),
    name: expectString(dto, 'name', context),
    description: expectString(dto, 'description', context),
    version: expectString(dto, 'version', context),
    source: expectEnum(dto, 'source', SKILL_LIBRARY_SOURCES, context),
    enablementPolicy: expectEnum(dto, 'enablementPolicy', SKILL_LIBRARY_ENABLEMENT_POLICIES, context),
    enabled: expectBoolean(dto, 'enabled', context),
    health: expectEnum(dto, 'health', SKILL_LIBRARY_HEALTHS, context),
    healthDetail: expectNullableString(dto, 'healthDetail', context),
    tags: expectArray(dto, 'tags', context).map((tag, tagIndex) => expectTag(tag, context, tagIndex)),
    installedAt: expectString(dto, 'installedAt', context),
    updatedAt: expectString(dto, 'updatedAt', context),
    checkedAt: expectString(dto, 'checkedAt', context),
  };
  return skill;
}

function mapSkillPreview(value: unknown, index: number): SkillLibraryPreview {
  const context = `ClawHub skill preview ${index}`;
  const dto = expectRecord(value, context);
  return {
    skillId: expectString(dto, 'skillId', context),
    skillRevision: expectNumber(dto, 'skillRevision', context),
    name: expectString(dto, 'name', context),
    description: expectString(dto, 'description', context),
    version: expectString(dto, 'version', context),
    markdown: expectNullableString(dto, 'markdown', context),
  };
}

function nullablePositiveNumber(
  record: Record<string, unknown>,
  key: string,
  context: string,
): number | null {
  const value = record[key];
  if (value === null || value === undefined) return null;
  const number = expectNumber(record, key, context);
  if (!Number.isInteger(number) || number <= 0) {
    throw new AppError('IPC_ERROR', `Invalid ${context} payload: ${key} must be positive`, {
      context,
      field: key,
    });
  }
  return number;
}

function expectTag(value: unknown, context: string, index: number): string {
  if (typeof value !== 'string') {
    throw new AppError('IPC_ERROR', `Invalid ${context} payload: tags must be strings`, {
      context,
      field: `tags[${index}]`,
      expected: 'a string',
    });
  }
  return value;
}

function expectVersion(value: unknown, context: string, index: number): string {
  if (typeof value !== 'string') {
    throw new AppError('IPC_ERROR', `Invalid ${context} payload: versions must be strings`, {
      context,
      field: `versions[${index}]`,
      expected: 'a string',
    });
  }
  return value;
}

function invalidDomain(context: string, detail: string): AppError {
  return new AppError('IPC_ERROR', `Invalid ${context} payload`, { context, detail });
}
