import type {
  SkillLibraryItem,
  SkillLibraryPreview,
  SkillLibrarySnapshot,
} from './skillLibrary';
import {
  cloneSkillLibraryItem,
  cloneSkillLibraryPreview,
  normalizeSkillLibraryQuery,
  skillLibraryItemValidationError,
  skillLibraryPreviewValidationError,
  skillLibrarySnapshotValidationError,
} from './skillLibrary';
import { AppError } from '../shared/types';

export const CLAW_HUB_SORTS = ['relevance', 'recent', 'downloads', 'name'] as const;
export type ClawHubSort = (typeof CLAW_HUB_SORTS)[number];

export const CLAW_HUB_INSTALL_STATUSES = [
  'not-installed',
  'installed',
  'update-available',
  'conflict',
  'protected-conflict',
] as const;
export type ClawHubInstallStatus = (typeof CLAW_HUB_INSTALL_STATUSES)[number];

export const CLAW_HUB_CONFLICT_POLICIES = ['fail', 'backup', 'overwrite'] as const;
export type ClawHubConflictPolicy = (typeof CLAW_HUB_CONFLICT_POLICIES)[number];

export const CLAW_HUB_MUTATION_ACTIONS = ['install', 'update'] as const;
export type ClawHubMutationAction = (typeof CLAW_HUB_MUTATION_ACTIONS)[number];

export const CLAW_HUB_MUTATION_OUTCOMES = ['installed', 'updated', 'replaced', 'blocked'] as const;
export type ClawHubMutationOutcome = (typeof CLAW_HUB_MUTATION_OUTCOMES)[number];

export const CLAW_HUB_CONFLICT_RESOLUTIONS = [
  'none',
  'backup-recorded',
  'overwrite-confirmed',
  'conflict-blocked',
  'protected-blocked',
] as const;
export type ClawHubConflictResolution = (typeof CLAW_HUB_CONFLICT_RESOLUTIONS)[number];

export const CLAW_HUB_ID_MAX_LENGTH = 96;
export const CLAW_HUB_SLUG_MAX_LENGTH = 96;
export const CLAW_HUB_QUERY_MAX_LENGTH = 200;
export const CLAW_HUB_NAME_MAX_LENGTH = 120;
export const CLAW_HUB_PUBLISHER_MAX_LENGTH = 120;
export const CLAW_HUB_SUMMARY_MAX_LENGTH = 500;
export const CLAW_HUB_DESCRIPTION_MAX_LENGTH = 4_000;
export const CLAW_HUB_MARKDOWN_MAX_LENGTH = 24_000;
export const CLAW_HUB_TAG_MAX_LENGTH = 60;
export const CLAW_HUB_VERSION_MAX_LENGTH = 48;
export const CLAW_HUB_CONFLICT_REASON_MAX_LENGTH = 500;
export const CLAW_HUB_MAX_ENTRIES = 100;
export const CLAW_HUB_MAX_TAGS = 12;
export const CLAW_HUB_MAX_VERSIONS = 20;

/**
 * Mock 场景能力投影：fixture 目录、会话内状态、全部安装/冲突语义模拟。
 */
export interface MockClawHubCapabilities {
  adapter: 'mock-scenario';
  catalog: 'fixture';
  detail: 'fixture';
  installation: 'simulated';
  update: 'simulated';
  conflictResolution: 'simulated';
  librarySync: 'canonical-skill-library';
  persistence: 'session-only';
  networkAccess: 'disabled';
  filesystemAccess: 'disabled';
  packageExecution: 'disabled';
  pagination: 'bounded-truncated';
  scope: 'application';
}

/**
 * Tauri 真实路由的能力投影（Task 8.3.1）：config DB 持久化目录缓存、
 * fixture 详情、模拟安装/更新/冲突处理，mutation 同步到 canonical
 * SkillLibrary（config DB + 应用自有目录）。与 Rust
 * `claw_hub::store::capabilities()` 一致，由 `TauriClawHubService.getCapabilities()`
 * 同步返回。网络、文件系统与包执行保持禁用。
 */
export interface TauriClawHubCapabilities {
  adapter: 'tauri';
  catalog: 'config';
  detail: 'fixture';
  installation: 'simulated';
  update: 'simulated';
  conflictResolution: 'simulated';
  librarySync: 'canonical-skill-library';
  persistence: 'config';
  networkAccess: 'disabled';
  filesystemAccess: 'disabled';
  packageExecution: 'disabled';
  pagination: 'bounded-truncated';
  scope: 'application';
}

export type ClawHubCapabilities = MockClawHubCapabilities | TauriClawHubCapabilities;

