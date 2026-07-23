import { describe, expect, it } from 'vitest';

import { createCronTaskFixture } from '../mocks/fixtures/cronTaskFixtures';
import {
  appendCronTaskFormHeader,
  createCronTaskForm,
  cronTaskFormToDraft,
  editCronTaskForm,
} from './cronTaskForm';

describe('Cron task form projections', () => {
  it('creates a valid deterministic Bash form draft', () => {
    const form = createCronTaskForm();
    form.name = 'Form Bash task';
    form.bashScript = 'printf form';

    expect(cronTaskFormToDraft(form)).toEqual({
      name: 'Form Bash task',
      description: null,
      cronExpression: '0 9 * * MON-FRI',
      remainingRuns: 1,
      action: { kind: 'bash', script: 'printf form', workingDirectory: null },
    });
  });

  it('projects HTTP and exhausted task forms without sharing nested values', () => {
    const fixture = createCronTaskFixture();
    const httpTask = fixture.tasks.find((task) => task.action.kind === 'http');
    const exhaustedTask = fixture.tasks.find((task) => task.remainingRuns === 0);
    if (!httpTask || !exhaustedTask) throw new Error('Expected HTTP and exhausted Cron fixtures');
    let row = 0;
    const httpForm = editCronTaskForm(httpTask, () => `row-${++row}`);
    httpForm.httpHeaders = appendCronTaskFormHeader(httpForm.httpHeaders, 'row-new');
    httpForm.httpHeaders[0].value = 'changed form value';

    expect(httpForm).toMatchObject({
      mode: 'edit',
      taskId: httpTask.id,
      kind: 'http',
      remainingRunsMode: 'unlimited',
      remainingRuns: '1',
    });
    expect(httpForm.httpHeaders.map((header) => header.rowKey)).toEqual(['row-1', 'row-2', 'row-new']);
    if (httpTask.action.kind !== 'http') throw new Error('Expected HTTP action');
    expect(httpTask.action.headers[0].value).not.toBe('changed form value');

    expect(editCronTaskForm(exhaustedTask, () => 'unused')).toMatchObject({
      remainingRunsMode: 'finite',
      remainingRuns: '1',
    });
  });

  it('converts HTTP and Prompt form variants into detached domain drafts', () => {
    const http = createCronTaskForm();
    http.name = 'HTTP form';
    http.kind = 'http';
    http.remainingRunsMode = 'unlimited';
    http.httpMethod = 'PATCH';
    http.httpUrl = 'https://form.invalid/cron';
    http.httpHeaders = [{ rowKey: 'row-1', name: 'Authorization', value: 'private' }];
    http.httpBody = '{"form":true}';
    expect(cronTaskFormToDraft(http)).toMatchObject({
      remainingRuns: null,
      action: {
        kind: 'http',
        method: 'PATCH',
        url: 'https://form.invalid/cron',
        headers: [{ name: 'Authorization', value: 'private' }],
        body: '{"form":true}',
      },
    });

    const prompt = createCronTaskForm();
    prompt.name = 'Prompt form';
    prompt.kind = 'prompt';
    prompt.prompt = 'Review the form.';
    prompt.promptWorkingDirectory = '/workspace';
    expect(cronTaskFormToDraft(prompt).action).toEqual({
      kind: 'prompt',
      prompt: 'Review the form.',
      workingDirectory: '/workspace',
    });
  });
});
