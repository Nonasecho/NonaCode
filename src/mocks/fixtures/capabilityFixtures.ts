import {
  Box,
  FilePlus2,
  GitBranch,
  Lightbulb,
  Wrench,
} from 'lucide-react';
import type {
  PipelineQuickPrompt,
  QuickAction,
  RecentThread,
  ToolAction,
} from '../../domain/capability';
import type { ToolDockSurfaceCatalog } from '../../domain/toolDock';

export const quickActionFixture: QuickAction[] = [
  {
    title: '解释项目',
    subtitle: '梳理架构与模块职责',
    prompt: '解释当前项目的架构、模块职责和下一步实现重点',
    tone: 'sky',
    icon: Box,
  },
  {
    title: '修复问题',
    subtitle: '描述问题，一起修复',
    prompt: '帮我定位并修复当前界面或后端功能里的问题',
    tone: 'amber',
    icon: Wrench,
  },
  {
    title: '头脑风暴',
    subtitle: '从想法到落地方案',
    prompt: '围绕当前功能继续头脑风暴，收敛到可实现的 MVP 步骤',
    tone: 'emerald',
    icon: Lightbulb,
  },
];

export const toolActionFixture: ToolAction[] = [
  {
    id: 'files',
    title: '打开文件',
    subtitle: '浏览和管理项目文件',
    target: 'files',
    icon: FilePlus2,
  },
  {
    id: 'git-review',
    title: '打开 Git 审查',
    subtitle: '查看代码变更和提交历史',
    target: 'git',
    icon: GitBranch,
  },
];

export const toolDockSurfaceCatalogFixture: ToolDockSurfaceCatalog = {
  revision: 3,
  surfaces: [
    {
      id: 'pipelines',
      label: '流水线',
      description: '查看当前工作空间的任务流水线',
      icon: 'pipelines',
      kind: 'pipeline',
      defaultOrder: 0,
      defaultOpen: true,
      defaultActive: true,
    },
    {
      id: 'tools',
      label: '工具',
      description: '打开已就绪的工作空间工具',
      icon: 'tools',
      kind: 'launcher',
      defaultOrder: 1,
      defaultOpen: true,
      defaultActive: false,
    },
    {
      id: 'terminal',
      label: 'Terminal',
      description: '管理当前工作空间的模拟 Terminal 会话',
      icon: 'terminal',
      kind: 'terminal',
      defaultOrder: 2,
      defaultOpen: false,
      defaultActive: false,
    },
    {
      id: 'jobs',
      label: '后台任务',
      description: '查看当前工作空间的模拟 Background Jobs',
      icon: 'jobs',
      kind: 'background-jobs',
      defaultOrder: 3,
      defaultOpen: false,
      defaultActive: false,
    },
    {
      id: 'tunnel',
      label: 'Local Tunnel',
      description: '检查当前工作空间的模拟 Local Tunnel',
      icon: 'tunnel',
      kind: 'local-tunnel',
      defaultOrder: 4,
      defaultOpen: false,
      defaultActive: false,
    },
  ],
};

export const recentThreadFixture: RecentThread[] = [
  { title: '为什么还有个未跟踪的文件' },
  { title: 'Project Architecture Overview' },
];

export const pipelineQuickPromptFixture: PipelineQuickPrompt = {
  prompt: '整理当前工作区状态，并形成下一步执行计划',
};