export interface ClawHubCatalogEntry {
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

export interface ClawHubCatalogState {
  revision: number;
  entries: ClawHubCatalogEntry[];
}

export interface ClawHubDetailContent {
  entryId: string;
  description: string;
  markdown: string;
}

export interface ClawHubEntryProjection extends ClawHubCatalogEntry {
  installStatus: ClawHubInstallStatus;
  installedSkillId: string | null;
  installedSkillRevision: number | null;
  installedVersion: string | null;
  conflictReason: string | null;
}

export interface ClawHubBrowseInput {
  query: string;
  sort: ClawHubSort;
}

export interface ClawHubBrowseResult {
  catalogRevision: number;
  libraryCatalogRevision: number;
  capabilities: ClawHubCapabilities;
  normalizedQuery: string;
  sort: ClawHubSort;
  entries: ClawHubEntryProjection[];
  total: number;
  /**
   * True when the bounded catalog page dropped entries. `total` counts only the
   * entries in this page, so this flag is the single "there is more" signal; the
   * browse contract has no cursor input, so `nextCursor` stays null.
   */
  hasMore: boolean;
  nextCursor: string | null;
}

export interface ClawHubDetailInput {
  entryId: string;
  expectedCatalogRevision: number;
}

export interface ClawHubDetail {
  catalogRevision: number;
  libraryCatalogRevision: number;
  entry: ClawHubEntryProjection;
  description: string;
  markdown: string;
}

export interface ClawHubMutationInput {
  action: ClawHubMutationAction;
  entryId: string;
  targetVersion: string;
  conflictPolicy: ClawHubConflictPolicy;
  expectedCatalogRevision: number;
  expectedLibraryCatalogRevision: number;
  expectedInstalledSkillId: string | null;
  expectedInstalledSkillRevision: number | null;
}

/**
 * What a mutation asks for, before it is resolved against the live projections.
 *
 * Declared here instead of importing `ClawHubRetryIntent` from `shared/clawHubState` because
 * that module already imports this one, so depending on it would close an import cycle. The
 * two shapes are identical field for field, so the hook's intent satisfies this type as-is.
 */
export interface ClawHubMutationIntent {
  entryId: string;
  action: ClawHubMutationAction;
  targetVersion: string;
  conflictPolicy: ClawHubConflictPolicy;
}

export interface ClawHubMutationResult {
  action: ClawHubMutationAction;
  outcome: ClawHubMutationOutcome;
  conflictPolicy: ClawHubConflictPolicy;
  conflictResolution: ClawHubConflictResolution;
  targetVersion: string;
  catalogRevision: number;
  libraryCatalogRevision: number;
  entry: ClawHubEntryProjection;
  skill: SkillLibraryItem | null;
  preview: SkillLibraryPreview | null;
}

export interface ClawHubOption<T extends string> {
  value: T;
}

export const CLAW_HUB_SORT_OPTIONS: readonly ClawHubOption<ClawHubSort>[] = [
  { value: 'relevance' },
  { value: 'recent' },
  { value: 'downloads' },
  { value: 'name' },
];

export const CLAW_HUB_CONFLICT_POLICY_OPTIONS: readonly ClawHubOption<ClawHubConflictPolicy>[] = [
  { value: 'backup' },
  { value: 'fail' },
  { value: 'overwrite' },
];

export const clawHubCapabilities: MockClawHubCapabilities = {
  adapter: 'mock-scenario',
  catalog: 'fixture',
  detail: 'fixture',
  installation: 'simulated',
  update: 'simulated',
  conflictResolution: 'simulated',
  librarySync: 'canonical-skill-library',
  persistence: 'session-only',
  networkAccess: 'disabled',
  filesystemAccess: 'disabled',
  packageExecution: 'disabled',
  pagination: 'bounded-truncated',
  scope: 'application',
};

export const clawHubTauriCapabilities: TauriClawHubCapabilities = {
  adapter: 'tauri',
  catalog: 'config',
  detail: 'fixture',
  installation: 'simulated',
  update: 'simulated',
  conflictResolution: 'simulated',
  librarySync: 'canonical-skill-library',
  persistence: 'config',
  networkAccess: 'disabled',
  filesystemAccess: 'disabled',
  packageExecution: 'disabled',
  pagination: 'bounded-truncated',
  scope: 'application',
};

/**
 * 受支持的能力组合白名单：校验按“完整组合”进行，混搭字段（例如 Tauri
 * adapter 配 fixture catalog）不属于任何已实现的实现方式，必须被拒绝。
 */
export const CLAW_HUB_SUPPORTED_CAPABILITIES = [
  clawHubCapabilities,
  clawHubTauriCapabilities,
] as const satisfies readonly ClawHubCapabilities[];

export const CLAW_HUB_CAPABILITY_FIELDS = [
  'adapter',
  'catalog',
  'detail',
  'installation',
  'update',
  'conflictResolution',
  'librarySync',
  'persistence',
  'networkAccess',
  'filesystemAccess',
  'packageExecution',
  'pagination',
  'scope',
] as const satisfies readonly (keyof ClawHubCapabilities)[];

export function createClawHubBrowseInput(query: string, sort: ClawHubSort): ClawHubBrowseInput {
  const input: ClawHubBrowseInput = { query: query.trim(), sort };
  const error = clawHubBrowseInputValidationError(input);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  return { ...input };
}

export function createClawHubDetailInput(
  entryId: string,
  expectedCatalogRevision: number,
): ClawHubDetailInput {
  const input: ClawHubDetailInput = { entryId, expectedCatalogRevision };
  const error = clawHubDetailInputValidationError(input);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  return { ...input };
}

export function createClawHubMutationInput(
  action: ClawHubMutationAction,
  entryId: string,
  targetVersion: string,
  conflictPolicy: ClawHubConflictPolicy,
  expectedCatalogRevision: number,
  expectedLibraryCatalogRevision: number,
  expectedInstalledSkillId: string | null,
  expectedInstalledSkillRevision: number | null,
): ClawHubMutationInput {
  const input: ClawHubMutationInput = {
    action,
    entryId,
    targetVersion,
    conflictPolicy,
    expectedCatalogRevision,
    expectedLibraryCatalogRevision,
    expectedInstalledSkillId,
    expectedInstalledSkillRevision,
  };
  const error = clawHubMutationInputValidationError(input);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  return { ...input };
}

/**
 * Resolves a mutation intent against the current projections and builds the mutation input,
 * or returns null when the projections disagree with the intent.
 *
 * Moved here from `features/clawhub/useClawHubState` (item #8, small batch). The closure it
 * was in read no React state and no React ref other than the two projections it compares, so
 * the seam falls exactly at those two reads: they become parameters, and everything else -
 * the intent, the browse result, the detail - is already a domain value. The decision it
 * makes (which projection is authoritative, and whether the projected install status still
 * allows the requested action) is catalog semantics, so it belongs next to the validators
 * rather than in the screen layer. The hook keeps a `useCallback` wrapper so the identity
 * this function is called with across renders does not change.
 *
 * The detail projection wins only while its entry id and both catalog revisions still match
 * the browse result; otherwise the browse projection is authoritative, and the library
 * revision then falls back to the browse result as well.
 */
export function buildClawHubMutationInput(
  intent: ClawHubMutationIntent,
  browseResult: ClawHubBrowseResult | null,
  detail: ClawHubDetail | null,
): ClawHubMutationInput | null {
  if (!browseResult) return null;
  const browseEntry = browseResult.entries.find((entry) => entry.id === intent.entryId);
  const currentDetail = detail?.entry.id === intent.entryId
    && detail.catalogRevision === browseResult.catalogRevision
    && detail.libraryCatalogRevision === browseResult.libraryCatalogRevision
    ? detail
    : null;
  const entry = currentDetail?.entry ?? browseEntry;
  if (!entry || !entry.versions.includes(intent.targetVersion)) return null;
  const action = clawHubMutationActionForStatus(entry.installStatus);
  if (action !== intent.action) return null;
  return createClawHubMutationInput(
    intent.action,
    intent.entryId,
    intent.targetVersion,
    intent.conflictPolicy,
    browseResult.catalogRevision,
    currentDetail?.libraryCatalogRevision ?? browseResult.libraryCatalogRevision,
    entry.installedSkillId,
    entry.installedSkillRevision,
  );
}

export function normalizeClawHubQuery(value: string): string {
  return value.trim().toLocaleLowerCase('en-US');
}

export function compareClawHubVersions(left: string, right: string): number {
  const leftParts = parseSemanticVersion(left);
  const rightParts = parseSemanticVersion(right);
  if (!leftParts || !rightParts) {
    throw new AppError('VALIDATION_ERROR', 'ClawHub version must use semantic x.y.z format');
  }
  for (let index = 0; index < leftParts.length; index += 1) {
    if (leftParts[index] !== rightParts[index]) return leftParts[index] - rightParts[index];
  }
  return 0;
}

export function clawHubEntryMatchesQuery(
  entry: ClawHubCatalogEntry,
  normalizedQuery: string,
): boolean {
  if (!normalizedQuery) return true;
  return [entry.name, entry.slug, entry.publisher, entry.summary, ...entry.tags]
    .some((value) => normalizeClawHubQuery(value).includes(normalizedQuery));
}

export function sortClawHubEntries<T extends ClawHubCatalogEntry>(
  entries: readonly T[],
  sort: ClawHubSort,
  normalizedQuery: string,
): T[] {
  return [...entries].sort((left, right) => {
    const primary = sort === 'recent'
      ? Date.parse(right.updatedAt) - Date.parse(left.updatedAt)
      : sort === 'downloads'
        ? right.downloads - left.downloads
        : sort === 'name'
          ? left.name.localeCompare(right.name, 'en-US', { sensitivity: 'base' })
          : relevanceRank(left, normalizedQuery) - relevanceRank(right, normalizedQuery);
    return primary || left.sortOrder - right.sortOrder || left.id.localeCompare(right.id);
  });
}

export function projectClawHubEntry(
  entry: ClawHubCatalogEntry,
  library: SkillLibrarySnapshot,
): ClawHubEntryProjection {
  const entryError = clawHubCatalogEntryValidationError(entry);
  if (entryError) throw new AppError('VALIDATION_ERROR', entryError);
  const libraryError = skillLibrarySnapshotValidationError(library);
  if (libraryError) throw new AppError('VALIDATION_ERROR', libraryError);
  const installed = library.skills.find((skill) => (
    normalizeSkillLibraryQuery(skill.name) === normalizeSkillLibraryQuery(entry.name)
  ));
  if (!installed) {
    return cloneClawHubEntryProjection({
      ...entry,
      installStatus: 'not-installed',
      installedSkillId: null,
      installedSkillRevision: null,
      installedVersion: null,
      conflictReason: null,
    });
  }
  if (installed.source !== 'clawhub') {
    if (installed.enablementPolicy === 'always-on') {
      return cloneClawHubEntryProjection({
        ...entry,
        installStatus: 'protected-conflict',
        installedSkillId: installed.id,
        installedSkillRevision: installed.revision,
        installedVersion: installed.version,
        conflictReason: '同名 Skill 始终启用，不能由 ClawHub 替换。',
      });
    }
    return cloneClawHubEntryProjection({
      ...entry,
      installStatus: 'conflict',
      installedSkillId: installed.id,
      installedSkillRevision: installed.revision,
      installedVersion: installed.version,
      conflictReason: '已存在同名的非 ClawHub Skill。',
    });
  }
  const installStatus: ClawHubInstallStatus = compareClawHubVersions(entry.latestVersion, installed.version) > 0
    ? 'update-available'
    : 'installed';
  return cloneClawHubEntryProjection({
    ...entry,
    installStatus,
    installedSkillId: installed.id,
    installedSkillRevision: installed.revision,
    installedVersion: installed.version,
    conflictReason: null,
  });
}

export function clawHubMutationActionForStatus(
  status: ClawHubInstallStatus,
): ClawHubMutationAction | null {
  switch (status) {
    case 'not-installed':
    case 'conflict':
      return 'install';
    case 'update-available':
    case 'installed':
      return 'update';
    case 'protected-conflict':
      return null;
    default:
      return assertNever(status);
  }
}

export function clawHubInstallStatusLabel(status: ClawHubInstallStatus): string {
  switch (status) {
    case 'not-installed': return '未安装';
    case 'installed': return '已安装';
    case 'update-available': return '可更新';
    case 'conflict': return '名称冲突';
    case 'protected-conflict': return '受保护冲突';
    default: return assertNever(status);
  }
}

export function cloneClawHubCatalogEntry(entry: ClawHubCatalogEntry): ClawHubCatalogEntry {
  return { ...entry, tags: [...entry.tags], versions: [...entry.versions] };
}

export function cloneClawHubCatalogState(state: ClawHubCatalogState): ClawHubCatalogState {
  return { revision: state.revision, entries: state.entries.map(cloneClawHubCatalogEntry) };
}

export function cloneClawHubDetailContent(content: ClawHubDetailContent): ClawHubDetailContent {
  return { ...content };
}

export function cloneClawHubEntryProjection(entry: ClawHubEntryProjection): ClawHubEntryProjection {
  return { ...entry, tags: [...entry.tags], versions: [...entry.versions] };
}

export function cloneClawHubBrowseInput(input: ClawHubBrowseInput): ClawHubBrowseInput {
  return { ...input };
}

export function cloneClawHubBrowseResult(result: ClawHubBrowseResult): ClawHubBrowseResult {
  return {
    ...result,
    capabilities: { ...result.capabilities },
    entries: result.entries.map(cloneClawHubEntryProjection),
  };
}

export function cloneClawHubDetailInput(input: ClawHubDetailInput): ClawHubDetailInput {
  return { ...input };
}

export function cloneClawHubDetail(detail: ClawHubDetail): ClawHubDetail {
  return { ...detail, entry: cloneClawHubEntryProjection(detail.entry) };
}

export function cloneClawHubMutationInput(input: ClawHubMutationInput): ClawHubMutationInput {
  return { ...input };
}

export function cloneClawHubMutationResult(result: ClawHubMutationResult): ClawHubMutationResult {
  return {
    ...result,
    entry: cloneClawHubEntryProjection(result.entry),
    skill: result.skill ? cloneSkillLibraryItem(result.skill) : null,
    preview: result.preview ? cloneSkillLibraryPreview(result.preview) : null,
  };
}

export function mergeClawHubMutationResult(
  browse: ClawHubBrowseResult,
  result: ClawHubMutationResult,
): ClawHubBrowseResult {
  const resultError = clawHubMutationResultValidationError(result);
  if (resultError) throw new AppError('VALIDATION_ERROR', resultError);
  if (result.catalogRevision !== browse.catalogRevision) {
    throw new AppError('VALIDATION_ERROR', 'ClawHub catalog changed during mutation');
  }
  const next: ClawHubBrowseResult = {
    ...cloneClawHubBrowseResult(browse),
    libraryCatalogRevision: result.libraryCatalogRevision,
    entries: browse.entries.map((entry) => (
      entry.id === result.entry.id ? cloneClawHubEntryProjection(result.entry) : cloneClawHubEntryProjection(entry)
    )),
  };
  const error = clawHubBrowseResultValidationError(next);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  return next;
}

export function mergeClawHubDetailMutationResult(
  detail: ClawHubDetail,
  result: ClawHubMutationResult,
): ClawHubDetail {
  if (detail.entry.id !== result.entry.id || detail.catalogRevision !== result.catalogRevision) {
    throw new AppError('VALIDATION_ERROR', 'ClawHub detail mutation result is unrelated');
  }
  const next: ClawHubDetail = {
    ...cloneClawHubDetail(detail),
    libraryCatalogRevision: result.libraryCatalogRevision,
    entry: cloneClawHubEntryProjection(result.entry),
  };
  const error = clawHubDetailValidationError(next);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  return next;
}

export function clawHubBrowseInputValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'ClawHub browse input must be an object';
  if (typeof value.query !== 'string'
    || value.query !== value.query.trim()
    || value.query.length > CLAW_HUB_QUERY_MAX_LENGTH) {
    return 'ClawHub query must be trimmed and bounded';
  }
  return enumValidationError(value.sort, CLAW_HUB_SORTS, 'ClawHub sort');
}

