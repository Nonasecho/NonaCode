import type { LucideIcon } from 'lucide-react';
import type { ToolDockSurfaceCatalog } from './toolDock';

export interface QuickAction {
  title: string;
  subtitle: string;
  prompt: string;
  tone: 'sky' | 'amber' | 'emerald';
  icon: LucideIcon;
}

export interface ToolAction {
  id: 'files' | 'git-review';
  title: string;
  subtitle: string;
  target: 'files' | 'git';
  icon: LucideIcon;
}

export interface RecentThread {
  title: string;
}

export interface CapabilityCatalog {
  quickActions: QuickAction[];
  toolActions: ToolAction[];
  toolDock: ToolDockSurfaceCatalog;
  recentThreads: RecentThread[];
}

export interface PipelineQuickPrompt {
  prompt: string;
}

export function cloneToolAction(action: ToolAction): ToolAction {
  return { ...action };
}

export function assertToolActionCatalog(value: unknown): asserts value is ToolAction[] {
  if (!Array.isArray(value) || value.length === 0) throw new Error('Tool action catalog must not be empty');
  const ids = new Set<string>();
  for (const action of value) {
    if (!isRecord(action)) throw new Error('Tool action must be an object');
    if (action.id !== 'files' && action.id !== 'git-review') throw new Error('Tool action ID is invalid');
    if (ids.has(action.id)) throw new Error('Tool action IDs must be unique');
    ids.add(action.id);
    if (!canonicalText(action.title, 40) || !canonicalText(action.subtitle, 120)) {
      throw new Error('Tool action text is invalid');
    }
    const expectedTarget = action.id === 'files' ? 'files' : 'git';
    if (action.target !== expectedTarget) throw new Error('Tool action target is invalid');
    if (!('icon' in action) || action.icon === null) throw new Error('Tool action icon is invalid');
  }
}

function canonicalText(value: unknown, maximumLength: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= maximumLength && value === value.trim();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
