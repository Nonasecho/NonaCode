/**
 * 应用运行时配置
 *
 * 决定数据源实现：Mock（浏览器开发/测试）或 Tauri（桌面生产）
 */

import { isTauriRuntimeAvailable } from '../adapters/tauri/runtime';

export type DataSource = 'mock' | 'tauri';

/**
 * Dev server 配置常量
 *
 * 前端 dev server 和 Tauri dev URL 的单一真源。
 * vite.config.ts 从此导入；package.json dev 脚本不再嵌入 host/port。
 */
export const DEV_SERVER_HOST = '0.0.0.0';
export const DEV_SERVER_PORT = 1420;
export const DEV_SERVER_URL = `http://localhost:${DEV_SERVER_PORT}`;

/**
 * Feature key 单一真源
 *
 * 与 RuntimeConfig['features'] 的 keys 保持编译期双向一致：
 * - 常量数组经 satisfies 校验每个元素都是 features 的 key（多键无法通过 tsc）
 * - createDefaultRuntimeConfig 的 features 构造经 satisfies Record<RuntimeFeatureKey, DataSource>
 *   要求覆盖全部 key（漏键无法通过 tsc）
 */
export const RUNTIME_FEATURE_KEYS = [
  'health',
  'pipeline',
  'workspace',
  'conversationCatalog',
  'chatTranscript',
  'historySearch',
  'providerModelSettings',
  'agentCatalog',
  'delegation',
  'stageWorkflow',
  'executionPolicy',
  'messageBus',
  'todo',
  'skillLibrary',
  'memoryBrowser',
  'memoryMutation',
  'memoryOrganizer',
  'cronTasks',
  'cronRuns',
  'mcpHub',
  'mcpServer',
  'clawHub',
  'terminal',
  'backgroundJobs',
  'tunnel',
  'fileTree',
  'workspaceDocument',
  'scm',
  'chatComposer',
  'chatTurnQueue',
  'chatStreaming',
  'chatContext',
  'appSettings',
  'appUpdates',
  'systemToolSettings',
  'hooks',
] as const satisfies readonly (keyof RuntimeConfig['features'])[];

export type RuntimeFeatureKey = (typeof RUNTIME_FEATURE_KEYS)[number];

export interface RuntimeConfig {
  /**
   * 数据源选择
   * - 'mock': 浏览器内存 Mock 实现
   * - 'tauri': Tauri IPC 真实后端
   */
  dataSource: DataSource;

  /**
   * 功能开关（按 feature 粒度）
   */
  features: {
    workspace: DataSource;
    pipeline: DataSource;
    health: DataSource;
    conversationCatalog: DataSource;
    chatTranscript: DataSource;
    historySearch: DataSource;
    providerModelSettings: DataSource;
    agentCatalog: DataSource;
    delegation: DataSource;
    stageWorkflow: DataSource;
    executionPolicy: DataSource;
    messageBus: DataSource;
    todo: DataSource;
    skillLibrary: DataSource;
    memoryBrowser: DataSource;
    memoryMutation: DataSource;
    memoryOrganizer: DataSource;
    cronTasks: DataSource;
    cronRuns: DataSource;
    mcpHub: DataSource;
    mcpServer: DataSource;
    clawHub: DataSource;
    terminal: DataSource;
    backgroundJobs: DataSource;
    tunnel: DataSource;
    fileTree: DataSource;
    workspaceDocument: DataSource;
    scm: DataSource;
    chatComposer: DataSource;
    chatTurnQueue: DataSource;
    chatStreaming: DataSource;
    chatContext: DataSource;
    appSettings: DataSource;
    appUpdates: DataSource;
    systemToolSettings: DataSource;
    hooks: DataSource;
  };

  /**
   * 平台交互端口来源
   */
  platform: DataSource;
}

/**
 * 检测当前运行环境是否支持 Tauri
 */
export function isTauriAvailable(): boolean {
  return isTauriRuntimeAvailable();
}

/**
 * 解析请求数据源在当前运行环境下的有效值
 *
 * 组合层回退守卫：请求 'tauri' 但 Tauri 运行时不可用时回退 'mock'，
 * 保证浏览器环境不会实例化任何 Tauri adapter。
 */
