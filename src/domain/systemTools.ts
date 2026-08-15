import { AppError } from '../shared/types';

export const SYSTEM_TOOL_IDS = [
  'workspace.inspect',
  'filesystem.read',
  'filesystem.write',
  'terminal.exec',
  'network.request',
  'mcp.call',
] as const;

export type SystemToolId = (typeof SYSTEM_TOOL_IDS)[number];

export const SYSTEM_TOOL_PERMISSIONS = ['ask', 'allow-always', 'deny'] as const;
export type SystemToolPermission = (typeof SYSTEM_TOOL_PERMISSIONS)[number];

export const SYSTEM_TOOL_CATEGORIES = [
  'workspace',
  'filesystem',
  'terminal',
  'network',
  'mcp',
] as const;
export type SystemToolCategory = (typeof SYSTEM_TOOL_CATEGORIES)[number];

export const HOOK_IDS = [
  'before-user-message',
  'before-tool-call',
  'after-tool-call',
  'after-assistant-response',
] as const;
export type HookId = (typeof HOOK_IDS)[number];
export type HookEvent = HookId;

export interface SystemToolSettingsCapabilities {
  adapter: 'mock-scenario' | 'tauri';
  policy: 'session-only';
  execution: 'disabled';
  persistence: 'session-only' | 'config';
  hostExecution: 'disabled';
  scope: 'application';
}

export interface HookCapabilities {
  adapter: 'mock-scenario' | 'tauri';
  configuration: 'simulated';
  execution: 'disabled';
  persistence: 'session-only' | 'config';
  registration: 'disabled';
  scope: 'application';
}

/**
 * Mock 路由的能力投影（会话内存）：adapter=mock-scenario、persistence=
 * session-only；execution/hostExecution 保持 disabled（不执行任何工具）。
 */
export const SYSTEM_TOOL_SETTINGS_CAPABILITIES: SystemToolSettingsCapabilities = {
  adapter: 'mock-scenario',
  policy: 'session-only',
  execution: 'disabled',
  persistence: 'session-only',
  hostExecution: 'disabled',
  scope: 'application',
} as const;

/**
 * Tauri 真实路由的能力投影（Task 9.3.1）：config DB 持久化的配置记录
 * （adapter=tauri、persistence=config）；execution/hostExecution 保持
 * disabled（只记录策略，不执行工具）。与 Rust
 * `system_tools::store::system_tool_settings_capabilities` 一致。
 */
export const systemToolSettingsTauriCapabilities: SystemToolSettingsCapabilities = {
  adapter: 'tauri',
  policy: 'session-only',
  execution: 'disabled',
  persistence: 'config',
  hostExecution: 'disabled',
  scope: 'application',
} as const;

/**
 * Mock 路由的能力投影（会话内存）：adapter=mock-scenario、persistence=
 * session-only；execution/registration 保持 disabled（不注册/运行 Hook）。
 */
export const HOOK_CAPABILITIES: HookCapabilities = {
  adapter: 'mock-scenario',
  configuration: 'simulated',
  execution: 'disabled',
  persistence: 'session-only',
  registration: 'disabled',
  scope: 'application',
} as const;

/**
 * Tauri 真实路由的能力投影（Task 9.3.1）：config DB 持久化的配置记录
 * （adapter=tauri、persistence=config）；execution/registration 保持 disabled
 * （只记录开关，不注册回调或运行 Hook）。与 Rust
 * `system_tools::store::hook_capabilities` 一致。
 */
export const hookTauriCapabilities: HookCapabilities = {
  adapter: 'tauri',
  configuration: 'simulated',
  execution: 'disabled',
  persistence: 'config',
  registration: 'disabled',
  scope: 'application',
} as const;

export const SYSTEM_TOOLS_CAPABILITIES = SYSTEM_TOOL_SETTINGS_CAPABILITIES;
export const SYSTEM_TOOL_CAPABILITIES = SYSTEM_TOOL_SETTINGS_CAPABILITIES;
export const HOOK_SETTINGS_CAPABILITIES = HOOK_CAPABILITIES;

export interface SystemToolEntry {
  id: SystemToolId;
  label: string;
  description: string;
  category: SystemToolCategory;
  capabilityExplanation: string;
  permission: SystemToolPermission;
}

export interface SystemToolSettingsSnapshot {
  revision: number;
  capabilities: SystemToolSettingsCapabilities;
  tools: SystemToolEntry[];
}

export interface SetSystemToolPermissionInput {
  action: 'set-permission';
  toolId: SystemToolId;
  permission: SystemToolPermission;
  expectedRevision: number;
}

export interface ResetSystemToolSettingsInput {
  action: 'reset';
  expectedRevision: number;
}

export type SystemToolSettingsMutationInput =
  | SetSystemToolPermissionInput
  | ResetSystemToolSettingsInput;
