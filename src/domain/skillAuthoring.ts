import { AppError } from '../shared/types';
import type {
  SkillLibraryHealth,
  SkillLibraryItem,
  SkillLibraryPreview,
  SkillLibrarySnapshot,
} from './skillLibrary';
import {
  SKILL_LIBRARY_DESCRIPTION_MAX_LENGTH,
  SKILL_LIBRARY_ID_MAX_LENGTH,
  SKILL_LIBRARY_MAX_TAGS,
  SKILL_LIBRARY_NAME_MAX_LENGTH,
  SKILL_LIBRARY_PREVIEW_MAX_LENGTH,
  SKILL_LIBRARY_TAG_MAX_LENGTH,
  SKILL_LIBRARY_VERSION_MAX_LENGTH,
  cloneSkillLibraryItem,
  cloneSkillLibraryPreview,
  cloneSkillLibrarySnapshot,
  normalizeSkillLibraryQuery,
  skillLibraryItemValidationError,
  skillLibraryPreviewValidationError,
  skillLibrarySnapshotValidationError,
} from './skillLibrary';

export const SKILL_VALIDATION_STATUSES = ['valid', 'warning', 'invalid'] as const;
export type SkillValidationStatus = (typeof SKILL_VALIDATION_STATUSES)[number];

export const SKILL_VALIDATION_SEVERITIES = ['warning', 'error'] as const;
export type SkillValidationSeverity = (typeof SKILL_VALIDATION_SEVERITIES)[number];

export const SKILL_VALIDATION_DIAGNOSTIC_CODES = [
  'missing-heading',
  'missing-instructions',
  'fixture-warning',
  'fixture-invalid',
] as const;
export type SkillValidationDiagnosticCode = (typeof SKILL_VALIDATION_DIAGNOSTIC_CODES)[number];

export const SKILL_PACKAGE_FORMATS = ['mock-skill-package', 'local-skill-directory'] as const;
export type SkillPackageFormat = (typeof SKILL_PACKAGE_FORMATS)[number];

export const SKILL_AUTHORING_MARKDOWN_MIN_LENGTH = 24;
export const SKILL_VALIDATION_MAX_DIAGNOSTICS = 12;
export const SKILL_VALIDATION_MESSAGE_MAX_LENGTH = 320;
export const SKILL_PACKAGE_NAME_MAX_LENGTH = 180;
export const SKILL_PACKAGE_CHECKSUM_MAX_LENGTH = 180;
export const SKILL_VALIDATION_FIXTURE_WARNING_MARKER = '<!-- mock-validation:warning -->';
export const SKILL_VALIDATION_FIXTURE_INVALID_MARKER = '<!-- mock-validation:invalid -->';

export interface SkillLibraryCreateInput {
  action: 'create';
  expectedCatalogRevision: number;
  id: string;
  name: string;
  description: string;
  version: string;
  tags: string[];
  markdown: string;
}

export interface SkillLibraryCreateResult {
  catalogRevision: number;
  skill: SkillLibraryItem;
  preview: SkillLibraryPreview;
}

export interface SkillLibraryValidationInput {
  action: 'validate';
  skillId: string;
  expectedSkillRevision: number;
}

export interface SkillValidationDiagnostic {
  severity: SkillValidationSeverity;
  code: SkillValidationDiagnosticCode;
  message: string;
}

export interface SkillValidationReport {
  skillId: string;
  skillRevision: number;
  status: SkillValidationStatus;
  checkedAt: string;
  diagnostics: SkillValidationDiagnostic[];
}

export interface SkillLibraryValidationResult {
  catalogRevision: number;
  skill: SkillLibraryItem;
  preview: SkillLibraryPreview;
  report: SkillValidationReport;
}

export interface SkillLibraryPackageInput {
  action: 'package';
  skillId: string;
  expectedSkillRevision: number;
  expectedPreviewRevision: number;
}

export interface SkillPackageArtifact {
  artifactId: string;
  skillId: string;
  skillRevision: number;
  previewRevision: number;
  name: string;
  format: SkillPackageFormat;
  entryCount: number;
  byteCount: number;
  checksum: string;
  createdAt: string;
}

export interface SkillPackageArtifactPresentation {
  artifactLabel: string;
  storageLabel: string;
  detail: string;
  successLabel: string;
}

