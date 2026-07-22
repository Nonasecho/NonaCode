import { AppError } from '../shared/types';

export const SKILL_LIBRARY_SOURCES = ['builtin', 'local', 'imported', 'clawhub'] as const;
export type SkillLibrarySource = (typeof SKILL_LIBRARY_SOURCES)[number];

export const SKILL_LIBRARY_HEALTHS = ['ready', 'needs-attention', 'invalid'] as const;
export type SkillLibraryHealth = (typeof SKILL_LIBRARY_HEALTHS)[number];

export const SKILL_LIBRARY_ENABLEMENT_POLICIES = ['always-on', 'user-controlled'] as const;
export type SkillLibraryEnablementPolicy = (typeof SKILL_LIBRARY_ENABLEMENT_POLICIES)[number];

export const SKILL_LIBRARY_ENABLEMENT_ACTIONS = ['enable', 'disable'] as const;
export type SkillLibraryEnablementAction = (typeof SKILL_LIBRARY_ENABLEMENT_ACTIONS)[number];

export type SkillLibrarySourceFilter = 'all' | SkillLibrarySource;
export type SkillLibraryEnablementFilter = 'all' | 'enabled' | 'disabled' | 'always-on';
export type SkillLibraryHealthFilter = 'all' | SkillLibraryHealth;

export const SKILL_LIBRARY_ID_MAX_LENGTH = 96;
export const SKILL_LIBRARY_NAME_MAX_LENGTH = 120;
export const SKILL_LIBRARY_DESCRIPTION_MAX_LENGTH = 600;
export const SKILL_LIBRARY_VERSION_MAX_LENGTH = 48;
export const SKILL_LIBRARY_TAG_MAX_LENGTH = 60;
export const SKILL_LIBRARY_HEALTH_DETAIL_MAX_LENGTH = 500;
export const SKILL_LIBRARY_PREVIEW_MAX_LENGTH = 24_000;
export const SKILL_LIBRARY_IMPORT_PATH_MAX_LENGTH = 1_024;
export const SKILL_LIBRARY_QUERY_MAX_LENGTH = 200;
export const SKILL_LIBRARY_MAX_SKILLS = 100;
export const SKILL_LIBRARY_MAX_TAGS = 12;

export interface SkillLibraryCapabilities {
  adapter: 'mock-scenario';
  persistence: 'session-only';
  enablement: 'simulated';
  preview: 'fixture';
  import: 'simulated';
  filesystemAccess: 'disabled';
  packageExecution: 'disabled';
  networkAccess: 'disabled';
  authoring: 'simulated';
  validation: 'simulated';
  packaging: 'simulated-artifact';
  stageBinding: 'workspace-simulated';
  scope: 'application';
}

export interface SkillLibraryItem {
  id: string;
  revision: number;
  sortOrder: number;
  name: string;
  description: string;
  version: string;
  source: SkillLibrarySource;
  enablementPolicy: SkillLibraryEnablementPolicy;
  enabled: boolean;
  health: SkillLibraryHealth;
  healthDetail: string | null;
  tags: string[];
  installedAt: string;
  updatedAt: string;
  checkedAt: string;
}

export interface SkillLibrarySnapshot {
  catalogRevision: number;
  capabilities: SkillLibraryCapabilities;
  skills: SkillLibraryItem[];
}

export interface SkillLibraryPreview {
  skillId: string;
  skillRevision: number;
  name: string;
  description: string;
  version: string;
  markdown: string | null;
}

export interface SkillLibraryEnablementInput {
  action: SkillLibraryEnablementAction;
  skillId: string;
  expectedSkillRevision: number;
}

export interface SkillLibraryEnablementResult {
  action: SkillLibraryEnablementAction;
  catalogRevision: number;
  skill: SkillLibraryItem;
}

export interface SkillLibraryPreviewInput {
  skillId: string;
  expectedSkillRevision: number;
}

export interface SkillLibraryImportInput {
  action: 'import';
  expectedCatalogRevision: number;
  sourcePath: string;
}

export interface SkillLibraryImportResult {
  catalogRevision: number;
  skill: SkillLibraryItem;
}

export interface SkillLibraryFilterOption<T extends string> {
  value: T;
  label: string;
}