export type SystemToolMutationInput = SystemToolSettingsMutationInput;
export type RetriableSystemToolSettingsMutationInput = SystemToolSettingsMutationInput;

export interface HookEntry {
  id: HookId;
  label: string;
  event: HookEvent;
  description: string;
  capabilityExplanation: string;
  enabled: boolean;
}

export interface HookSnapshot {
  revision: number;
  capabilities: HookCapabilities;
  hooks: HookEntry[];
}

export interface SetHookEnabledInput {
  action: 'set-enabled';
  hookId: HookId;
  enabled: boolean;
  expectedRevision: number;
}

export interface ResetHooksInput {
  action: 'reset';
  expectedRevision: number;
}

export type HookSettingsMutationInput = SetHookEnabledInput | ResetHooksInput;
export type HookMutationInput = HookSettingsMutationInput;
export type RetriableHookMutationInput = HookSettingsMutationInput;

export const SYSTEM_TOOL_PRESENTATIONS: ReadonlyArray<{
  id: SystemToolId;
  label: string;
  category: SystemToolCategory;
}> = [
  { id: 'workspace.inspect', label: '工作空间检查', category: 'workspace' },
  { id: 'filesystem.read', label: '文件读取', category: 'filesystem' },
  { id: 'filesystem.write', label: '文件写入', category: 'filesystem' },
  { id: 'terminal.exec', label: '终端执行', category: 'terminal' },
  { id: 'network.request', label: '网络请求', category: 'network' },
  { id: 'mcp.call', label: 'MCP 调用', category: 'mcp' },
];

export const SYSTEM_TOOL_PERMISSION_PRESENTATIONS: ReadonlyArray<{
  value: SystemToolPermission;
  label: string;
  description: string;
}> = [
  { value: 'ask', label: '每次询问', description: '未来请求需要逐次确认。' },
  { value: 'allow-always', label: '始终允许', description: '未来请求会被策略标记为始终允许。' },
  { value: 'deny', label: '拒绝', description: '未来请求会被策略标记为拒绝。' },
];

export const HOOK_PRESENTATIONS: ReadonlyArray<{
  id: HookId;
  label: string;
  event: HookEvent;
}> = [
  { id: 'before-user-message', label: '用户消息前', event: 'before-user-message' },
  { id: 'before-tool-call', label: '工具调用前', event: 'before-tool-call' },
  { id: 'after-tool-call', label: '工具调用后', event: 'after-tool-call' },
  { id: 'after-assistant-response', label: '助手响应后', event: 'after-assistant-response' },
];

export function createSystemToolPermissionInput(
  expectedRevision: number,
  toolId: SystemToolId,
  permission: SystemToolPermission,
): SetSystemToolPermissionInput {
  return validateInput({ action: 'set-permission', toolId, permission, expectedRevision });
}

export function createSetSystemToolPermissionInput(
  expectedRevision: number,
  toolId: SystemToolId,
  permission: SystemToolPermission,
): SetSystemToolPermissionInput {
  return createSystemToolPermissionInput(expectedRevision, toolId, permission);
}

export function createSystemToolResetInput(expectedRevision: number): ResetSystemToolSettingsInput {
  return validateInput({ action: 'reset', expectedRevision });
}

export function createResetSystemToolSettingsInput(
  expectedRevision: number,
): ResetSystemToolSettingsInput {
  return createSystemToolResetInput(expectedRevision);
}

export function createHookEnabledInput(
  expectedRevision: number,
  hookId: HookId,
  enabled: boolean,
): SetHookEnabledInput {
  return validateHookInput({ action: 'set-enabled', hookId, enabled, expectedRevision });
}

export function createSetHookEnabledInput(
  expectedRevision: number,
  hookId: HookId,
  enabled: boolean,
): SetHookEnabledInput {
  return createHookEnabledInput(expectedRevision, hookId, enabled);
}

export function createHookResetInput(expectedRevision: number): ResetHooksInput {
  return validateHookInput({ action: 'reset', expectedRevision });
}

export function createResetHooksInput(expectedRevision: number): ResetHooksInput {
  return createHookResetInput(expectedRevision);
}

export function cloneSystemToolEntry(entry: SystemToolEntry): SystemToolEntry {
  return { ...entry };
}

export function cloneSystemToolSettingsSnapshot(
  snapshot: SystemToolSettingsSnapshot,
): SystemToolSettingsSnapshot {
  return {
    revision: snapshot.revision,
    capabilities: { ...snapshot.capabilities },
    tools: snapshot.tools.map(cloneSystemToolEntry),
  };
}

export function cloneHookEntry(entry: HookEntry): HookEntry {
  return { ...entry };
}

