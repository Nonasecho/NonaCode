import {
  CRON_HTTP_METHODS,
  CRON_TASK_KINDS,
  type CronHttpMethod,
  type CronTask,
  type CronTaskKind,
} from './cronTask';

export interface CronTaskPresentationOption<T extends string> {
  id: T;
  label: string;
  description: string;
}

export const CRON_TASK_KIND_OPTIONS: readonly CronTaskPresentationOption<CronTaskKind>[] = [
  { id: 'bash', label: 'Bash', description: '保存脚本配置，不在主机执行' },
  { id: 'http', label: 'HTTP', description: '保存请求配置，不访问网络' },
  { id: 'prompt', label: 'Prompt', description: '保存提示词，不调用模型' },
];

export const CRON_HTTP_METHOD_OPTIONS: readonly CronTaskPresentationOption<CronHttpMethod>[] = [
  { id: 'GET', label: 'GET', description: '读取请求' },
  { id: 'POST', label: 'POST', description: '创建请求' },
  { id: 'PUT', label: 'PUT', description: '替换请求' },
  { id: 'PATCH', label: 'PATCH', description: '部分更新请求' },
  { id: 'DELETE', label: 'DELETE', description: '删除请求' },
];

export type CronTaskStatusTone = 'neutral' | 'success' | 'warning';

export interface CronTaskStatusPresentation {
  label: string;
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
  if (task.remainingRuns === 0) return { label: '已耗尽', tone: 'warning' };
  return task.enabled
    ? { label: '已启用', tone: 'success' }
    : { label: '已停用', tone: 'neutral' };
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
