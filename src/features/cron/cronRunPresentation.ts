import type { CronRun, CronRunStatus } from '../../domain/cronRun';

export interface CronRunStatusPresentation {
  labelKey: string;
  tone: 'success' | 'danger';
}

export const CRON_RUN_STATUS_OPTIONS: readonly {
  id: CronRunStatus | 'all';
  labelKey: string;
}[] = Object.freeze([
  { id: 'all', labelKey: 'cron.allRuns' },
  { id: 'succeeded', labelKey: 'cron.succeeded' },
  { id: 'failed', labelKey: 'cron.failed' },
]);

export function cronRunStatusPresentation(status: CronRunStatus): CronRunStatusPresentation {
  switch (status) {
    case 'succeeded': return { labelKey: 'cron.succeeded', tone: 'success' };
    case 'failed': return { labelKey: 'cron.failed', tone: 'danger' };
  }
}

export function cronRunIsFailed(run: Pick<CronRun, 'status'>): boolean {
  return run.status === 'failed';
}

export function cronRunCanRetry(run: Pick<CronRun, 'status' | 'failure'>): boolean {
  return cronRunIsFailed(run) && run.failure?.retryable === true;
}