export function skillPackageArtifactPresentation(
  format: SkillPackageFormat,
): SkillPackageArtifactPresentation {
  switch (format) {
    case 'mock-skill-package':
      return {
        artifactLabel: '模拟 artifact',
        storageLabel: '仅当前会话',
        detail: '未写入文件，也没有触发下载、网络或包执行。',
        successLabel: '模拟包 artifact',
      };
    case 'local-skill-directory':
      return {
        artifactLabel: '本地 artifact',
        storageLabel: '已持久化',
        detail: '已在应用自有位置持久化；未公开其位置，也没有触发下载、网络或包执行。',
        successLabel: '持久化本地包 artifact',
      };
    default:
      return assertNever(format);
  }
}

export interface SkillLibraryDeleteInput {
  action: 'delete';
  skillId: string;
  expectedCatalogRevision: number;
  expectedSkillRevision: number;
}

export interface SkillLibraryDeleteResult {
  catalogRevision: number;
  removedSkillId: string;
  removedSkillRevision: number;
}

export function createSkillLibraryCreateInput(
  value: Omit<SkillLibraryCreateInput, 'action'>,
): SkillLibraryCreateInput {
  const input: SkillLibraryCreateInput = {
    action: 'create',
    ...value,
    tags: [...value.tags],
  };
  const error = skillLibraryCreateInputValidationError(input);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  return cloneSkillLibraryCreateInput(input);
}

export function createSkillLibraryValidationInput(
  skillId: string,
  expectedSkillRevision: number,
): SkillLibraryValidationInput {
  const input: SkillLibraryValidationInput = { action: 'validate', skillId, expectedSkillRevision };
  const error = skillLibraryValidationInputValidationError(input);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  return { ...input };
}

export function createSkillLibraryPackageInput(
  skillId: string,
  expectedSkillRevision: number,
  expectedPreviewRevision: number,
): SkillLibraryPackageInput {
  const input: SkillLibraryPackageInput = {
    action: 'package',
    skillId,
    expectedSkillRevision,
    expectedPreviewRevision,
  };
  const error = skillLibraryPackageInputValidationError(input);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  return { ...input };
}

export function createSkillLibraryDeleteInput(
  skillId: string,
  expectedCatalogRevision: number,
  expectedSkillRevision: number,
): SkillLibraryDeleteInput {
  const input: SkillLibraryDeleteInput = {
    action: 'delete',
    skillId,
    expectedCatalogRevision,
    expectedSkillRevision,
  };
  const error = skillLibraryDeleteInputValidationError(input);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  return { ...input };
}

export function cloneSkillLibraryCreateInput(input: SkillLibraryCreateInput): SkillLibraryCreateInput {
  return { ...input, tags: [...input.tags] };
}

export function cloneSkillLibraryValidationInput(
  input: SkillLibraryValidationInput,
): SkillLibraryValidationInput {
  return { ...input };
}

export function cloneSkillLibraryPackageInput(input: SkillLibraryPackageInput): SkillLibraryPackageInput {
  return { ...input };
}

export function cloneSkillLibraryDeleteInput(input: SkillLibraryDeleteInput): SkillLibraryDeleteInput {
  return { ...input };
}

export function cloneSkillLibraryCreateResult(result: SkillLibraryCreateResult): SkillLibraryCreateResult {
  return {
    catalogRevision: result.catalogRevision,
    skill: cloneSkillLibraryItem(result.skill),
    preview: cloneSkillLibraryPreview(result.preview),
  };
}

export function cloneSkillLibraryValidationResult(
  result: SkillLibraryValidationResult,
): SkillLibraryValidationResult {
  return {
    catalogRevision: result.catalogRevision,
    skill: cloneSkillLibraryItem(result.skill),
    preview: cloneSkillLibraryPreview(result.preview),
    report: cloneSkillValidationReport(result.report),
  };
}

export function cloneSkillValidationReport(report: SkillValidationReport): SkillValidationReport {
  return {
    ...report,
    diagnostics: report.diagnostics.map((diagnostic) => ({ ...diagnostic })),
  };
}

export function cloneSkillPackageArtifact(artifact: SkillPackageArtifact): SkillPackageArtifact {
  return { ...artifact };
}

export function cloneSkillLibraryDeleteResult(result: SkillLibraryDeleteResult): SkillLibraryDeleteResult {
  return { ...result };
}

