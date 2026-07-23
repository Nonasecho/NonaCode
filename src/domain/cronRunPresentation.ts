import type { CronRun, CronRunStatus, CronRunTrigger } from './cronRun';

export interface CronRunStatusPresentation {
  label: string;
  tone: 'success' | 'danger';
}

export const CRON_RUN_STATUS_OPTIONS: readonly {
  id: CronRunStatus | 'all';
  label: string;
}[] = Object.freeze([
  { id: 'all', label: '全部运行' },
  { id: 'succeeded', label: '成功' },
  { id: 'failed', label: '失败' },
]);

export function cronRunStatusPresentation(status: CronRunStatus): CronRunStatusPresentation {
  switch (status) {
    case 'succeeded': return { label: '成功', tone: 'success' };
    case 'failed': return { label: '失败', tone: 'danger' };
  }
}

export function cronRunTriggerLabel(trigger: CronRunTrigger): string {
  switch (trigger) {
    case 'manual': return '手动模拟';
    case 'retry': return '失败重试';
  }
}

export function cronRunIsFailed(run: Pick<CronRun, 'status'>): boolean {
  return run.status === 'failed';
}

export function cronRunCanRetry(run: Pick<CronRun, 'status' | 'failure'>): boolean {
  return cronRunIsFailed(run) && run.failure?.retryable === true;
}

export function cronRunResultSummary(run: CronRun): string {
  if (run.result) return run.result.summary;
  if (run.failure) return `失败代码：${run.failure.code}${run.failure.retryable ? ' · 可重试' : ''}`;
  return '未记录结果';
}
