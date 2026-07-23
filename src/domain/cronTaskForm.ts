import {
  normalizeCronTaskDraft,
  type CronHttpHeader,
  type CronHttpMethod,
  type CronTask,
  type CronTaskAction,
  type CronTaskDraft,
  type CronTaskKind,
} from './cronTask';

export const CRON_TASK_FORM_URL_PLACEHOLDER = 'https://example.invalid/api';

export interface CronTaskFormHeaderRow extends CronHttpHeader {
  rowKey: string;
}

export interface CronTaskFormModel {
  mode: 'create' | 'edit';
  taskId: string | null;
  name: string;
  description: string;
  cronExpression: string;
  remainingRunsMode: 'finite' | 'unlimited';
  remainingRuns: string;
  initialEnabled: boolean;
  kind: CronTaskKind;
  bashScript: string;
  bashWorkingDirectory: string;
  httpMethod: CronHttpMethod;
  httpUrl: string;
  httpHeaders: CronTaskFormHeaderRow[];
  httpBody: string;
  prompt: string;
  promptWorkingDirectory: string;
}

export function createCronTaskForm(): CronTaskFormModel {
  return {
    mode: 'create',
    taskId: null,
    name: '',
    description: '',
    cronExpression: '0 9 * * MON-FRI',
    remainingRunsMode: 'finite',
    remainingRuns: '1',
    initialEnabled: false,
    kind: 'bash',
    bashScript: '',
    bashWorkingDirectory: '',
    httpMethod: 'GET',
    httpUrl: '',
    httpHeaders: [],
    httpBody: '',
    prompt: '',
    promptWorkingDirectory: '',
  };
}

export function editCronTaskForm(
  task: CronTask,
  nextHeaderRowKey: () => string,
): CronTaskFormModel {
  const form = createCronTaskForm();
  form.mode = 'edit';
  form.taskId = task.id;
  form.name = task.name;
  form.description = task.description ?? '';
  form.cronExpression = task.cronExpression;
  form.remainingRunsMode = task.remainingRuns === null ? 'unlimited' : 'finite';
  form.remainingRuns = task.remainingRuns === null ? '1' : String(Math.max(task.remainingRuns, 1));
  form.kind = task.action.kind;
  if (task.action.kind === 'bash') {
    form.bashScript = task.action.script;
    form.bashWorkingDirectory = task.action.workingDirectory ?? '';
  } else if (task.action.kind === 'http') {
    form.httpMethod = task.action.method;
    form.httpUrl = task.action.url;
    form.httpHeaders = task.action.headers.map((header) => ({
      ...header,
      rowKey: nextHeaderRowKey(),
    }));
    form.httpBody = task.action.body ?? '';
  } else {
    form.prompt = task.action.prompt;
    form.promptWorkingDirectory = task.action.workingDirectory ?? '';
  }
  return form;
}

export function appendCronTaskFormHeader(
  current: readonly CronTaskFormHeaderRow[],
  rowKey: string,
): CronTaskFormHeaderRow[] {
  return [...current, { rowKey, name: '', value: '' }];
}

export function cronTaskFormToDraft(form: CronTaskFormModel): CronTaskDraft {
  let action: CronTaskAction;
  if (form.kind === 'bash') {
    action = {
      kind: 'bash',
      script: form.bashScript,
      workingDirectory: form.bashWorkingDirectory || null,
    };
  } else if (form.kind === 'http') {
    action = {
      kind: 'http',
      method: form.httpMethod,
      url: form.httpUrl,
      headers: form.httpHeaders.map(({ name, value }) => ({ name, value })),
      body: form.httpBody || null,
    };
  } else {
    action = {
      kind: 'prompt',
      prompt: form.prompt,
      workingDirectory: form.promptWorkingDirectory || null,
    };
  }
  return normalizeCronTaskDraft({
    name: form.name,
    description: form.description || null,
    cronExpression: form.cronExpression,
    remainingRuns: form.remainingRunsMode === 'unlimited' ? null : Number(form.remainingRuns),
    action,
  });
}
