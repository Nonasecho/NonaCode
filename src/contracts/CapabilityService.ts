import type { PipelineQuickPrompt, QuickAction, RecentThread, ToolAction } from '../domain/capability';

export interface CapabilityService {
  getQuickActions(): Promise<QuickAction[]>;
  getToolActions(): Promise<ToolAction[]>;
  getRecentThreads(): Promise<RecentThread[]>;
  getPipelineQuickPrompt(): Promise<PipelineQuickPrompt>;
}
