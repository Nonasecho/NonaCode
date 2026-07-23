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
    expect(cronTaskKindPresentation('prompt').label).toBe('Prompt');
    expect(cronHttpMethodPresentation('PATCH').label).toBe('PATCH');
  });

  it('projects enabled, disabled, exhausted, schedule, and remaining-run summaries', () => {
    expect(cronTaskStatusPresentation({ enabled: true, remainingRuns: null })).toEqual({
      label: '已启用',
      tone: 'success',
    });
    expect(cronTaskStatusPresentation({ enabled: false, remainingRuns: 3 }).label).toBe('已停用');
    expect(cronTaskStatusPresentation({ enabled: false, remainingRuns: 0 }).label).toBe('已耗尽');
    expect(cronTaskRemainingRunsSummary(null)).toBe('无限次');
    expect(cronTaskRemainingRunsSummary(2)).toBe('剩余 2 次');
    expect(cronTaskScheduleSummary({
      cronExpression: '0 9 * * MON',
      nextRunAt: null,
    })).toContain('暂无下次运行');
  });
});
