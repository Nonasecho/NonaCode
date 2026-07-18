import {
  Box,
  FilePlus2,
  GitBranch,
  Globe2,
  KeyRound,
  Cpu,
  Lightbulb,
  Terminal,
  Wrench,
} from 'lucide-react';
import type {
  PipelineQuickPrompt,
  QuickAction,
  RecentThread,
  ToolAction,
} from '../../domain/capability';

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
  { title: '新建终端', subtitle: '运行命令和脚本', icon: Terminal },
  { title: '新建文件树', subtitle: '浏览和管理项目文件', icon: FilePlus2 },
  { title: '新建审查', subtitle: '查看代码变更和提交历史', icon: GitBranch },
  { title: '新建内网穿透', subtitle: '通过 Gateway 暴露 HTTP 服务', icon: Globe2 },
  { title: '新建 SSH 连接', subtitle: '启动交互式 SSH 终端并关联项目主机', icon: KeyRound },
  { title: '后台任务', subtitle: '查看和管理后台进程', icon: Cpu },
];

export const recentThreadFixture: RecentThread[] = [
  { title: '为什么还有个未跟踪的文件' },
  { title: 'Project Architecture Overview' },
];

export const pipelineQuickPromptFixture: PipelineQuickPrompt = {
  prompt: '整理当前工作区状态，并形成下一步执行计划',
};
