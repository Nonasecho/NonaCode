import { describe, expect, it } from 'vitest';

import { cronTaskSnapshotValidationError } from '../../domain/cronTask';
import { createCronTaskFixture } from './cronTaskFixtures';

describe('Cron task fixtures', () => {
  it('covers every action kind and finite, unlimited, and exhausted states', () => {
    const fixture = createCronTaskFixture();
    expect(cronTaskSnapshotValidationError(fixture)).toBeNull();
    expect(fixture.tasks.map((task) => task.action.kind)).toEqual(['bash', 'http', 'prompt']);
    expect(fixture.tasks.map((task) => task.remainingRuns)).toEqual([6, null, 0]);
    expect(fixture.tasks[0]).toMatchObject({ enabled: true, nextRunAt: '2026-07-18T00:30:00.000Z' });
    expect(fixture.tasks[1]).toMatchObject({ enabled: false, nextRunAt: null });
    expect(fixture.tasks[2]).toMatchObject({ enabled: false, nextRunAt: null });
  });

  it('returns detached fixtures on every call', () => {
    const first = createCronTaskFixture();
    first.tasks[0].name = 'Changed fixture';
    if (first.tasks[1].action.kind !== 'http') throw new Error('Expected HTTP fixture');
    first.tasks[1].action.headers[0].value = 'changed';
    const second = createCronTaskFixture();
    expect(second.tasks[0].name).toBe('Workspace health check');
    if (second.tasks[1].action.kind !== 'http') throw new Error('Expected HTTP fixture');
    expect(second.tasks[1].action.headers[0].value).toBe('application/json');
  });
});