export function clawHubDetailInputValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'ClawHub detail input must be an object';
  return clawHubIdValidationError(value.entryId, 'ClawHub entry ID')
    ?? (isPositiveInteger(value.expectedCatalogRevision)
      ? null
      : 'Expected ClawHub catalog revision must be positive');
}

export function clawHubMutationInputValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'ClawHub mutation input must be an object';
  const shapeError = enumValidationError(value.action, CLAW_HUB_MUTATION_ACTIONS, 'ClawHub mutation action')
    ?? clawHubIdValidationError(value.entryId, 'ClawHub entry ID')
    ?? semanticVersionValidationError(value.targetVersion, 'ClawHub target version')
    ?? enumValidationError(value.conflictPolicy, CLAW_HUB_CONFLICT_POLICIES, 'ClawHub conflict policy')
    ?? (isPositiveInteger(value.expectedCatalogRevision)
      ? null
      : 'Expected ClawHub catalog revision must be positive')
    ?? (isPositiveInteger(value.expectedLibraryCatalogRevision)
      ? null
      : 'Expected Skill catalog revision must be positive')
    ?? nullableIdValidationError(value.expectedInstalledSkillId, 'Expected installed Skill ID')
    ?? nullablePositiveIntegerValidationError(
      value.expectedInstalledSkillRevision,
      'Expected installed Skill revision',
    );
  if (shapeError) return shapeError;
  if ((value.expectedInstalledSkillId === null) !== (value.expectedInstalledSkillRevision === null)) {
    return 'Expected installed Skill identity and revision must be supplied together';
  }
  return value.action === 'update' && value.expectedInstalledSkillId === null
    ? 'ClawHub update requires an installed Skill target'
    : null;
}