export function cloneHookSnapshot(snapshot: HookSnapshot): HookSnapshot {
  return {
    revision: snapshot.revision,
    capabilities: { ...snapshot.capabilities },
    hooks: snapshot.hooks.map(cloneHookEntry),
  };
}

export function cloneSystemToolSettingsMutation<T extends SystemToolSettingsMutationInput>(input: T): T {
  return { ...input };
}

export function cloneHookMutation<T extends HookSettingsMutationInput>(input: T): T {
  return { ...input };
}

export function systemToolPermissionLabel(permission: SystemToolPermission): string {
  switch (permission) {
    case 'ask': return '每次询问';
    case 'allow-always': return '始终允许';
    case 'deny': return '拒绝';
  }
}

export function systemToolPermissionDescription(permission: SystemToolPermission): string {
  switch (permission) {
    case 'ask': return '未来请求需要逐次确认。';
    case 'allow-always': return '未来请求会被策略标记为始终允许。';
    case 'deny': return '未来请求会被策略标记为拒绝。';
  }
}

export function systemToolCategoryLabel(category: SystemToolCategory): string {
  switch (category) {
    case 'workspace': return '工作空间';
    case 'filesystem': return '文件系统';
    case 'terminal': return '终端';
    case 'network': return '网络';
    case 'mcp': return 'MCP';
  }
}

export function hookEventLabel(event: HookEvent): string {
  switch (event) {
    case 'before-user-message': return '用户消息前';
    case 'before-tool-call': return '工具调用前';
    case 'after-tool-call': return '工具调用后';
    case 'after-assistant-response': return '助手响应后';
  }
}

export function systemToolSettingsMutationValidationError(value: unknown): string | null {
  if (!isRecord(value) || !isPositiveRevision(value.expectedRevision)) {
    return '系统工具变更输入无效';
  }
  switch (value.action) {
    case 'set-permission':
      if (!hasExactKeys(value, ['action', 'toolId', 'permission', 'expectedRevision'])) {
        return '系统工具变更输入无效';
      }
      if (!isSystemToolId(value.toolId)) return '系统工具 ID 无效';
      return isSystemToolPermission(value.permission) ? null : '系统工具权限无效';
    case 'reset':
      return hasExactKeys(value, ['action', 'expectedRevision'])
        ? null
        : '系统工具变更输入无效';
    default:
      return '系统工具变更动作无效';
  }
}

export const systemToolMutationValidationError = systemToolSettingsMutationValidationError;

export function hookSettingsMutationValidationError(value: unknown): string | null {
  if (!isRecord(value) || !isPositiveRevision(value.expectedRevision)) {
    return 'Hook 变更输入无效';
  }
  switch (value.action) {
    case 'set-enabled':
      if (!hasExactKeys(value, ['action', 'hookId', 'enabled', 'expectedRevision'])) {
        return 'Hook 变更输入无效';
      }
      if (!isHookId(value.hookId)) return 'Hook ID 无效';
      return typeof value.enabled === 'boolean' ? null : 'Hook 开关值无效';
    case 'reset':
      return hasExactKeys(value, ['action', 'expectedRevision'])
        ? null
        : 'Hook 变更输入无效';
    default:
      return 'Hook 变更动作无效';
  }
}

export const hookMutationValidationError = hookSettingsMutationValidationError;

export function systemToolSettingsSnapshotValidationError(value: unknown): string | null {
  if (!isRecord(value) || !isPositiveRevision(value.revision)) return '系统工具快照版本无效';
  if (!systemToolSettingsCapabilitiesEqual(value.capabilities)) {
    return '系统工具能力声明无效';
  }
  if (!Array.isArray(value.tools) || value.tools.length !== SYSTEM_TOOL_IDS.length) {
    return '系统工具目录不完整';
  }
  const seen = new Set<string>();
  for (let index = 0; index < value.tools.length; index += 1) {
    const entry = value.tools[index];
    const error = systemToolEntryValidationError(entry);
    if (error) return error;
    const typed = entry as SystemToolEntry;
    if (seen.has(typed.id)) return '系统工具 ID 必须唯一';
    if (typed.id !== SYSTEM_TOOL_IDS[index]) return '系统工具目录顺序无效';
    seen.add(typed.id);
  }
  return null;
}

export const systemToolsSnapshotValidationError = systemToolSettingsSnapshotValidationError;

export function hookSnapshotValidationError(value: unknown): string | null {
  if (!isRecord(value) || !isPositiveRevision(value.revision)) return 'Hook 快照版本无效';
  if (!hookCapabilitiesEqual(value.capabilities)) return 'Hook 能力声明无效';
  if (!Array.isArray(value.hooks) || value.hooks.length !== HOOK_IDS.length) {
    return 'Hook 目录不完整';
  }
  const seen = new Set<string>();
  for (let index = 0; index < value.hooks.length; index += 1) {
    const entry = value.hooks[index];
    const error = hookEntryValidationError(entry);
    if (error) return error;
    const typed = entry as HookEntry;
    if (seen.has(typed.id)) return 'Hook ID 必须唯一';
    if (typed.id !== HOOK_IDS[index] || typed.event !== HOOK_IDS[index]) return 'Hook 事件对应关系无效';
    seen.add(typed.id);
  }
  return null;
}

