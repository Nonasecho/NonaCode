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
import type {
  SkillLibraryCreateResult,
  SkillLibraryDeleteResult,
  SkillLibraryValidationResult,
  SkillPackageArtifact,
  SkillValidationDiagnostic,
  SkillValidationReport,
} from '../../../domain/skillAuthoring';
import {
  SKILL_PACKAGE_FORMATS,
  SKILL_VALIDATION_DIAGNOSTIC_CODES,
  SKILL_VALIDATION_SEVERITIES,
  SKILL_VALIDATION_STATUSES,
  skillLibraryCreateResultValidationError,
  skillLibraryDeleteResultValidationError,
  skillLibraryValidationResultValidationError,
  skillPackageArtifactValidationError,
  skillValidationReportValidationError,
} from '../../../domain/skillAuthoring';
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

export function mapSkillLibraryCreateResultIpc(value: unknown): SkillLibraryCreateResult {
  const context = 'skill library create result';
  const dto = expectRecord(value, context);
  const result: SkillLibraryCreateResult = {
    catalogRevision: expectNumber(dto, 'catalogRevision', context),
    skill: mapSkill(expectRecordField(dto, 'skill', context), 0),
    preview: mapSkillLibraryPreviewIpc(expectRecordField(dto, 'preview', context)),
  };
  const validationError = skillLibraryCreateResultValidationError(result);
  if (validationError) throw invalidDomain(context, validationError);
  return result;
}

export function mapSkillValidationReportIpc(value: unknown): SkillValidationReport {
  const context = 'skill validation report';
  const dto = expectRecord(value, context);
  const report: SkillValidationReport = {
    skillId: expectString(dto, 'skillId', context),
    skillRevision: expectNumber(dto, 'skillRevision', context),
    status: expectEnum(dto, 'status', SKILL_VALIDATION_STATUSES, context),
    checkedAt: expectString(dto, 'checkedAt', context),
    diagnostics: expectArray(dto, 'diagnostics', context)
      .map((diagnostic, index) => mapSkillValidationDiagnostic(diagnostic, index)),
  };
  const validationError = skillValidationReportValidationError(report);
  if (validationError) throw invalidDomain(context, validationError);
  return report;
}

export function mapSkillLibraryValidationResultIpc(value: unknown): SkillLibraryValidationResult {
  const context = 'skill library validation result';
  const dto = expectRecord(value, context);
  const result: SkillLibraryValidationResult = {
    catalogRevision: expectNumber(dto, 'catalogRevision', context),
    skill: mapSkill(expectRecordField(dto, 'skill', context), 0),
    preview: mapSkillLibraryPreviewIpc(expectRecordField(dto, 'preview', context)),
    report: mapSkillValidationReportIpc(expectRecordField(dto, 'report', context)),
  };
  const validationError = skillLibraryValidationResultValidationError(result);
  if (validationError) throw invalidDomain(context, validationError);
  return result;
}

export function mapSkillPackageArtifactIpc(value: unknown): SkillPackageArtifact {
  const context = 'skill package artifact';
  const dto = expectRecord(value, context);
  const artifact: SkillPackageArtifact = {
    artifactId: expectString(dto, 'artifactId', context),
    skillId: expectString(dto, 'skillId', context),
    skillRevision: expectNumber(dto, 'skillRevision', context),
    previewRevision: expectNumber(dto, 'previewRevision', context),
    name: expectString(dto, 'name', context),
    format: expectEnum(dto, 'format', SKILL_PACKAGE_FORMATS, context),
    entryCount: expectNumber(dto, 'entryCount', context),
    byteCount: expectNumber(dto, 'byteCount', context),
    checksum: expectString(dto, 'checksum', context),
    createdAt: expectString(dto, 'createdAt', context),
  };
  const validationError = skillPackageArtifactValidationError(artifact);
  if (validationError) throw invalidDomain(context, validationError);
  return artifact;
}

export function mapSkillLibraryDeleteResultIpc(value: unknown): SkillLibraryDeleteResult {
  const context = 'skill library delete result';
  const dto = expectRecord(value, context);
  const result: SkillLibraryDeleteResult = {
    catalogRevision: expectNumber(dto, 'catalogRevision', context),
    removedSkillId: expectString(dto, 'removedSkillId', context),
    removedSkillRevision: expectNumber(dto, 'removedSkillRevision', context),
  };
  const validationError = skillLibraryDeleteResultValidationError(result);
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

function mapSkillValidationDiagnostic(value: unknown, index: number): SkillValidationDiagnostic {
  const context = 'skill validation diagnostic ' + String(index);
  const dto = expectRecord(value, context);
  return {
    severity: expectEnum(dto, 'severity', SKILL_VALIDATION_SEVERITIES, context),
    code: expectEnum(dto, 'code', SKILL_VALIDATION_DIAGNOSTIC_CODES, context),
    message: expectString(dto, 'message', context),
  };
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