export function clawHubCatalogEntryValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'ClawHub catalog entry must be an object';
  const shapeError = clawHubIdValidationError(value.id, 'ClawHub entry ID')
    ?? (isPositiveInteger(value.sortOrder) ? null : 'ClawHub entry order must be positive')
    ?? slugValidationError(value.slug)
    ?? (canonicalText(value.name, CLAW_HUB_NAME_MAX_LENGTH) ? null : 'ClawHub name is invalid')
    ?? (canonicalText(value.publisher, CLAW_HUB_PUBLISHER_MAX_LENGTH) ? null : 'ClawHub publisher is invalid')
    ?? (canonicalText(value.summary, CLAW_HUB_SUMMARY_MAX_LENGTH) ? null : 'ClawHub summary is invalid')
    ?? stringArrayValidationError(value.tags, CLAW_HUB_MAX_TAGS, CLAW_HUB_TAG_MAX_LENGTH, 'ClawHub tag')
    ?? versionArrayValidationError(value.versions)
    ?? semanticVersionValidationError(value.latestVersion, 'ClawHub latest version')
    ?? timestampValidationError(value.updatedAt, 'ClawHub updatedAt')
    ?? (isNonNegativeInteger(value.downloads) ? null : 'ClawHub downloads must be non-negative');
  if (shapeError) return shapeError;
  const versions = value.versions as string[];
  return versions[0] === value.latestVersion
    ? null
    : 'ClawHub latest version must be the first published version';
}

