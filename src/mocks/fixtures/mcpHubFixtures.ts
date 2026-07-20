import type { McpHubCatalogState } from '../../domain/mcpHub';
import {
  cloneMcpHubCatalogState,
  mcpHubCatalogStateValidationError,
} from '../../domain/mcpHub';

const catalogFixture: McpHubCatalogState = {
  revision: 1,
  categories: [
    {
      id: 'developer-tools',
      sortOrder: 10,
      label: '开发工具',
      description: '面向代码理解、仓库导航与日常研发协作的连接器。',
    },
    {
      id: 'knowledge-search',
      sortOrder: 20,
      label: '知识与检索',
      description: '将结构化知识源接入可搜索的 Mock 工具目录。',
    },
    {
      id: 'data-automation',
      sortOrder: 30,
      label: '数据与自动化',
      description: '用于数据检查、任务编排和确定性自动化演示。',
    },
    {
      id: 'observability',
      sortOrder: 40,
      label: '监控与诊断',
      description: '提供只读状态、事件与问题定位能力的 Mock 集成。',
    },
  ],
  entries: [
    {
      id: 'repo-navigator',
      sortOrder: 10,
      name: 'Repo Navigator',
      publisher: 'Nona Labs',
      summary: '按符号、路径和变更上下文浏览代码仓库，适合在规划阶段快速建立项目地图。',
      tags: ['repository', 'symbols', 'navigation'],
      categoryIds: ['developer-tools', 'knowledge-search'],
      installationStatus: 'available',
      installedAt: null,
    },
    {
      id: 'schema-lens',
      sortOrder: 20,
      name: 'Schema Lens',
      publisher: 'Northstar Works',
      summary: '检查数据模型、字段关系和样例记录，并以只读方式展示结构差异。',
      tags: ['schema', 'data', 'inspection'],
      categoryIds: ['knowledge-search', 'data-automation'],
      installationStatus: 'installed',
      installedAt: '2026-07-18T00:00:00.000Z',
    },
    {
      id: 'task-weaver',
      sortOrder: 30,
      name: 'Task Weaver',
      publisher: 'Loopline Studio',
      summary: '把离散任务整理成可观察的步骤清单，用于演示无外部执行的自动化编排。',
      tags: ['tasks', 'automation', 'planning'],
      categoryIds: ['data-automation'],
      installationStatus: 'available',
      installedAt: null,
    },
    {
      id: 'incident-compass',
      sortOrder: 40,
      name: 'Incident Compass',
      publisher: 'Signal Orchard',
      summary: '汇总确定性事件样例和服务状态，帮助定位演示环境中的异常链路。',
      tags: ['incidents', 'events', 'diagnostics'],
      categoryIds: ['observability'],
      installationStatus: 'available',
      installedAt: null,
    },
    {
      id: 'context-vault',
      sortOrder: 50,
      name: 'Context Vault',
      publisher: 'Paper Kite Collective',
      summary: '浏览长篇项目说明、决策记录和术语索引，同时验证长名称、长摘要与多标签在窄视口中的可读性。',
      tags: ['documents', 'context', 'search', 'long-content'],
      categoryIds: ['knowledge-search'],
      installationStatus: 'available',
      installedAt: null,
    },
    {
      id: 'release-observer',
      sortOrder: 60,
      name: 'Release Observer',
      publisher: 'Harbor Signals',
      summary: '以只读 Mock 数据展示版本节点、检查结果与发布摘要，不连接真实仓库或流水线。',
      tags: ['release', 'checks', 'status'],
      categoryIds: ['developer-tools', 'observability'],
      installationStatus: 'available',
      installedAt: null,
    },
  ],
};

export function createMcpHubFixture(): McpHubCatalogState {
  const error = mcpHubCatalogStateValidationError(catalogFixture);
  if (error) throw new Error(error);
  return cloneMcpHubCatalogState(catalogFixture);
}
