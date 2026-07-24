import {
  HOOK_CAPABILITIES,
  SYSTEM_TOOL_SETTINGS_CAPABILITIES,
  type HookEntry,
  type HookSnapshot,
  type SystemToolEntry,
  type SystemToolSettingsSnapshot,
} from '../../domain/systemTools';

const SYSTEM_TOOL_FIXTURE_ENTRIES: SystemToolSettingsSnapshot['tools'] = [
  {
    id: 'workspace.inspect',
    label: '工作空间检查',
    description: '读取当前工作空间的结构与状态摘要。',
    category: 'workspace',
    capabilityExplanation: 'Mock 只展示未来能力边界，不读取真实目录或执行工作空间命令。',
    permission: 'allow-always',
  },
  {
    id: 'filesystem.read',
    label: '文件读取',
    description: '读取用户明确选择的文件内容。',
    category: 'filesystem',
    capabilityExplanation: 'Mock 只记录权限策略，不访问磁盘文件或返回文件内容。',
    permission: 'ask',
  },
  {
    id: 'filesystem.write',
    label: '文件写入',
    description: '写入或更新工作空间中的文件。',
    category: 'filesystem',
    capabilityExplanation: 'Mock 只记录权限策略，不写入文件、Git 或工作树。',
    permission: 'deny',
  },
  {
    id: 'terminal.exec',
    label: '终端执行',
    description: '请求在未来的受控终端中执行命令。',
    category: 'terminal',
    capabilityExplanation: 'Mock 只描述终端权限，不启动 shell、进程或后台任务。',
    permission: 'ask',
  },
  {
    id: 'network.request',
    label: '网络请求',
    description: '请求访问未来适配器允许的远程资源。',
    category: 'network',
    capabilityExplanation: 'Mock 只展示网络边界，不连接网络、发送请求或保存响应。',
    permission: 'deny',
  },
  {
    id: 'mcp.call',
    label: 'MCP 调用',
    description: '请求调用未来注册的 MCP 能力。',
    category: 'mcp',
    capabilityExplanation: 'Mock 只记录 MCP 权限，不连接 Server、发现工具或执行调用。',
    permission: 'ask',
  },
];

const HOOK_FIXTURE_ENTRIES: HookSnapshot['hooks'] = [
  {
    id: 'before-user-message',
    label: '用户消息前',
    event: 'before-user-message',
    description: '在接收用户消息前预留一个未来的生命周期边界。',
    capabilityExplanation: 'Mock 只投影开关状态，不注册回调、拦截消息或修改 Composer。',
    enabled: true,
  },
  {
    id: 'before-tool-call',
    label: '工具调用前',
    event: 'before-tool-call',
    description: '在未来工具调用前预留一个可配置的 Hook 边界。',
    capabilityExplanation: 'Mock 只投影开关状态，不运行脚本，也不改变 C06 approval。',
    enabled: true,
  },
  {
    id: 'after-tool-call',
    label: '工具调用后',
    event: 'after-tool-call',
    description: '在未来工具调用完成后预留一个生命周期边界。',
    capabilityExplanation: 'Mock 只投影开关状态，不读取工具结果、不写入 transcript 或 queue。',
    enabled: true,
  },
  {
    id: 'after-assistant-response',
    label: '助手响应后',
    event: 'after-assistant-response',
    description: '在未来助手响应结束后预留一个生命周期边界。',
    capabilityExplanation: 'Mock 只投影开关状态，不触发通知、后处理或后台任务。',
    enabled: false,
  },
];

export const systemToolFixtureCatalog: ReadonlyArray<Readonly<SystemToolEntry>> = Object.freeze(
  SYSTEM_TOOL_FIXTURE_ENTRIES.map((entry) => Object.freeze({ ...entry })),
);
export const hookFixtureCatalog: ReadonlyArray<Readonly<HookEntry>> = Object.freeze(
  HOOK_FIXTURE_ENTRIES.map((entry) => Object.freeze({ ...entry })),
);

export function createSystemToolSettingsFixture(): SystemToolSettingsSnapshot {
  return {
    revision: 1,
    capabilities: { ...SYSTEM_TOOL_SETTINGS_CAPABILITIES },
    tools: systemToolFixtureCatalog.map((entry) => ({ ...entry })),
  };
}

export function createHookSnapshotFixture(): HookSnapshot {
  return {
    revision: 1,
    capabilities: { ...HOOK_CAPABILITIES },
    hooks: hookFixtureCatalog.map((entry) => ({ ...entry })),
  };
}

export const createHookSettingsFixture = createHookSnapshotFixture;