export const SKILL_LIBRARY_SOURCE_FILTER_OPTIONS: readonly SkillLibraryFilterOption<SkillLibrarySourceFilter>[] = [
  { value: 'all', label: '全部来源' },
  { value: 'builtin', label: '内置' },
  { value: 'local', label: '本地' },
  { value: 'imported', label: '已导入' },
  { value: 'clawhub', label: 'ClawHub' },
];

export const SKILL_LIBRARY_ENABLEMENT_FILTER_OPTIONS: readonly SkillLibraryFilterOption<SkillLibraryEnablementFilter>[] = [
  { value: 'all', label: '全部启用状态' },
  { value: 'enabled', label: '已启用' },
  { value: 'disabled', label: '已停用' },
  { value: 'always-on', label: '始终启用' },
];

export const SKILL_LIBRARY_HEALTH_FILTER_OPTIONS: readonly SkillLibraryFilterOption<SkillLibraryHealthFilter>[] = [
  { value: 'all', label: '全部健康状态' },
  { value: 'ready', label: '可用' },
  { value: 'needs-attention', label: '需要关注' },
  { value: 'invalid', label: '无效' },
];

export const skillLibraryCapabilities: SkillLibraryCapabilities = {
  adapter: 'mock-scenario',
  persistence: 'session-only',
  enablement: 'simulated',
  preview: 'fixture',
  import: 'simulated',
  filesystemAccess: 'disabled',
  packageExecution: 'disabled',
  networkAccess: 'disabled',
  authoring: 'simulated',
  validation: 'simulated',
  packaging: 'simulated-artifact',
  stageBinding: 'workspace-simulated',
  scope: 'application',
};

export function createSkillLibraryEnablementInput(
  action: SkillLibraryEnablementAction,
  skillId: string,
  expectedSkillRevision: number,
): SkillLibraryEnablementInput {
  const input: SkillLibraryEnablementInput = { action, skillId, expectedSkillRevision };
  const error = skillLibraryEnablementInputValidationError(input);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  return { ...input };
}

export function createSkillLibraryPreviewInput(
  skillId: string,
  expectedSkillRevision: number,
): SkillLibraryPreviewInput {
  const input: SkillLibraryPreviewInput = { skillId, expectedSkillRevision };
  const error = skillLibraryPreviewInputValidationError(input);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  return { ...input };
}

export function createSkillLibraryImportInput(
  sourcePath: string,
  expectedCatalogRevision: number,
): SkillLibraryImportInput {
  const input: SkillLibraryImportInput = {
    action: 'import',
    expectedCatalogRevision,
    sourcePath,
  };
  const error = skillLibraryImportInputValidationError(input);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  return { ...input };
}

export function normalizeSkillLibraryQuery(value: string): string {
  return value.trim().toLocaleLowerCase('en-US');
}

export function skillLibraryItemMatchesFilters(
  skill: SkillLibraryItem,
  query: string,
  source: SkillLibrarySourceFilter,
  enablement: SkillLibraryEnablementFilter,
  health: SkillLibraryHealthFilter,
): boolean {
  const normalizedQuery = normalizeSkillLibraryQuery(query);
  const queryMatches = !normalizedQuery || [skill.name, skill.description, skill.version, ...skill.tags]
    .some((value) => normalizeSkillLibraryQuery(value).includes(normalizedQuery));
  const sourceMatches = source === 'all' || skill.source === source;
  const enablementMatches = enablement === 'all'
    || (enablement === 'always-on'
      ? skill.enablementPolicy === 'always-on'
      : skill.enabled === (enablement === 'enabled'));
  const healthMatches = health === 'all' || skill.health === health;
  return queryMatches && sourceMatches && enablementMatches && healthMatches;
}

export function skillLibrarySourceLabel(source: SkillLibrarySource): string {
  switch (source) {
    case 'builtin': return '内置';
    case 'local': return '本地';
    case 'imported': return '已导入';
    case 'clawhub': return 'ClawHub';
    default: return assertNever(source);
  }
}

export function skillLibraryHealthLabel(health: SkillLibraryHealth): string {
  switch (health) {
    case 'ready': return '可用';
    case 'needs-attention': return '需要关注';
    case 'invalid': return '无效';
    default: return assertNever(health);
  }
}

export function skillLibraryEnablementLabel(skill: SkillLibraryItem): string {
  if (skill.enablementPolicy === 'always-on') return '始终启用';
  return skill.enabled ? '已启用' : '已停用';
}

