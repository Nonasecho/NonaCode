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

/**
 * Mock 场景快照：全部 authoring/preview/import/Stage 面板均以模拟方式可用。
 */
export interface MockSkillLibraryCapabilities {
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

/**
 * Tauri 快照（Task 2.3.3）：应用自有目录读写 + config 持久化状态。
 * StageWorkflow 仍是 Mock-only，因此 stageBinding 保持不可用。
 */
export interface TauriSkillLibraryCapabilities {
  adapter: 'tauri';
  persistence: 'config';
  enablement: 'persisted';
  preview: 'filesystem';
  import: 'filesystem';
  filesystemAccess: 'app-owned-read-write';
  packageExecution: 'disabled';
  networkAccess: 'disabled';
  authoring: 'filesystem';
  validation: 'filesystem';
  packaging: 'filesystem-artifact';
  stageBinding: 'unavailable';
  scope: 'application';
}

export type SkillLibraryCapabilities =
  | MockSkillLibraryCapabilities
  | TauriSkillLibraryCapabilities;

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

export const skillLibraryCapabilities: MockSkillLibraryCapabilities = {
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

export const skillLibraryTauriCapabilities: TauriSkillLibraryCapabilities = {
  adapter: 'tauri',
  persistence: 'config',
  enablement: 'persisted',
  preview: 'filesystem',
  import: 'filesystem',
  filesystemAccess: 'app-owned-read-write',
  packageExecution: 'disabled',
  networkAccess: 'disabled',
  authoring: 'filesystem',
  validation: 'filesystem',
  packaging: 'filesystem-artifact',
  stageBinding: 'unavailable',
  scope: 'application',
};

/**
 * 受支持的能力组合白名单
 *
 * 校验按“完整组合”进行，而不是逐字段取并集：混搭字段（例如 Tauri adapter 配
 * Mock authoring）不属于任何已实现的实现方式，必须被拒绝。
 */
export const SKILL_LIBRARY_SUPPORTED_CAPABILITIES = [
  skillLibraryCapabilities,
  skillLibraryTauriCapabilities,
] as const satisfies readonly SkillLibraryCapabilities[];

export const SKILL_LIBRARY_CAPABILITY_FIELDS = [
  'adapter',
  'persistence',
  'enablement',
  'preview',
  'import',
  'filesystemAccess',
  'packageExecution',
  'networkAccess',
  'authoring',
  'validation',
  'packaging',
  'stageBinding',
  'scope',
] as const satisfies readonly (keyof SkillLibraryCapabilities)[];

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

/**
 * UI 只读能力投影
 *
 * 每个面板对应一个 capability 字段；能力为 'unavailable' 时对应入口必须不可达，
 * 而不是渲染后再依赖服务端拒绝。
 */
export interface SkillLibrarySurfaceCapabilities {
  preview: boolean;
  import: boolean;
  authoring: boolean;
  validation: boolean;
  packaging: boolean;
  stageBinding: boolean;
  persistedEnablement: boolean;
}

export function skillLibrarySurfaceCapabilities(
  capabilities: SkillLibraryCapabilities | null,
): SkillLibrarySurfaceCapabilities {
  return {
    preview: capabilities !== null && capabilities.preview !== 'unavailable' as string,
    import: capabilities !== null && capabilities.import !== 'unavailable' as string,
    authoring: capabilities !== null,
    validation: capabilities !== null,
    packaging: capabilities !== null,
    stageBinding: capabilities !== null && capabilities.stageBinding !== 'unavailable',
    persistedEnablement: capabilities?.enablement === 'persisted',
  };
}

export interface SkillLibraryPackagingPresentation {
  actionLabel: string;
  actionTitle: string;
  description: string;
}

export function skillLibraryPackagingPresentation(
  capabilities: SkillLibraryCapabilities,
): SkillLibraryPackagingPresentation {
  const packaging = capabilities.packaging;
  switch (packaging) {
    case 'simulated-artifact':
      return {
        actionLabel: '生成模拟包',
        actionTitle: '生成模拟包 artifact',
        description: '主动验证会更新当前 Skill 健康记录；打包只生成会话内的模拟 artifact。',
      };
    case 'filesystem-artifact':
      return {
        actionLabel: '生成本地包',
        actionTitle: '生成持久化本地 artifact',
        description: '主动验证会更新当前 Skill 健康记录；打包会生成应用自有位置持久化的本地 artifact。',
      };
    default:
      return assertNever(packaging);
  }
}

export function skillLibraryAdapterLabel(capabilities: SkillLibraryCapabilities): string {
  switch (capabilities.adapter) {
    case 'mock-scenario': return 'Mock';
    case 'tauri': return '本地目录';
    default: return assertNever(capabilities);
  }
}

export function skillLibraryPersistenceLabel(capabilities: SkillLibraryCapabilities): string {
  switch (capabilities.persistence) {
    case 'session-only': return '会话内';
    case 'config': return '已持久化';
    default: return assertNever(capabilities);
  }
}

export function skillLibraryScopeDescription(capabilities: SkillLibraryCapabilities): string {
  switch (capabilities.adapter) {
    case 'mock-scenario':
      return '应用级 Skill 库。文件系统、网络与包执行均未启用；健康状态来自已存储记录。';
    case 'tauri':
      return '应用级 Skill 库，作者、验证、导入和打包均在应用自有本地目录中持久处理。网络与包执行未启用，artifact 位置不会公开。';
    default:
      return assertNever(capabilities);
  }
}

export function skillLibraryEmptyDescription(capabilities: SkillLibraryCapabilities): string {
  switch (capabilities.adapter) {
    case 'mock-scenario':
      return '当前 Mock 场景没有已登记的 Skill。';
    case 'tauri':
      return '应用自有 Skill 目录中还没有可用的 Skill。可创建新的 Skill 或从目录导入。';
    default:
      return assertNever(capabilities);
  }
}

export function cloneSkillLibraryItem(skill: SkillLibraryItem): SkillLibraryItem {
  return { ...skill, tags: [...skill.tags] };
}

export function cloneSkillLibrarySnapshot(snapshot: SkillLibrarySnapshot): SkillLibrarySnapshot {
  return {
    catalogRevision: snapshot.catalogRevision,
    capabilities: cloneSkillLibraryCapabilities(snapshot.capabilities),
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
    capabilities: cloneSkillLibraryCapabilities(snapshot.capabilities),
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
  return skillLibraryCapabilitiesMatch(value) !== null;
}

/**
 * 返回与载荷完全一致的受支持组合；没有任何组合完全匹配时返回 null。
 */
export function skillLibraryCapabilitiesMatch(value: unknown): SkillLibraryCapabilities | null {
  if (!isRecord(value)) return null;
  return SKILL_LIBRARY_SUPPORTED_CAPABILITIES.find((candidate) => (
    SKILL_LIBRARY_CAPABILITY_FIELDS.every((field) => value[field] === candidate[field])
  )) ?? null;
}

export function cloneSkillLibraryCapabilities(
  capabilities: SkillLibraryCapabilities,
): SkillLibraryCapabilities {
  return { ...capabilities };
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