export function skillLibraryCreateResultCorrespondenceError(
  input: SkillLibraryCreateInput,
  result: SkillLibraryCreateResult,
): string | null {
  const shapeError = skillLibraryCreateResultValidationError(result);
  if (shapeError) return shapeError;
  if (result.catalogRevision !== input.expectedCatalogRevision + 1) {
    return 'Skill create result catalog revision is inconsistent';
  }
  if (
    result.skill.id !== input.id
    || result.skill.name !== input.name
    || result.skill.description !== input.description
    || result.skill.version !== input.version
    || result.skill.tags.length !== input.tags.length
    || result.skill.tags.some((tag, index) => tag !== input.tags[index])
    || result.preview.skillId !== input.id
    || result.preview.skillRevision !== result.skill.revision
    || result.preview.markdown !== input.markdown
  ) return 'Skill create result does not correspond to the authored input';
  return null;
}

export function skillLibraryValidationResultCorrespondenceError(
  input: SkillLibraryValidationInput,
  result: SkillLibraryValidationResult,
): string | null {
  const shapeError = skillLibraryValidationResultValidationError(result);
  if (shapeError) return shapeError;
  return result.skill.id === input.skillId
    && result.preview.skillId === input.skillId
    && result.report.skillId === input.skillId
    && result.skill.revision === input.expectedSkillRevision + 1
    && result.preview.skillRevision === result.skill.revision
    && result.report.skillRevision === result.skill.revision
    ? null
    : 'Skill validation result does not correspond to the requested Skill';
}

export function skillPackageArtifactCorrespondenceError(
  input: SkillLibraryPackageInput,
  artifact: SkillPackageArtifact,
): string | null {
  const shapeError = skillPackageArtifactValidationError(artifact);
  if (shapeError) return shapeError;
  return artifact.skillId === input.skillId
    && artifact.skillRevision === input.expectedSkillRevision
    && artifact.previewRevision === input.expectedPreviewRevision
    ? null
    : 'Skill package artifact does not correspond to the requested revisions';
}

export function skillLibraryDeleteResultCorrespondenceError(
  input: SkillLibraryDeleteInput,
  result: SkillLibraryDeleteResult,
): string | null {
  const shapeError = skillLibraryDeleteResultValidationError(result);
  if (shapeError) return shapeError;
  return result.catalogRevision === input.expectedCatalogRevision + 1
    && result.removedSkillId === input.skillId
    && result.removedSkillRevision === input.expectedSkillRevision
    ? null
    : 'Skill delete result does not correspond to the requested Skill';
}