export function clawHubCatalogStateValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'ClawHub catalog state must be an object';
  if (!isPositiveInteger(value.revision)) return 'ClawHub catalog revision must be positive';
  if (!Array.isArray(value.entries) || value.entries.length > CLAW_HUB_MAX_ENTRIES) {
    return 'ClawHub catalog entries must be a bounded array';
  }
  const ids = new Set<string>();
  const slugs = new Set<string>();
  const names = new Set<string>();
  const orders = new Set<number>();
  let previousOrder = 0;
  for (const candidate of value.entries) {
    const error = clawHubCatalogEntryValidationError(candidate);
    if (error) return error;
    const entry = candidate as ClawHubCatalogEntry;
    const name = normalizeClawHubQuery(entry.name);
    if (ids.has(entry.id)) return `Duplicate ClawHub entry ID: ${entry.id}`;
    if (slugs.has(entry.slug)) return `Duplicate ClawHub slug: ${entry.slug}`;
    if (names.has(name)) return `Duplicate ClawHub name: ${entry.name}`;
    if (orders.has(entry.sortOrder) || entry.sortOrder <= previousOrder) return 'ClawHub order is invalid';
    ids.add(entry.id);
    slugs.add(entry.slug);
    names.add(name);
    orders.add(entry.sortOrder);
    previousOrder = entry.sortOrder;
  }
  return null;
}

