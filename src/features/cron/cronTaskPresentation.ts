import {
  CRON_HTTP_METHODS,
  CRON_TASK_KINDS,
  type CronHttpMethod,
  type CronTask,
  type CronTaskKind,
} from '../../domain/cronTask';

export interface CronTaskPresentationOption<T extends string> {
  id: T;
  labelKey: string;
  descriptionKey: string;
}

export const CRON_TASK_KIND_OPTIONS: readonly CronTaskPresentationOption<CronTaskKind>[] = [
  { id: 'bash', labelKey: 'cron.kind.bash', descriptionKey: 'cron.kind.bashDescription' },
  { id: 'http', labelKey: 'cron.kind.http', descriptionKey: 'cron.kind.httpDescription' },
  { id: 'prompt', labelKey: 'cron.kind.prompt', descriptionKey: 'cron.kind.promptDescription' },
];

export const CRON_HTTP_METHOD_OPTIONS: readonly CronTaskPresentationOption<CronHttpMethod>[] = [
  { id: 'GET', labelKey: 'cron.http.get', descriptionKey: 'cron.http.read' },
  { id: 'POST', labelKey: 'cron.http.post', descriptionKey: 'cron.http.create' },
  { id: 'PUT', labelKey: 'cron.http.put', descriptionKey: 'cron.http.replace' },
  { id: 'PATCH', labelKey: 'cron.http.patchLabel', descriptionKey: 'cron.http.patch' },
  { id: 'DELETE', labelKey: 'cron.http.deleteLabel', descriptionKey: 'cron.http.delete' },
];

export type CronTaskStatusTone = 'neutral' | 'success' | 'warning';

export interface CronTaskStatusPresentation {
  labelKey: string;
  tone: CronTaskStatusTone;
}

export function cronTaskKindPresentation(kind: CronTaskKind): CronTaskPresentationOption<CronTaskKind> {
  return requiredOption(CRON_TASK_KIND_OPTIONS, CRON_TASK_KINDS, kind);
}

export function cronHttpMethodPresentation(
  method: CronHttpMethod,
): CronTaskPresentationOption<CronHttpMethod> {
  return requiredOption(CRON_HTTP_METHOD_OPTIONS, CRON_HTTP_METHODS, method);
}

export function cronTaskStatusPresentation(task: Pick<CronTask, 'enabled' | 'remainingRuns'>): CronTaskStatusPresentation {
  if (task.remainingRuns === 0) return { labelKey: 'cron.status.exhausted', tone: 'warning' };
  return task.enabled
    ? { labelKey: 'cron.status.enabled', tone: 'success' }
    : { labelKey: 'cron.status.disabled', tone: 'neutral' };
}

export function cronTaskRemainingRunsSummary(remainingRuns: number | null): string {
  if (remainingRuns === null) return '无限次';
  if (remainingRuns === 0) return '已耗尽';
  return `剩余 ${remainingRuns} 次`;
}

export function cronTaskScheduleSummary(task: Pick<CronTask, 'cronExpression' | 'nextRunAt'>): string {
  return task.nextRunAt === null
    ? `${task.cronExpression} · 暂无下次运行`
    : `${task.cronExpression} · 下次 ${task.nextRunAt}`;
}

function requiredOption<T extends string>(
  options: readonly CronTaskPresentationOption<T>[],
  values: readonly T[],
  id: T,
): CronTaskPresentationOption<T> {
  const index = values.indexOf(id);
  const option = options[index];
  if (!option || option.id !== id) throw new Error('Cron task presentation catalog is incomplete');
  return option;
}
