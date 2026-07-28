import type {
  SkillLibraryCapabilities,
  SkillLibraryEnablementResult,
  SkillLibraryImportResult,
  SkillLibraryItem,
  SkillLibraryPreview,
  SkillLibrarySnapshot,
} from '../../../domain/skillLibrary';
import {
  SKILL_LIBRARY_ENABLEMENT_ACTIONS,
  SKILL_LIBRARY_ENABLEMENT_POLICIES,
  SKILL_LIBRARY_HEALTHS,
  SKILL_LIBRARY_SOURCES,
  skillLibraryCapabilitiesMatch,
  skillLibraryEnablementResultValidationError,
  skillLibraryImportResultValidationError,
  skillLibraryPreviewValidationError,
  skillLibrarySnapshotValidationError,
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

export function mapSkillLibrarySnapshotIpc(value: unknown): SkillLibrarySnapshot {
  const context = 'skill library snapshot';
  const dto = expectRecord(value, context);
  const snapshot: SkillLibrarySnapshot = {
    catalogRevision: expectNumber(dto, 'catalogRevision', context),
    capabilities: mapCapabilities(expectRecordField(dto, 'capabilities', context)),
    skills: expectArray(dto, 'skills', context).map(mapSkill),
  };
  const validationError = skillLibrarySnapshotValidationError(snapshot);
  if (validationError) throw invalidDomain(context, validationError);
  return snapshot;
}

export function mapSkillLibraryEnablementResultIpc(value: unknown): SkillLibraryEnablementResult {
  const context = 'skill library enablement result';
  const dto = expectRecord(value, context);
  const result: SkillLibraryEnablementResult = {
    action: expectEnum(dto, 'action', SKILL_LIBRARY_ENABLEMENT_ACTIONS, context),
    catalogRevision: expectNumber(dto, 'catalogRevision', context),
    skill: mapSkill(expectRecordField(dto, 'skill', context), 0),
  };
  const validationError = skillLibraryEnablementResultValidationError(result);
  if (validationError) throw invalidDomain(context, validationError);
  return result;
}

export function mapSkillLibraryPreviewIpc(value: unknown): SkillLibraryPreview {
  const context = 'skill library preview';
  const dto = expectRecord(value, context);
  const preview: SkillLibraryPreview = {
    skillId: expectString(dto, 'skillId', context),
    skillRevision: expectNumber(dto, 'skillRevision', context),
    name: expectString(dto, 'name', context),
    description: expectString(dto, 'description', context),
    version: expectString(dto, 'version', context),
    markdown: expectNullableString(dto, 'markdown', context),
  };
  const validationError = skillLibraryPreviewValidationError(preview);
  if (validationError) throw invalidDomain(context, validationError);
  return preview;
}

export function mapSkillLibraryImportResultIpc(value: unknown): SkillLibraryImportResult {
  const context = 'skill library import result';
  const dto = expectRecord(value, context);
  const result: SkillLibraryImportResult = {
    catalogRevision: expectNumber(dto, 'catalogRevision', context),
    skill: mapSkill(expectRecordField(dto, 'skill', context), 0),
  };
  const validationError = skillLibraryImportResultValidationError(result);
  if (validationError) throw invalidDomain(context, validationError);
  return result;
}

/**
 * 能力按“完整受支持组合”解码：任何混搭字段都不属于已实现的实现方式。
 */
function mapCapabilities(dto: Record<string, unknown>): SkillLibraryCapabilities {
  const context = 'skill library capabilities';
  const matched = skillLibraryCapabilitiesMatch({
    adapter: expectString(dto, 'adapter', context),
    persistence: expectString(dto, 'persistence', context),
    enablement: expectString(dto, 'enablement', context),
    preview: expectString(dto, 'preview', context),
    import: expectString(dto, 'import', context),
    filesystemAccess: expectString(dto, 'filesystemAccess', context),
    packageExecution: expectString(dto, 'packageExecution', context),
    networkAccess: expectString(dto, 'networkAccess', context),
    authoring: expectString(dto, 'authoring', context),
    validation: expectString(dto, 'validation', context),
    packaging: expectString(dto, 'packaging', context),
    stageBinding: expectString(dto, 'stageBinding', context),
    scope: expectString(dto, 'scope', context),
  });
  if (!matched) return invalidEnum(context, 'capabilities', 'unsupported-combination');
  return { ...matched };
}

function mapSkill(value: unknown, index: number): SkillLibraryItem {
  const context = `skill library item ${index}`;
  const dto = expectRecord(value, context);
  return {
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

function invalidDomain(context: string, detail: string): AppError {
  return new AppError('IPC_ERROR', `Invalid ${context} payload`, { context, detail });
}