export function clawHubDetailContentValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'ClawHub detail content must be an object';
  return clawHubIdValidationError(value.entryId, 'ClawHub detail entry ID')
    ?? (canonicalText(value.description, CLAW_HUB_DESCRIPTION_MAX_LENGTH)
      ? null
      : 'ClawHub description is invalid')
    ?? (canonicalText(value.markdown, CLAW_HUB_MARKDOWN_MAX_LENGTH)
      ? null
      : 'ClawHub Markdown is invalid');
}

export function clawHubEntryProjectionValidationError(value: unknown): string | null {
  const entryError = clawHubCatalogEntryValidationError(value);
  if (entryError) return entryError;
  if (!isRecord(value)) return 'ClawHub entry projection must be an object';
  const shapeError = enumValidationError(value.installStatus, CLAW_HUB_INSTALL_STATUSES, 'ClawHub install status')
    ?? nullableIdValidationError(value.installedSkillId, 'Installed Skill ID')
    ?? nullablePositiveIntegerValidationError(value.installedSkillRevision, 'Installed Skill revision')
    ?? nullableSemanticVersionValidationError(value.installedVersion, 'Installed Skill version')
    ?? nullableCanonicalTextError(
      value.conflictReason,
      CLAW_HUB_CONFLICT_REASON_MAX_LENGTH,
      'ClawHub conflict reason',
    );
  if (shapeError) return shapeError;
  const hasInstalled = value.installedSkillId !== null
    && value.installedSkillRevision !== null
    && value.installedVersion !== null;
  if (value.installStatus === 'not-installed') {
    return !hasInstalled && value.installedSkillId === null
      && value.installedSkillRevision === null
      && value.installedVersion === null
      && value.conflictReason === null
      ? null
      : 'Not-installed ClawHub entry cannot reference a Skill';
  }
  if (!hasInstalled) return 'Installed or conflicting ClawHub entry requires a Skill reference';
  const conflict = value.installStatus === 'conflict' || value.installStatus === 'protected-conflict';
  return conflict === (value.conflictReason !== null)
    ? null
    : 'ClawHub conflict reason does not match install status';
}

