import type { LucideIcon } from 'lucide-react';

export interface QuickAction {
  title: string;
  subtitle: string;
  prompt: string;
  tone: 'sky' | 'amber' | 'emerald';
  icon: LucideIcon;
}

export interface ToolAction {
  title: string;
  subtitle: string;
  icon: LucideIcon;
}

export interface RecentThread {
  title: string;
}

export interface CapabilityCatalog {
  quickActions: QuickAction[];
  toolActions: ToolAction[];
  recentThreads: RecentThread[];
}

export interface PipelineQuickPrompt {
  prompt: string;
}