export const hookSettingsSnapshotValidationError = hookSnapshotValidationError;

export function assertSystemToolSettingsSnapshot(
  value: unknown,
): asserts value is SystemToolSettingsSnapshot {
  const error = systemToolSettingsSnapshotValidationError(value);
  if (error) throw new AppError('IPC_ERROR', error);
}

export function assertHookSnapshot(value: unknown): asserts value is HookSnapshot {
  const error = hookSnapshotValidationError(value);
  if (error) throw new AppError('IPC_ERROR', error);
}

export const assertHookSettingsSnapshot = assertHookSnapshot;

function systemToolEntryValidationError(value: unknown): string | null {
  if (!isRecord(value)) return '系统工具条目无效';
  if (!isSystemToolId(value.id)) return '系统工具 ID 无效';
  if (!boundedText(value.label, 1, 80)
    || !boundedText(value.description, 1, 400)
    || !boundedText(value.capabilityExplanation, 1, 400)) {
    return '系统工具说明无效';
  }
  if (!isSystemToolCategory(value.category)) return '系统工具分类无效';
  if (toolCategoryForId(value.id) !== value.category) return '系统工具分类对应关系无效';
  return isSystemToolPermission(value.permission) ? null : '系统工具权限无效';
}

function hookEntryValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Hook 条目无效';
  if (!isHookId(value.id) || !isHookId(value.event)) return 'Hook ID 或事件无效';
  if (!boundedText(value.label, 1, 80)
    || !boundedText(value.description, 1, 400)
    || !boundedText(value.capabilityExplanation, 1, 400)) {
    return 'Hook 说明无效';
  }
  return typeof value.enabled === 'boolean' ? null : 'Hook 开关值无效';
}

function toolCategoryForId(id: SystemToolId): SystemToolCategory {
  switch (id) {
    case 'workspace.inspect': return 'workspace';
    case 'filesystem.read':
    case 'filesystem.write': return 'filesystem';
    case 'terminal.exec': return 'terminal';
    case 'network.request': return 'network';
    case 'mcp.call': return 'mcp';
  }
}

function validateInput<T extends SystemToolSettingsMutationInput>(input: T): T {
  const error = systemToolSettingsMutationValidationError(input);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  return { ...input };
}

function validateHookInput<T extends HookSettingsMutationInput>(input: T): T {
  const error = hookSettingsMutationValidationError(input);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  return { ...input };
}

function isSystemToolId(value: unknown): value is SystemToolId {
  return typeof value === 'string' && (SYSTEM_TOOL_IDS as readonly string[]).includes(value);
}

function isSystemToolPermission(value: unknown): value is SystemToolPermission {
  return typeof value === 'string' && (SYSTEM_TOOL_PERMISSIONS as readonly string[]).includes(value);
}

function isSystemToolCategory(value: unknown): value is SystemToolCategory {
  return typeof value === 'string' && (SYSTEM_TOOL_CATEGORIES as readonly string[]).includes(value);
}

function isHookId(value: unknown): value is HookId {
  return typeof value === 'string' && (HOOK_IDS as readonly string[]).includes(value);
}

/**
 * 接受 Mock 与 Tauri 两个能力变体（Task 9.3.1）：adapter/persistence 随实现
 * 变化，其余字段固定精确匹配。与 tunnel/terminal 的 `capabilitiesEqual` 同款。
 */
function systemToolSettingsCapabilitiesEqual(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return (value.adapter === 'mock-scenario' || value.adapter === 'tauri')
    && value.policy === 'session-only'
    && value.execution === 'disabled'
    && (value.persistence === 'session-only' || value.persistence === 'config')
    && value.hostExecution === 'disabled'
    && value.scope === 'application';
}

function hookCapabilitiesEqual(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return (value.adapter === 'mock-scenario' || value.adapter === 'tauri')
    && value.configuration === 'simulated'
    && value.execution === 'disabled'
    && (value.persistence === 'session-only' || value.persistence === 'config')
    && value.registration === 'disabled'
    && value.scope === 'application';
}

function hasExactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const keys = Object.keys(value);
  return keys.length === expected.length
    && expected.every((key) => Object.prototype.hasOwnProperty.call(value, key));
}

function boundedText(value: unknown, minimum: number, maximum: number): value is string {
  return typeof value === 'string'
    && value.length >= minimum
    && value.length <= maximum
    && value === value.trim();
}

function isPositiveRevision(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
