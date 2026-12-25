import type { RequestedAction, TaskConstraint } from '../../domain/autoWork';

export type ComposerTaskModeId = Extract<RequestedAction, 'auto' | 'plan' | 'answer'>;

export interface ComposerTaskModeItem {
  id: ComposerTaskModeId;
  labelKey: string;
  descriptionKey: string;
}

export const COMPOSER_TASK_MODES: readonly ComposerTaskModeItem[] = [
  {
    id: 'auto',
    labelKey: 'chat.composer.taskMode.auto',
    descriptionKey: 'chat.composer.taskMode.autoDesc',
  },
  {
    id: 'plan',
    labelKey: 'chat.composer.taskMode.plan',
    descriptionKey: 'chat.composer.taskMode.planDesc',
  },
  {
    id: 'answer',
    labelKey: 'chat.composer.taskMode.answer',
    descriptionKey: 'chat.composer.taskMode.answerDesc',
  },
];

export function resolveComposerTaskModeId(constraint: TaskConstraint | undefined): ComposerTaskModeId {
  if (constraint?.requestedAction === 'plan') {
    return 'plan';
  }
  if (constraint?.requestedAction === 'answer') {
    return 'answer';
  }
  return 'auto';
}

export function taskConstraintForComposerMode(modeId: ComposerTaskModeId): TaskConstraint | undefined {
  if (modeId === 'auto') {
    return undefined;
  }
  return {
    requestedAction: modeId,
    reviewPolicy: 'auto',
  };
}