export function cloneSkillLibraryItem(skill: SkillLibraryItem): SkillLibraryItem {
  return { ...skill, tags: [...skill.tags] };
}

export function cloneSkillLibrarySnapshot(snapshot: SkillLibrarySnapshot): SkillLibrarySnapshot {
  return {
    catalogRevision: snapshot.catalogRevision,
    capabilities: { ...snapshot.capabilities },
    skills: snapshot.skills.map(cloneSkillLibraryItem),
  };
}

export function cloneSkillLibraryPreview(preview: SkillLibraryPreview): SkillLibraryPreview {
  return { ...preview };
}

export function cloneSkillLibraryEnablementInput(
  input: SkillLibraryEnablementInput,
): SkillLibraryEnablementInput {
  return { ...input };
}

export function cloneSkillLibraryEnablementResult(
  result: SkillLibraryEnablementResult,
): SkillLibraryEnablementResult {
  return {
    action: result.action,
    catalogRevision: result.catalogRevision,
    skill: cloneSkillLibraryItem(result.skill),
  };
}

export function cloneSkillLibraryPreviewInput(input: SkillLibraryPreviewInput): SkillLibraryPreviewInput {
  return { ...input };
}

export function cloneSkillLibraryImportInput(input: SkillLibraryImportInput): SkillLibraryImportInput {
  return { ...input };
}

export function cloneSkillLibraryImportResult(result: SkillLibraryImportResult): SkillLibraryImportResult {
  return {
    catalogRevision: result.catalogRevision,
    skill: cloneSkillLibraryItem(result.skill),
  };
}