export function resolveEffectiveDataSource(requested: DataSource): DataSource {
  if (requested === 'tauri' && !isTauriAvailable()) {
    return 'mock';
  }
  return requested;
}

/**
 * 聊天链路可用性守卫。
 *
 * 聊天读取（会话目录/转录/历史搜索）与写入（Composer/Streaming/Queue/Context）
 * 必须路由到同一个消息聚合：全部解析为 'mock' 或全部解析为 'tauri' 才可用，
 * 混合路由会导致发送的消息在读取侧不可见。
 */
export function isChatRuntimeAvailable(config: RuntimeConfig): boolean {
  const sources = [
    config.features.conversationCatalog,
    config.features.chatTranscript,
    config.features.historySearch,
    config.features.chatComposer,
    config.features.chatStreaming,
    config.features.chatTurnQueue,
    config.features.chatContext,
  ].map((source) => resolveEffectiveDataSource(source));
  return sources.every((source) => source === sources[0]);
}

/**
 * 运行时配置覆盖
 *
 * features 支持 per-key partial 覆盖；未覆盖的 key 走集中默认策略。
 */
export interface RuntimeConfigOverrides {
  dataSource?: DataSource;
  features?: Partial<RuntimeConfig['features']>;
  platform?: DataSource;
}

/**
 * 创建默认运行时配置
 *
 * 策略：
 * - Tauri 环境下默认使用 'tauri' 数据源
 * - 浏览器环境下默认使用 'mock' 数据源
 * - 支持显式覆盖（用于测试或开发）；配置对象如实记录请求值，
 *   环境不可用时的回退由 createAppServices 经 resolveEffectiveDataSource 兜底
 */
export function createDefaultRuntimeConfig(overrides?: RuntimeConfigOverrides): RuntimeConfig {
  const defaultSource: DataSource = isTauriAvailable() ? 'tauri' : 'mock';
  const effectiveSource = overrides?.dataSource ?? defaultSource;
  const platformSource = overrides?.platform ?? effectiveSource;
  const featureSource = (key: RuntimeFeatureKey): DataSource =>
    overrides?.features?.[key] ?? effectiveSource;

  return {
    dataSource: effectiveSource,
    features: {
      workspace: featureSource('workspace'),
      pipeline: featureSource('pipeline'),
      health: featureSource('health'),
      conversationCatalog: featureSource('conversationCatalog'),
      chatTranscript: featureSource('chatTranscript'),
      historySearch: featureSource('historySearch'),
      providerModelSettings: featureSource('providerModelSettings'),
      agentCatalog: featureSource('agentCatalog'),
      delegation: featureSource('delegation'),
      stageWorkflow: featureSource('stageWorkflow'),
      executionPolicy: featureSource('executionPolicy'),
      messageBus: featureSource('messageBus'),
      todo: featureSource('todo'),
      skillLibrary: featureSource('skillLibrary'),
      memoryBrowser: featureSource('memoryBrowser'),
      memoryMutation: featureSource('memoryMutation'),
      memoryOrganizer: featureSource('memoryOrganizer'),
      cronTasks: featureSource('cronTasks'),
      cronRuns: featureSource('cronRuns'),
      mcpHub: featureSource('mcpHub'),
      mcpServer: featureSource('mcpServer'),
      clawHub: featureSource('clawHub'),
      terminal: featureSource('terminal'),
      backgroundJobs: featureSource('backgroundJobs'),
      tunnel: featureSource('tunnel'),
      fileTree: featureSource('fileTree'),
      workspaceDocument: featureSource('workspaceDocument'),
      scm: featureSource('scm'),
      chatComposer: featureSource('chatComposer'),
      chatTurnQueue: featureSource('chatTurnQueue'),
      chatStreaming: featureSource('chatStreaming'),
      chatContext: featureSource('chatContext'),
      appSettings: featureSource('appSettings'),
      appUpdates: featureSource('appUpdates'),
      systemToolSettings: featureSource('systemToolSettings'),
      hooks: featureSource('hooks'),
    } satisfies Record<RuntimeFeatureKey, DataSource>,
    platform: platformSource,
  };
}
