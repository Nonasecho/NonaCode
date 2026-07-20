import type { PipelineQuickPrompt, QuickAction, RecentThread, ToolAction } from '../domain/capability';
import type { ToolDockSurfaceCatalog } from '../domain/toolDock';

export interface CapabilityService {
  getQuickActions(): Promise<QuickAction[]>;
  getToolActions(): Promise<ToolAction[]>;
  getToolDockSurfaceCatalog(): Promise<ToolDockSurfaceCatalog>;
  getRecentThreads(): Promise<RecentThread[]>;
  getPipelineQuickPrompt(): Promise<PipelineQuickPrompt>;
}