export function mergeSkillLibraryEnablementResult(
  snapshot: SkillLibrarySnapshot,
  result: SkillLibraryEnablementResult,
): SkillLibrarySnapshot {
  const resultError = skillLibraryEnablementResultValidationError(result);
  if (resultError) throw new AppError('VALIDATION_ERROR', resultError);
  if (result.catalogRevision !== snapshot.catalogRevision) {
    throw new AppError('VALIDATION_ERROR', 'Skill library catalog changed during enablement');
  }
  const currentSkill = snapshot.skills.find((skill) => skill.id === result.skill.id);
  if (!currentSkill) {
    throw new AppError('VALIDATION_ERROR', 'Skill enablement result target is not in the library');
  }
  if (result.skill.revision !== currentSkill.revision + 1
    || result.skill.enabled !== (result.action === 'enable')
    || currentSkill.enabled === result.skill.enabled) {
    throw new AppError('VALIDATION_ERROR', 'Skill enablement result transition is inconsistent');
  }
  if (!skillLibraryEnablementMetadataEqual(currentSkill, result.skill)
    || Date.parse(result.skill.updatedAt) < Date.parse(currentSkill.updatedAt)) {
    throw new AppError('VALIDATION_ERROR', 'Skill enablement result changed immutable metadata');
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

function skillLibraryEnablementMetadataEqual(
  current: SkillLibraryItem,
  result: SkillLibraryItem,
): boolean {
  return current.id === result.id
    && current.sortOrder === result.sortOrder
    && current.name === result.name
    && current.description === result.description
    && current.version === result.version
    && current.source === result.source
    && current.enablementPolicy === result.enablementPolicy
    && current.health === result.health
    && current.healthDetail === result.healthDetail
    && current.installedAt === result.installedAt
    && current.checkedAt === result.checkedAt
    && current.tags.length === result.tags.length
    && current.tags.every((tag, index) => tag === result.tags[index]);
}

export function mergeSkillLibraryImportResult(
  snapshot: SkillLibrarySnapshot,
  result: SkillLibraryImportResult,
): SkillLibrarySnapshot {
  const resultError = skillLibraryImportResultValidationError(result);
  if (resultError) throw new AppError('VALIDATION_ERROR', resultError);
  if (result.catalogRevision !== snapshot.catalogRevision + 1) {
    throw new AppError('VALIDATION_ERROR', 'Skill import result revision is inconsistent');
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

export function skillLibrarySnapshotValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Skill library snapshot must be an object';
  if (!isPositiveInteger(value.catalogRevision)) return 'Skill library catalog revision must be positive';
  if (!skillLibraryCapabilitiesEqual(value.capabilities)) return 'Skill library capabilities are invalid';
  if (!Array.isArray(value.skills) || value.skills.length > SKILL_LIBRARY_MAX_SKILLS) {
    return 'Skill library items must be a bounded array';
  }
  const ids = new Set<string>();
  const names = new Set<string>();
  const orders = new Set<number>();
  let previousOrder = 0;
  for (const candidate of value.skills) {
    const error = skillLibraryItemValidationError(candidate);
    if (error) return error;
    const skill = candidate as SkillLibraryItem;
    const normalizedName = normalizeSkillLibraryQuery(skill.name);
    if (ids.has(skill.id)) return `Duplicate Skill ID: ${skill.id}`;
    if (names.has(normalizedName)) return `Duplicate Skill name: ${skill.name}`;
    if (orders.has(skill.sortOrder) || skill.sortOrder <= previousOrder) {
      return 'Skill library order is invalid';
    }
    ids.add(skill.id);
    names.add(normalizedName);
    orders.add(skill.sortOrder);
    previousOrder = skill.sortOrder;
  }
  return null;
}

export function skillLibraryItemValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Skill library item must be an object';
  const shapeError = skillLibraryIdValidationError(value.id, 'Skill ID')
    ?? (isPositiveInteger(value.revision) ? null : 'Skill revision must be positive')
    ?? (isPositiveInteger(value.sortOrder) ? null : 'Skill order must be positive')
    ?? (canonicalText(value.name, SKILL_LIBRARY_NAME_MAX_LENGTH)
      ? null
      : 'Skill name is required, trimmed, and bounded')
    ?? (canonicalText(value.description, SKILL_LIBRARY_DESCRIPTION_MAX_LENGTH)
      ? null
      : 'Skill description is required, trimmed, and bounded')
    ?? (canonicalText(value.version, SKILL_LIBRARY_VERSION_MAX_LENGTH)
      ? null
      : 'Skill version is required, trimmed, and bounded')
    ?? enumValidationError(value.source, SKILL_LIBRARY_SOURCES, 'Skill source')
    ?? enumValidationError(value.enablementPolicy, SKILL_LIBRARY_ENABLEMENT_POLICIES, 'Skill enablement policy')
    ?? (typeof value.enabled === 'boolean' ? null : 'Skill enabled state must be boolean')
    ?? enumValidationError(value.health, SKILL_LIBRARY_HEALTHS, 'Skill health')
    ?? nullableCanonicalTextError(value.healthDetail, SKILL_LIBRARY_HEALTH_DETAIL_MAX_LENGTH, 'Skill health detail')
    ?? stringArrayValidationError(value.tags, SKILL_LIBRARY_MAX_TAGS, SKILL_LIBRARY_TAG_MAX_LENGTH, 'Skill tag')
    ?? timestampValidationError(value.installedAt, 'Skill installedAt')
    ?? timestampValidationError(value.updatedAt, 'Skill updatedAt')
    ?? timestampValidationError(value.checkedAt, 'Skill checkedAt');
  if (shapeError) return shapeError;
  if (value.enablementPolicy === 'always-on' && value.enabled !== true) {
    return 'Always-on Skill must remain enabled';
  }
  if (value.health === 'invalid' && value.enabled !== false) {
    return 'Invalid Skill cannot be enabled';
  }
  if (value.health === 'ready' && value.healthDetail !== null) {
    return 'Ready Skill cannot have a health detail';
  }
  if (value.health !== 'ready' && value.healthDetail === null) {
    return 'Non-ready Skill requires a health detail';
  }
  const installedAt = Date.parse(value.installedAt as string);
  const updatedAt = Date.parse(value.updatedAt as string);
  const checkedAt = Date.parse(value.checkedAt as string);
  return updatedAt < installedAt || checkedAt < installedAt
    ? 'Skill timestamps are inconsistent'
    : null;
}

export function skillLibraryPreviewValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Skill preview must be an object';
  return skillLibraryIdValidationError(value.skillId, 'Skill preview ID')
    ?? (isPositiveInteger(value.skillRevision) ? null : 'Skill preview revision must be positive')
    ?? (canonicalText(value.name, SKILL_LIBRARY_NAME_MAX_LENGTH)
      ? null
      : 'Skill preview name is invalid')
    ?? (canonicalText(value.description, SKILL_LIBRARY_DESCRIPTION_MAX_LENGTH)
      ? null
      : 'Skill preview description is invalid')
    ?? (canonicalText(value.version, SKILL_LIBRARY_VERSION_MAX_LENGTH)
      ? null
      : 'Skill preview version is invalid')
    ?? nullablePreviewTextError(value.markdown);
}

export function skillLibraryEnablementInputValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Skill enablement input must be an object';
  return enumValidationError(value.action, SKILL_LIBRARY_ENABLEMENT_ACTIONS, 'Skill enablement action')
    ?? skillLibraryIdValidationError(value.skillId, 'Skill ID')
    ?? (isPositiveInteger(value.expectedSkillRevision)
      ? null
      : 'Expected Skill revision must be positive');
}

export function skillLibraryEnablementResultValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Skill enablement result must be an object';
  return enumValidationError(value.action, SKILL_LIBRARY_ENABLEMENT_ACTIONS, 'Skill enablement action')
    ?? (isPositiveInteger(value.catalogRevision) ? null : 'Skill catalog revision must be positive')
    ?? skillLibraryItemValidationError(value.skill);
}

export function skillLibraryPreviewInputValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Skill preview input must be an object';
  return skillLibraryIdValidationError(value.skillId, 'Skill ID')
    ?? (isPositiveInteger(value.expectedSkillRevision)
      ? null
      : 'Expected Skill revision must be positive');
}

export function skillLibraryImportInputValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Skill import input must be an object';
  if (value.action !== 'import') return 'Skill import action is invalid';
  if (!isPositiveInteger(value.expectedCatalogRevision)) {
    return 'Expected Skill catalog revision must be positive';
  }
  return typeof value.sourcePath === 'string'
    && value.sourcePath.length > 0
    && value.sourcePath.length <= SKILL_LIBRARY_IMPORT_PATH_MAX_LENGTH
    && value.sourcePath === value.sourcePath.trim()
    && !value.sourcePath.includes('\0')
    ? null
    : 'Skill import source is invalid';
}

export function skillLibraryImportResultValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Skill import result must be an object';
  return (isPositiveInteger(value.catalogRevision) ? null : 'Skill catalog revision must be positive')
    ?? skillLibraryItemValidationError(value.skill)
    ?? ((value.skill as SkillLibraryItem).source === 'imported'
      ? null
      : 'Imported Skill must have imported source');
}

function skillLibraryCapabilitiesEqual(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return value.adapter === skillLibraryCapabilities.adapter
    && value.persistence === skillLibraryCapabilities.persistence
    && value.enablement === skillLibraryCapabilities.enablement
    && value.preview === skillLibraryCapabilities.preview
    && value.import === skillLibraryCapabilities.import
    && value.filesystemAccess === skillLibraryCapabilities.filesystemAccess
    && value.packageExecution === skillLibraryCapabilities.packageExecution
    && value.networkAccess === skillLibraryCapabilities.networkAccess
    && value.authoring === skillLibraryCapabilities.authoring
    && value.validation === skillLibraryCapabilities.validation
    && value.packaging === skillLibraryCapabilities.packaging
    && value.stageBinding === skillLibraryCapabilities.stageBinding
    && value.scope === skillLibraryCapabilities.scope;
}

export function skillLibraryIdValidationError(value: unknown, label = 'Skill ID'): string | null {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= SKILL_LIBRARY_ID_MAX_LENGTH
    && value === value.trim()
    && /^[a-z0-9]+(?:[._:-][a-z0-9]+)*$/.test(value)
    ? null
    : `${label} is invalid`;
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
    const key = normalizeSkillLibraryQuery(item);
    if (normalized.has(key)) return `Duplicate ${label}: ${String(item)}`;
    normalized.add(key);
  }
  return null;
}

function timestampValidationError(value: unknown, label: string): string | null {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value))
    ? null
    : `${label} is invalid`;
}

function nullableCanonicalTextError(value: unknown, maximumLength: number, label: string): string | null {
  return value === null || canonicalText(value, maximumLength) ? null : `${label} is invalid`;
}

function nullablePreviewTextError(value: unknown): string | null {
  return value === null || (typeof value === 'string'
    && value.length > 0
    && value.length <= SKILL_LIBRARY_PREVIEW_MAX_LENGTH)
    ? null
    : 'Skill preview Markdown is invalid';
}

function enumValidationError<T extends readonly string[]>(
  value: unknown,
  values: T,
  label: string,
): string | null {
  return typeof value === 'string' && values.includes(value as T[number])
    ? null
    : `${label} is invalid`;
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
  throw new Error(`Unhandled Skill library value: ${String(value)}`);
}