export function deriveSkillValidationReport(
  skill: SkillLibraryItem,
  preview: SkillLibraryPreview,
  checkedAt: string,
): SkillValidationReport {
  const skillError = skillLibraryItemValidationError(skill);
  if (skillError) throw new AppError('VALIDATION_ERROR', skillError);
  const previewError = skillLibraryPreviewValidationError(preview);
  if (previewError) throw new AppError('VALIDATION_ERROR', previewError);
  if (
    preview.skillId !== skill.id
    || preview.skillRevision !== skill.revision
    || preview.name !== skill.name
    || preview.description !== skill.description
    || preview.version !== skill.version
  ) throw new AppError('VALIDATION_ERROR', 'Skill preview does not correspond to the Skill');

  const diagnostics: SkillValidationDiagnostic[] = [];
  const markdown = preview.markdown ?? '';
  const lines = markdown.split(/\r?\n/).map((line) => line.trim());
  const headingIndex = lines.findIndex((line) => /^#\s+\S/.test(line));
  if (headingIndex < 0) {
    diagnostics.push({
      severity: 'error',
      code: 'missing-heading',
      message: 'Skill Markdown requires a top-level heading.',
    });
  }
  const hasInstructions = headingIndex >= 0 && lines
    .slice(headingIndex + 1)
    .some((line) => line.length > 0 && !line.startsWith('<!--') && !line.startsWith('#'));
  if (!hasInstructions) {
    diagnostics.push({
      severity: 'error',
      code: 'missing-instructions',
      message: 'Skill Markdown requires bounded instructions after its heading.',
    });
  }
  if (markdown.includes(SKILL_VALIDATION_FIXTURE_INVALID_MARKER)) {
    diagnostics.push({
      severity: 'error',
      code: 'fixture-invalid',
      message: 'The deterministic Mock fixture marks this Skill invalid.',
    });
  } else if (markdown.includes(SKILL_VALIDATION_FIXTURE_WARNING_MARKER)) {
    diagnostics.push({
      severity: 'warning',
      code: 'fixture-warning',
      message: 'The deterministic Mock fixture marks this Skill for attention.',
    });
  }
  const status: SkillValidationStatus = diagnostics.some((diagnostic) => diagnostic.severity === 'error')
    ? 'invalid'
    : diagnostics.length > 0 ? 'warning' : 'valid';
  const report: SkillValidationReport = {
    skillId: skill.id,
    skillRevision: skill.revision,
    status,
    checkedAt,
    diagnostics,
  };
  const reportError = skillValidationReportValidationError(report);
  if (reportError) throw new AppError('VALIDATION_ERROR', reportError);
  return cloneSkillValidationReport(report);
}

export function createSkillPackageArtifact(
  skill: SkillLibraryItem,
  preview: SkillLibraryPreview,
  artifactId: string,
  createdAt: string,
): SkillPackageArtifact {
  const skillError = skillLibraryItemValidationError(skill);
  if (skillError) throw new AppError('VALIDATION_ERROR', skillError);
  const previewError = skillLibraryPreviewValidationError(preview);
  if (previewError) throw new AppError('VALIDATION_ERROR', previewError);
  if (
    preview.skillId !== skill.id
    || preview.skillRevision !== skill.revision
    || preview.name !== skill.name
    || preview.description !== skill.description
    || preview.version !== skill.version
  ) throw new AppError('VALIDATION_ERROR', 'Skill preview does not correspond to the Skill');
  if (preview.markdown === null) throw new AppError('NOT_FOUND', 'Skill package preview is unavailable');
  const manifest = [skill.id, skill.name, skill.version, String(skill.revision), String(preview.skillRevision)].join('\n');
  const byteCount = new TextEncoder().encode(`${manifest}\n${preview.markdown}`).length;
  const artifact: SkillPackageArtifact = {
    artifactId,
    skillId: skill.id,
    skillRevision: skill.revision,
    previewRevision: preview.skillRevision,
    name: `${skill.id}-${skill.version}.mock-skill-package`,
    format: 'mock-skill-package',
    entryCount: 2,
    byteCount,
    checksum: `mock:${skill.id}:${skill.revision}:${preview.skillRevision}:${byteCount}`,
    createdAt,
  };
  const artifactError = skillPackageArtifactValidationError(artifact);
  if (artifactError) throw new AppError('VALIDATION_ERROR', artifactError);
  return cloneSkillPackageArtifact(artifact);
}

export function mergeSkillLibraryCreateResult(
  snapshot: SkillLibrarySnapshot,
  result: SkillLibraryCreateResult,
): SkillLibrarySnapshot {
  const resultError = skillLibraryCreateResultValidationError(result);
  if (resultError) throw new AppError('VALIDATION_ERROR', resultError);
  if (result.catalogRevision !== snapshot.catalogRevision + 1) {
    throw new AppError('VALIDATION_ERROR', 'Skill create result catalog revision is inconsistent');
  }
  if (snapshot.skills.some((skill) => (
    skill.id === result.skill.id
    || normalizeSkillLibraryQuery(skill.name) === normalizeSkillLibraryQuery(result.skill.name)
  ))) {
    throw new AppError('VALIDATION_ERROR', 'Skill create result duplicates the current library');
  }
  const next: SkillLibrarySnapshot = {
    catalogRevision: result.catalogRevision,
    capabilities: { ...snapshot.capabilities },
    skills: [...snapshot.skills.map(cloneSkillLibraryItem), cloneSkillLibraryItem(result.skill)]
      .sort((left, right) => left.sortOrder - right.sortOrder),
  };
  const error = skillLibrarySnapshotValidationError(next);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  return next;
}

export function mergeSkillLibraryValidationResult(
  snapshot: SkillLibrarySnapshot,
  result: SkillLibraryValidationResult,
): SkillLibrarySnapshot {
  const resultError = skillLibraryValidationResultValidationError(result);
  if (resultError) throw new AppError('VALIDATION_ERROR', resultError);
  if (result.catalogRevision !== snapshot.catalogRevision) {
    throw new AppError('VALIDATION_ERROR', 'Skill validation changed catalog membership');
  }
  const current = snapshot.skills.find((skill) => skill.id === result.skill.id);
  if (!current) throw new AppError('VALIDATION_ERROR', 'Validated Skill is not in the library');
  if (result.skill.revision !== current.revision + 1 || !validationMetadataEqual(current, result.skill)) {
    throw new AppError('VALIDATION_ERROR', 'Skill validation result transition is inconsistent');
  }
  const next: SkillLibrarySnapshot = {
    ...cloneSkillLibrarySnapshot(snapshot),
    skills: snapshot.skills.map((skill) => (
      skill.id === result.skill.id ? cloneSkillLibraryItem(result.skill) : cloneSkillLibraryItem(skill)
    )),
  };
  const error = skillLibrarySnapshotValidationError(next);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  return next;
}

export function mergeSkillLibraryDeleteResult(
  snapshot: SkillLibrarySnapshot,
  result: SkillLibraryDeleteResult,
): SkillLibrarySnapshot {
  const resultError = skillLibraryDeleteResultValidationError(result);
  if (resultError) throw new AppError('VALIDATION_ERROR', resultError);
  if (result.catalogRevision !== snapshot.catalogRevision + 1) {
    throw new AppError('VALIDATION_ERROR', 'Skill delete result catalog revision is inconsistent');
  }
  const current = snapshot.skills.find((skill) => skill.id === result.removedSkillId);
  if (!current || current.revision !== result.removedSkillRevision) {
    throw new AppError('VALIDATION_ERROR', 'Skill delete result target is stale or missing');
  }
  const next: SkillLibrarySnapshot = {
    catalogRevision: result.catalogRevision,
    capabilities: { ...snapshot.capabilities },
    skills: snapshot.skills
      .filter((skill) => skill.id !== result.removedSkillId)
      .map(cloneSkillLibraryItem),
  };
  const error = skillLibrarySnapshotValidationError(next);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  return next;
}

export function skillLibraryCreateInputValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Skill create input must be an object';
  if (value.action !== 'create') return 'Skill create action is invalid';
  return positiveRevisionError(value.expectedCatalogRevision, 'Expected Skill catalog revision')
    ?? skillIdValidationError(value.id)
    ?? frontmatterScalarError(value.name, SKILL_LIBRARY_NAME_MAX_LENGTH, 'Skill name')
    ?? frontmatterScalarError(value.description, SKILL_LIBRARY_DESCRIPTION_MAX_LENGTH, 'Skill description')
    ?? frontmatterScalarError(value.version, SKILL_LIBRARY_VERSION_MAX_LENGTH, 'Skill version')
    ?? skillVersionValidationError(value.version)
    ?? tagsValidationError(value.tags)
    ?? markdownValidationError(value.markdown);
}