export function clawHubBrowseResultValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'ClawHub browse result must be an object';
  if (!isPositiveInteger(value.catalogRevision)) return 'ClawHub catalog revision must be positive';
  if (!isPositiveInteger(value.libraryCatalogRevision)) return 'Skill catalog revision must be positive';
  if (!capabilitiesEqual(value.capabilities)) return 'ClawHub capabilities are invalid';
  if (typeof value.normalizedQuery !== 'string'
    || value.normalizedQuery.length > CLAW_HUB_QUERY_MAX_LENGTH
    || value.normalizedQuery !== normalizeClawHubQuery(value.normalizedQuery)) {
    return 'ClawHub normalized query is invalid';
  }
  const sortError = enumValidationError(value.sort, CLAW_HUB_SORTS, 'ClawHub sort');
  if (sortError) return sortError;
  if (!Array.isArray(value.entries) || value.entries.length > CLAW_HUB_MAX_ENTRIES) {
    return 'ClawHub browse entries must be a bounded array';
  }
  const ids = new Set<string>();
  for (const candidate of value.entries) {
    const error = clawHubEntryProjectionValidationError(candidate);
    if (error) return error;
    const entry = candidate as ClawHubEntryProjection;
    if (ids.has(entry.id)) return `Duplicate ClawHub browse entry: ${entry.id}`;
    if (!clawHubEntryMatchesQuery(entry, value.normalizedQuery as string)) {
      return 'ClawHub browse entry does not match the query';
    }
    ids.add(entry.id);
  }
  if (!Number.isInteger(value.total) || value.total !== value.entries.length) {
    return 'ClawHub browse total is inconsistent';
  }
  // `hasMore` may be true because the browse page is bounded, but the contract
  // has no continuation cursor, so a non-null nextCursor stays invalid.
  return typeof value.hasMore === 'boolean' && value.nextCursor === null
    ? null
    : 'ClawHub bounded-result metadata is invalid';
}

export function clawHubDetailValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'ClawHub detail must be an object';
  const shapeError = (isPositiveInteger(value.catalogRevision) ? null : 'ClawHub catalog revision must be positive')
    ?? (isPositiveInteger(value.libraryCatalogRevision) ? null : 'Skill catalog revision must be positive')
    ?? clawHubEntryProjectionValidationError(value.entry)
    ?? (canonicalText(value.description, CLAW_HUB_DESCRIPTION_MAX_LENGTH)
      ? null
      : 'ClawHub detail description is invalid')
    ?? (canonicalText(value.markdown, CLAW_HUB_MARKDOWN_MAX_LENGTH)
      ? null
      : 'ClawHub detail Markdown is invalid');
  return shapeError;
}

export function clawHubMutationResultValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'ClawHub mutation result must be an object';
  const shapeError = enumValidationError(value.action, CLAW_HUB_MUTATION_ACTIONS, 'ClawHub mutation action')
    ?? enumValidationError(value.outcome, CLAW_HUB_MUTATION_OUTCOMES, 'ClawHub mutation outcome')
    ?? enumValidationError(value.conflictPolicy, CLAW_HUB_CONFLICT_POLICIES, 'ClawHub conflict policy')
    ?? enumValidationError(
      value.conflictResolution,
      CLAW_HUB_CONFLICT_RESOLUTIONS,
      'ClawHub conflict resolution',
    )
    ?? semanticVersionValidationError(value.targetVersion, 'ClawHub target version')
    ?? (isPositiveInteger(value.catalogRevision) ? null : 'ClawHub catalog revision must be positive')
    ?? (isPositiveInteger(value.libraryCatalogRevision) ? null : 'Skill catalog revision must be positive')
    ?? clawHubEntryProjectionValidationError(value.entry);
  if (shapeError) return shapeError;
  const blocked = value.outcome === 'blocked';
  if (blocked !== (value.skill === null && value.preview === null)) {
    return 'Blocked ClawHub mutation cannot contain a canonical Skill result';
  }
  if (blocked) {
    return value.conflictResolution === 'conflict-blocked'
      || value.conflictResolution === 'protected-blocked'
      ? null
      : 'Blocked ClawHub mutation requires a blocked resolution';
  }
  const skillError = skillLibraryItemValidationError(value.skill);
  if (skillError) return skillError;
  const previewError = skillLibraryPreviewValidationError(value.preview);
  if (previewError) return previewError;
  const skill = value.skill as SkillLibraryItem;
  const preview = value.preview as SkillLibraryPreview;
  const entry = value.entry as ClawHubEntryProjection;
  if (skill.source !== 'clawhub'
    || skill.id !== entry.installedSkillId
    || skill.revision !== entry.installedSkillRevision
    || skill.version !== value.targetVersion
    || skill.version !== entry.installedVersion
    || preview.skillId !== skill.id
    || preview.skillRevision !== skill.revision
    || preview.name !== skill.name
    || preview.description !== skill.description
    || preview.version !== skill.version) {
    return 'ClawHub mutation canonical Skill projection is inconsistent';
  }
  if (value.outcome === 'installed') {
    return value.action === 'install' && value.conflictResolution === 'none'
      ? null
      : 'ClawHub install outcome is inconsistent';
  }
  if (value.outcome === 'updated') {
    return value.action === 'update' && value.conflictResolution === 'none'
      ? null
      : 'ClawHub update outcome is inconsistent';
  }
  if (value.outcome === 'replaced') {
    const expectedResolution = value.conflictPolicy === 'backup'
      ? 'backup-recorded'
      : value.conflictPolicy === 'overwrite'
        ? 'overwrite-confirmed'
        : null;
    return value.action === 'install' && value.conflictResolution === expectedResolution
      ? null
      : 'ClawHub replacement outcome is inconsistent';
  }
  return 'ClawHub mutation outcome is invalid';
}

