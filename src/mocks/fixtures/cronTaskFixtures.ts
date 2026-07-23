import {
  CRON_TASK_CAPABILITIES,
  cloneCronTaskSnapshot,
  cronTaskFromDraft,
  cronTaskSnapshotValidationError,
  type CronTaskSnapshot,
} from '../../domain/cronTask';

const FIXTURE_REFERENCE = new Date('2026-07-18T00:00:00.000Z');

export function createCronTaskFixture(reference: Date = FIXTURE_REFERENCE): CronTaskSnapshot {
  const snapshot: CronTaskSnapshot = {
    catalogRevision: 1,
    capabilities: { ...CRON_TASK_CAPABILITIES },
    tasks: [
      cronTaskFromDraft(
        'cron-workspace-check',
        {
          name: 'Workspace health check',
          description: 'A finite Bash configuration for deterministic workspace checks.',
          cronExpression: '*/30 * * * *',
          remainingRuns: 6,
          action: {
            kind: 'bash',
            script: 'pnpm check:hardcoding\npnpm exec tsc --noEmit --pretty false',
            workingDirectory: '/workspace/nona',
          },
        },
        true,
        '2026-07-17T08:00:00.000Z',
        reference,
      ),
      cronTaskFromDraft(
        'cron-http-summary',
        {
          name: 'Fixture summary request',
          description: 'An unlimited HTTP configuration kept disabled by default.',
          cronExpression: '15 9 * * MON-FRI',
          remainingRuns: null,
          action: {
            kind: 'http',
            method: 'POST',
            url: 'https://fixtures.invalid/api/summary',
            headers: [
              { name: 'Content-Type', value: 'application/json' },
              { name: 'X-Fixture-Token', value: 'fixture-private-value' },
            ],
            body: '{"scope":"workspace"}',
          },
        },
        false,
        '2026-07-17T09:00:00.000Z',
        reference,
      ),
      {
        ...cronTaskFromDraft(
          'cron-prompt-review',
          {
            name: 'Review prompt handoff',
            description: 'An exhausted Prompt configuration retained for inspection.',
            cronExpression: '0 16 * * FRI',
            remainingRuns: 1,
            action: {
              kind: 'prompt',
              prompt: 'Review the current workspace changes and summarize unresolved risks.',
              workingDirectory: '/workspace/nona',
            },
          },
          false,
          '2026-07-17T10:00:00.000Z',
          reference,
        ),
        remainingRuns: 0,
      },
    ],
  };
  const error = cronTaskSnapshotValidationError(snapshot);
  if (error) throw new Error(error);
  return cloneCronTaskSnapshot(snapshot);
}