export function skillLibraryCreateResultValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Skill create result must be an object';
  const shapeError = positiveRevisionError(value.catalogRevision, 'Skill catalog revision')
    ?? skillLibraryItemValidationError(value.skill)
    ?? skillLibraryPreviewValidationError(value.preview);
  if (shapeError) return shapeError;
  const skill = value.skill as SkillLibraryItem;
  const preview = value.preview as SkillLibraryPreview;
  if (
    skill.source !== 'local'
    || skill.enablementPolicy !== 'user-controlled'
    || skill.enabled
    || skill.revision !== 1
  ) return 'Created Skill state is invalid';
  return previewCorrespondenceError(skill, preview);
}

export function skillLibraryValidationInputValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Skill validation input must be an object';
  if (value.action !== 'validate') return 'Skill validation action is invalid';
  return skillIdValidationError(value.skillId)
    ?? positiveRevisionError(value.expectedSkillRevision, 'Expected Skill revision');
}

export function skillValidationReportValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Skill validation report must be an object';
  const shapeError = skillIdValidationError(value.skillId)
    ?? positiveRevisionError(value.skillRevision, 'Validated Skill revision')
    ?? enumError(value.status, SKILL_VALIDATION_STATUSES, 'Skill validation status')
    ?? timestampError(value.checkedAt, 'Skill validation checkedAt');
  if (shapeError) return shapeError;
  if (!Array.isArray(value.diagnostics) || value.diagnostics.length > SKILL_VALIDATION_MAX_DIAGNOSTICS) {
    return 'Skill validation diagnostics must be a bounded array';
  }
  for (const diagnostic of value.diagnostics) {
    if (!isRecord(diagnostic)) return 'Skill validation diagnostic must be an object';
    const error = enumError(diagnostic.severity, SKILL_VALIDATION_SEVERITIES, 'Skill validation severity')
      ?? enumError(diagnostic.code, SKILL_VALIDATION_DIAGNOSTIC_CODES, 'Skill validation diagnostic code')
      ?? canonicalTextError(diagnostic.message, SKILL_VALIDATION_MESSAGE_MAX_LENGTH, 'Skill validation message');
    if (error) return error;
  }
  const diagnostics = value.diagnostics as SkillValidationDiagnostic[];
  const hasError = diagnostics.some((diagnostic) => diagnostic.severity === 'error');
  if (value.status === 'valid' && diagnostics.length > 0) return 'Valid Skill report cannot contain diagnostics';
  if (value.status === 'warning' && (diagnostics.length === 0 || hasError)) {
    return 'Warning Skill report requires warning diagnostics only';
  }
  if (value.status === 'invalid' && !hasError) return 'Invalid Skill report requires an error diagnostic';
  return null;
}

