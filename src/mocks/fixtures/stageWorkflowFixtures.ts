import type { StageWorkflowState } from '../../domain/stageWorkflow';
import { cloneStageWorkflowState } from '../../domain/stageWorkflow';

const initialStageWorkflowFixture: StageWorkflowState = {
  revision: 1,
  stages: [
    {
      id: 'design',
      enabled: true,
      required: true,
      label: 'Design',
      description: 'Shape the implementation boundary before code changes begin.',
      preferredModelId: 'claude-sonnet',
      skillIds: [],
    },
    {
      id: 'research',
      enabled: true,
      required: false,
      label: 'Research',
      description: 'Collect source-backed evidence for uncertain technical choices.',
      preferredModelId: 'gemini-pro',
      skillIds: ['planning-compass'],
    },
    {
      id: 'coding',
      enabled: true,
      required: true,
      label: 'Coding',
      description: 'Implement the approved scope and its focused tests.',
      preferredModelId: 'gpt-5-codex',
      skillIds: [],
    },
    {
      id: 'audit',
      enabled: false,
      required: false,
      label: 'Audit',
      description: 'Review behavior, regressions, and completion evidence.',
      preferredModelId: 'claude-sonnet',
      skillIds: ['long-context-atlas'],
    },
  ],
};

export function createStageWorkflowFixture(): StageWorkflowState {
  return cloneStageWorkflowState(initialStageWorkflowFixture);
}
