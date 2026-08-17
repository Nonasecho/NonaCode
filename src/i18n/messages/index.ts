import type { MessageModule } from '../types';
import { appSettingsMessages } from './appSettings';
import { chatMessages } from './chat';
import { clawHubMessages } from './clawhub';
import { commonMessages } from './common';
import { componentsMessages } from './components';
import { cronMessages } from './cron';
import { dockMessages } from './dock';
import { filesMessages } from './files';
import { gitMessages } from './git';
import { mcpMessages } from './mcp';
import { memoryMessages } from './memory';
import { pipelineMessages } from './pipeline';
import { settingsMessages } from './settings';
import { shellMessages } from './shell';
import { skillsMessages } from './skills';
import { systemToolsMessages } from './systemTools';

/**
 * 全部消息模块。每个 feature 拥有一个模块文件；key 以 feature 前缀命名
 * （如 `git.…`、`skills.…`），因此模块间不会冲突。
 */
export const MESSAGE_MODULES: readonly MessageModule[] = [
  commonMessages,
  shellMessages,
  componentsMessages,
  gitMessages,
  filesMessages,
  pipelineMessages,
  chatMessages,
  clawHubMessages,
  skillsMessages,
  memoryMessages,
  mcpMessages,
  cronMessages,
  appSettingsMessages,
  systemToolsMessages,
  settingsMessages,
  dockMessages,
];