export function skillLibraryValidationResultValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Skill validation result must be an object';
  const shapeError = positiveRevisionError(value.catalogRevision, 'Skill catalog revision')
    ?? skillLibraryItemValidationError(value.skill)
    ?? skillLibraryPreviewValidationError(value.preview)
    ?? skillValidationReportValidationError(value.report);
  if (shapeError) return shapeError;
  const skill = value.skill as SkillLibraryItem;
  const preview = value.preview as SkillLibraryPreview;
  const report = value.report as SkillValidationReport;
  const correspondence = previewCorrespondenceError(skill, preview);
  if (correspondence) return correspondence;
  if (
    report.skillId !== skill.id
    || report.skillRevision !== skill.revision
    || report.checkedAt !== skill.checkedAt
    || healthForValidationStatus(report.status) !== skill.health
  ) return 'Skill validation report does not correspond to the validated Skill';
  if (report.status === 'invalid' && skill.enablementPolicy === 'user-controlled' && skill.enabled) {
    return 'Invalid validated Skill must be disabled';
  }
  return null;
}

export function skillLibraryPackageInputValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Skill package input must be an object';
  if (value.action !== 'package') return 'Skill package action is invalid';
  return skillIdValidationError(value.skillId)
    ?? positiveRevisionError(value.expectedSkillRevision, 'Expected Skill revision')
    ?? positiveRevisionError(value.expectedPreviewRevision, 'Expected Skill preview revision');
}

export function skillPackageArtifactValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Skill package artifact must be an object';
  return skillIdValidationError(value.artifactId)
    ?? skillIdValidationError(value.skillId)
    ?? positiveRevisionError(value.skillRevision, 'Packaged Skill revision')
    ?? positiveRevisionError(value.previewRevision, 'Packaged Skill preview revision')
    ?? canonicalTextError(value.name, SKILL_PACKAGE_NAME_MAX_LENGTH, 'Skill package name')
    ?? enumError(value.format, SKILL_PACKAGE_FORMATS, 'Skill package format')
    ?? (Number.isInteger(value.entryCount) && (value.entryCount as number) > 0
      ? null
      : 'Skill package entry count must be positive')
    ?? (Number.isInteger(value.byteCount) && (value.byteCount as number) > 0
      ? null
      : 'Skill package byte count must be positive')
    ?? canonicalTextError(value.checksum, SKILL_PACKAGE_CHECKSUM_MAX_LENGTH, 'Skill package checksum')
    ?? timestampError(value.createdAt, 'Skill package createdAt');
}

export function skillLibraryDeleteInputValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Skill delete input must be an object';
  if (value.action !== 'delete') return 'Skill delete action is invalid';
  return skillIdValidationError(value.skillId)
    ?? positiveRevisionError(value.expectedCatalogRevision, 'Expected Skill catalog revision')
    ?? positiveRevisionError(value.expectedSkillRevision, 'Expected Skill revision');
}

export function skillLibraryDeleteResultValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Skill delete result must be an object';
  return positiveRevisionError(value.catalogRevision, 'Skill catalog revision')
    ?? skillIdValidationError(value.removedSkillId)
    ?? positiveRevisionError(value.removedSkillRevision, 'Removed Skill revision');
}

