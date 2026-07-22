import type {
  MemoryOrganizerAction,
  MemoryOrganizerApplyState,
  MemoryOrganizerFrequency,
  MemoryOrganizerHistoryFilter,
  MemoryOrganizerMode,
  MemoryOrganizerRisk,
  MemoryOrganizerRunStatus,
  MemoryOrganizerRunSummary,
  MemoryOrganizerRunTrigger,
  MemoryOrganizerTargetScope,
  MemoryQuotaLevel,
} from './memoryOrganizer';

export type MemoryOrganizerTone = 'cyan' | 'slate' | 'amber' | 'rose';

export interface MemoryOrganizerPresentation {
  label: string;
  tone: MemoryOrganizerTone;
}

export interface MemoryOrganizerWeekdayOption {
  value: 0 | 1 | 2 | 3 | 4 | 5 | 6;
  label: string;
}

const RUN_STATUS_CATALOG: Readonly<Record<MemoryOrganizerRunStatus, MemoryOrganizerPresentation>> = {
  running: { label: '运行中', tone: 'amber' },
  completed: { label: '已完成', tone: 'cyan' },
  failed: { label: '失败', tone: 'rose' },
};

const RUN_TRIGGER_LABELS: Readonly<Record<MemoryOrganizerRunTrigger, string>> = {
  manual: '手动',
  scheduled: '计划',
};

const HISTORY_FILTER_LABELS: Readonly<Record<MemoryOrganizerHistoryFilter, string>> = {
  all: '全部状态',
  running: RUN_STATUS_CATALOG.running.label,
  completed: RUN_STATUS_CATALOG.completed.label,
  failed: RUN_STATUS_CATALOG.failed.label,
};

const FREQUENCY_LABELS: Readonly<Record<MemoryOrganizerFrequency, string>> = {
  none: '不运行',
  daily: '每天',
  weekly: '每周',
};

const TARGET_SCOPE_LABELS: Readonly<Record<MemoryOrganizerTargetScope, string>> = {
  all: '全部范围',
  global: '仅 Global',
  projects: '全部项目',
  'current-project': '当前项目',
};

const MODE_LABELS: Readonly<Record<MemoryOrganizerMode, string>> = {
  conservative: '保守',
  standard: '标准',
  aggressive: '积极',
};

const ACTION_CATALOG: Readonly<Record<MemoryOrganizerAction, MemoryOrganizerPresentation>> = {
  keep: { label: '保留', tone: 'slate' },
  'merge-into': { label: '合并', tone: 'cyan' },
  delete: { label: '删除', tone: 'rose' },
  'mark-review': { label: '待复核', tone: 'slate' },
  'rewrite-hint': { label: '改写建议', tone: 'slate' },
};

const RISK_CATALOG: Readonly<Record<MemoryOrganizerRisk, MemoryOrganizerPresentation>> = {
  low: { label: '低风险', tone: 'cyan' },
  medium: { label: '中风险', tone: 'slate' },
  high: { label: '高风险', tone: 'amber' },
  protected: { label: '受保护', tone: 'amber' },
};

const APPLY_STATE_CATALOG: Readonly<Record<MemoryOrganizerApplyState, MemoryOrganizerPresentation>> = {
  pending: { label: '待应用', tone: 'slate' },
  applied: { label: '已应用', tone: 'cyan' },
  invalidated: { label: '已失效', tone: 'amber' },
  'not-applicable': { label: '仅建议', tone: 'slate' },
};

const QUOTA_LEVEL_CATALOG: Readonly<Record<MemoryQuotaLevel, MemoryOrganizerPresentation>> = {
  normal: { label: '正常', tone: 'cyan' },
  notice: { label: '留意', tone: 'slate' },
  degraded: { label: '偏低', tone: 'amber' },
  critical: { label: '紧张', tone: 'rose' },
  exhausted: { label: '耗尽', tone: 'rose' },
};

export const MEMORY_ORGANIZER_WEEKDAY_OPTIONS: readonly MemoryOrganizerWeekdayOption[] = [
  { value: 1, label: '周一' },
  { value: 2, label: '周二' },
  { value: 3, label: '周三' },
  { value: 4, label: '周四' },
  { value: 5, label: '周五' },
  { value: 6, label: '周六' },
  { value: 0, label: '周日' },
];

export function memoryOrganizerRunStatusPresentation(
  status: MemoryOrganizerRunStatus,
): MemoryOrganizerPresentation {
  return RUN_STATUS_CATALOG[status];
}

export function memoryOrganizerRunTriggerLabel(trigger: MemoryOrganizerRunTrigger): string {
  return RUN_TRIGGER_LABELS[trigger];
}

export function memoryOrganizerHistoryFilterLabel(filter: MemoryOrganizerHistoryFilter): string {
  return HISTORY_FILTER_LABELS[filter];
}

export function memoryOrganizerFrequencyLabel(frequency: MemoryOrganizerFrequency): string {
  return FREQUENCY_LABELS[frequency];
}

export function memoryOrganizerTargetScopeLabel(scope: MemoryOrganizerTargetScope): string {
  return TARGET_SCOPE_LABELS[scope];
}

export function memoryOrganizerModeLabel(mode: MemoryOrganizerMode): string {
  return MODE_LABELS[mode];
}

export function memoryOrganizerActionPresentation(
  action: MemoryOrganizerAction,
): MemoryOrganizerPresentation {
  return ACTION_CATALOG[action];
}

export function memoryOrganizerRiskPresentation(
  risk: MemoryOrganizerRisk,
): MemoryOrganizerPresentation {
  return RISK_CATALOG[risk];
}

export function memoryOrganizerApplyStatePresentation(
  state: MemoryOrganizerApplyState,
): MemoryOrganizerPresentation {
  return APPLY_STATE_CATALOG[state];
}

export function memoryQuotaLevelPresentation(level: MemoryQuotaLevel): MemoryOrganizerPresentation {
  return QUOTA_LEVEL_CATALOG[level];
}

export function memoryOrganizerRunCanApply(
  run: Pick<MemoryOrganizerRunSummary, 'status'>,
): boolean {
  return run.status === 'completed';
}
