import { describe, expect, it } from 'vitest';
import { stageWorkflowStateValidationError } from '../../domain/stageWorkflow';
import { createStageWorkflowFixture } from './stageWorkflowFixtures';

describe('stageWorkflowFixtures', () => {
  it('owns detached deterministic design, research, coding, and audit defaults', () => {
    const first = createStageWorkflowFixture();
    const second = createStageWorkflowFixture();
    expect(stageWorkflowStateValidationError(first)).toBeNull();
    expect(first.stages.map((stage) => stage.id)).toEqual(['design', 'research', 'coding', 'audit']);
    first.stages[0].label = 'Changed';
    expect(second.stages[0].label).toBe('Design');
  });
});
