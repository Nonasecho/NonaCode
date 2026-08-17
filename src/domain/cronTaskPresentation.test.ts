import { describe, expect, it } from 'vitest';

import {
  CRON_HTTP_METHOD_OPTIONS,
  CRON_TASK_KIND_OPTIONS,
  cronHttpMethodPresentation,
  cronTaskKindPresentation,
  cronTaskRemainingRunsSummary,
  cronTaskScheduleSummary,
  cronTaskStatusPresentation,
} from './cronTaskPresentation';

describe('Cron task presentation', () => {
  it('owns complete kind and HTTP method catalogs', () => {
    expect(CRON_TASK_KIND_OPTIONS.map((option) => option.id)).toEqual(['bash', 'http', 'prompt']);
    expect(CRON_HTTP_METHOD_OPTIONS.map((option) => option.id)).toEqual(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
    expect(cronTaskKindPresentation('prompt').labelKey).toBe('cron.kind.prompt');
    expect(cronHttpMethodPresentation('PATCH').labelKey).toBe('cron.http.patchLabel');
  });

  it('projects enabled, disabled, exhausted, schedule, and remaining-run summaries', () => {
    expect(cronTaskStatusPresentation({ enabled: true, remainingRuns: null })).toEqual({
      labelKey: 'cron.status.enabled',
      tone: 'success',
    });
    expect(cronTaskStatusPresentation({ enabled: false, remainingRuns: 3 }).labelKey).toBe('cron.status.disabled');
    expect(cronTaskStatusPresentation({ enabled: false, remainingRuns: 0 }).labelKey).toBe('cron.status.exhausted');
    expect(cronTaskRemainingRunsSummary(null)).toBe('无限次');
    expect(cronTaskRemainingRunsSummary(2)).toBe('剩余 2 次');
    expect(cronTaskScheduleSummary({
      cronExpression: '0 9 * * MON',
      nextRunAt: null,
    })).toContain('暂无下次运行');
  });
});
