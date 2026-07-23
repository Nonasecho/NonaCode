import {
  CRON_RUN_CAPABILITIES,
  cloneCronRunSnapshot,
  cronRunSnapshotValidationError,
  projectCronRunOutcome,
  type CronRun,
  type CronRunSnapshot,
} from '../../domain/cronRun';

export function createCronRunFixture(): CronRunSnapshot {
  const runs: CronRun[] = [
    fixtureRun('cron-run-prompt-1', 'cron-prompt-review', 'prompt', '2026-07-17T16:00:00.000Z'),
    fixtureRun('cron-run-http-1', 'cron-http-summary', 'http', '2026-07-17T09:15:00.000Z'),
    fixtureRun('cron-run-bash-1', 'cron-workspace-check', 'bash', '2026-07-17T08:30:00.000Z'),
  ];
  const snapshot: CronRunSnapshot = {
    historyRevision: 1,
    capabilities: { ...CRON_RUN_CAPABILITIES },
    filter: { taskId: null, status: null },
    runs,
  };
  const error = cronRunSnapshotValidationError(snapshot);
  if (error) throw new Error(error);
  return cloneCronRunSnapshot(snapshot);
}

function fixtureRun(
  id: string,
  taskId: string,
  kind: 'bash' | 'http' | 'prompt',
  timestamp: string,
): CronRun {
  const durationMs = kind === 'bash' ? 18 : kind === 'http' ? 24 : 16;
  return {
    id,
    taskId,
    taskRevision: 1,
    attempt: 1,
    trigger: 'manual',
    retryOf: null,
    startedAt: timestamp,
    completedAt: timestamp,
    durationMs,
    handoff: null,
    ...projectCronRunOutcome(kind, timestamp, durationMs),
  };
}