export function healthForValidationStatus(status: SkillValidationStatus): SkillLibraryHealth {
  switch (status) {
    case 'valid': return 'ready';
    case 'warning': return 'needs-attention';
    case 'invalid': return 'invalid';
    default: return assertNever(status);
  }
}

function validationMetadataEqual(current: SkillLibraryItem, next: SkillLibraryItem): boolean {
  return current.id === next.id
    && current.sortOrder === next.sortOrder
    && current.name === next.name
    && current.description === next.description
    && current.version === next.version
    && current.source === next.source
    && current.enablementPolicy === next.enablementPolicy
    && current.installedAt === next.installedAt
    && current.tags.length === next.tags.length
    && current.tags.every((tag, index) => tag === next.tags[index])
    && Date.parse(next.updatedAt) >= Date.parse(current.updatedAt)
    && Date.parse(next.checkedAt) >= Date.parse(current.checkedAt);
}

function previewCorrespondenceError(skill: SkillLibraryItem, preview: SkillLibraryPreview): string | null {
  return preview.skillId === skill.id
    && preview.skillRevision === skill.revision
    && preview.name === skill.name
    && preview.description === skill.description
    && preview.version === skill.version
    ? null
    : 'Skill preview does not correspond to the Skill';
}

function skillIdValidationError(value: unknown): string | null {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= SKILL_LIBRARY_ID_MAX_LENGTH
    && value === value.trim()
    && /^[a-z0-9]+(?:[._:-][a-z0-9]+)*$/.test(value)
    ? null
    : 'Skill ID is invalid';
}

function skillVersionValidationError(value: unknown): string | null {
  return canonicalText(value, SKILL_LIBRARY_VERSION_MAX_LENGTH)
    && /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(value)
    ? null
    : 'Skill version must use a bounded semantic version';
}

function tagsValidationError(value: unknown): string | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > SKILL_LIBRARY_MAX_TAGS) {
    return 'Skill tags must be a non-empty bounded array';
  }
  const normalized = new Set<string>();
  for (const tag of value) {
    const scalarError = frontmatterScalarError(tag, SKILL_LIBRARY_TAG_MAX_LENGTH, 'Skill tag');
    if (scalarError || typeof tag !== 'string' || tag.includes(',')) return 'Skill tag is invalid';
    const key = normalizeSkillLibraryQuery(tag);
    if (normalized.has(key)) return `Duplicate Skill tag: ${String(tag)}`;
    normalized.add(key);
  }
  return null;
}

function markdownValidationError(value: unknown): string | null {
  return typeof value === 'string'
    && value.length >= SKILL_AUTHORING_MARKDOWN_MIN_LENGTH
    && value.length <= SKILL_LIBRARY_PREVIEW_MAX_LENGTH
    && value === value.trim()
    && !value.includes('\0')
    ? null
    : 'Skill Markdown is required, trimmed, and bounded';
}

function frontmatterScalarError(value: unknown, maximumLength: number, label: string): string | null {
  const textError = canonicalTextError(value, maximumLength, label);
  if (textError) return textError;
  if (typeof value !== 'string') return label + ' contains unsupported frontmatter characters';
  return value.includes('\0')
    || value.includes('\n')
    || value.includes('\r')
    || value.includes('"')
    || value.includes('\\')
    ? label + ' contains unsupported frontmatter characters'
    : null;
}

function canonicalTextError(value: unknown, maximumLength: number, label: string): string | null {
  return canonicalText(value, maximumLength) ? null : `${label} is required, trimmed, and bounded`;
}

function canonicalText(value: unknown, maximumLength: number): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= maximumLength
    && value === value.trim();
}

function positiveRevisionError(value: unknown, label: string): string | null {
  return Number.isInteger(value) && (value as number) > 0 ? null : `${label} must be positive`;
}

function timestampError(value: unknown, label: string): string | null {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? null : `${label} is invalid`;
}

function enumError<T extends readonly string[]>(
  value: unknown,
  values: T,
  label: string,
): string | null {
  return typeof value === 'string' && values.includes(value as T[number]) ? null : `${label} is invalid`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertNever(value: never): never {
  throw new AppError('VALIDATION_ERROR', `Unhandled Skill authoring value: ${String(value)}`);
}