function relevanceRank(entry: ClawHubCatalogEntry, query: string): number {
  if (!query) return entry.sortOrder;
  const name = normalizeClawHubQuery(entry.name);
  const slug = normalizeClawHubQuery(entry.slug);
  if (name === query || slug === query) return 0;
  if (name.startsWith(query) || slug.startsWith(query)) return 1;
  if (name.includes(query) || slug.includes(query)) return 2;
  if (normalizeClawHubQuery(entry.publisher).includes(query)) return 3;
  if (entry.tags.some((tag) => normalizeClawHubQuery(tag).includes(query))) return 4;
  return 5;
}

function versionArrayValidationError(value: unknown): string | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > CLAW_HUB_MAX_VERSIONS) {
    return 'ClawHub versions must be a non-empty bounded array';
  }
  const versions = new Set<string>();
  let previous: string | null = null;
  for (const version of value) {
    const error = semanticVersionValidationError(version, 'ClawHub version');
    if (error) return error;
    if (versions.has(version as string)) return `Duplicate ClawHub version: ${String(version)}`;
    if (previous !== null && compareClawHubVersions(previous, version as string) <= 0) {
      return 'ClawHub versions must be ordered newest first';
    }
    versions.add(version as string);
    previous = version as string;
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
    const key = normalizeClawHubQuery(item);
    if (normalized.has(key)) return `Duplicate ${label}: ${String(item)}`;
    normalized.add(key);
  }
  return null;
}

function semanticVersionValidationError(value: unknown, label: string): string | null {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= CLAW_HUB_VERSION_MAX_LENGTH
    && /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(value)
    ? null
    : `${label} is invalid`;
}

function nullableSemanticVersionValidationError(value: unknown, label: string): string | null {
  return value === null ? null : semanticVersionValidationError(value, label);
}

function parseSemanticVersion(value: string): [number, number, number] | null {
  if (semanticVersionValidationError(value, 'ClawHub version')) return null;
  const parts = value.split('.').map(Number);
  return [parts[0], parts[1], parts[2]];
}

function slugValidationError(value: unknown): string | null {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= CLAW_HUB_SLUG_MAX_LENGTH
    && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)
    ? null
    : 'ClawHub slug is invalid';
}

function clawHubIdValidationError(value: unknown, label: string): string | null {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= CLAW_HUB_ID_MAX_LENGTH
    && value === value.trim()
    && /^[a-z0-9]+(?:[._:-][a-z0-9]+)*$/.test(value)
    ? null
    : `${label} is invalid`;
}

function nullableIdValidationError(value: unknown, label: string): string | null {
  return value === null ? null : clawHubIdValidationError(value, label);
}

function nullablePositiveIntegerValidationError(value: unknown, label: string): string | null {
  return value === null || isPositiveInteger(value) ? null : `${label} must be positive`;
}

function timestampValidationError(value: unknown, label: string): string | null {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? null : `${label} is invalid`;
}

function nullableCanonicalTextError(value: unknown, maximumLength: number, label: string): string | null {
  return value === null || canonicalText(value, maximumLength) ? null : `${label} is invalid`;
}

function enumValidationError<T extends readonly string[]>(
  value: unknown,
  values: T,
  label: string,
): string | null {
  return typeof value === 'string' && values.includes(value as T[number]) ? null : `${label} is invalid`;
}

function capabilitiesEqual(value: unknown): boolean {
  return clawHubCapabilitiesMatch(value) !== null;
}

/**
 * 返回与载荷完全一致的受支持能力组合；没有任何组合完全匹配时返回 null。
 */
export function clawHubCapabilitiesMatch(value: unknown): ClawHubCapabilities | null {
  if (!isRecord(value)) return null;
  return CLAW_HUB_SUPPORTED_CAPABILITIES.find((candidate) => (
    CLAW_HUB_CAPABILITY_FIELDS.every((field) => value[field] === candidate[field])
  )) ?? null;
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

function isNonNegativeInteger(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertNever(value: never): never {
  throw new Error(`Unhandled ClawHub value: ${String(value)}`);
}
