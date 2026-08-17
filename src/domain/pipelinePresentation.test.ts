import { describe, expect, it } from 'vitest';
import {
  pipelineLifecycleActionPresentation,
  pipelineLifecycleCapabilityPresentation,
  pipelineLifecyclePhasePresentation,
  pipelineStagePresentation,
} from './pipelinePresentation';

describe('Pipeline lifecycle presentation', () => {
  it('presents lifecycle phases, actions, apply Stage, and adapter capability', () => {
    expect(pipelineLifecyclePhasePresentation('rejected')).toMatchObject({ labelKey: 'pipeline.phase.rejected', tone: 'rose' });
    expect(pipelineLifecycleActionPresentation('complete-stage', 'reviewing').labelKey).toBe('pipeline.action.completeReview');
    expect(pipelineLifecycleActionPresentation('complete-stage', 'executing').labelKey).toBe('pipeline.action.completeStage');
    expect(pipelineStagePresentation('apply').labelKey).toBe('pipeline.stage.apply');
    expect(pipelineLifecycleCapabilityPresentation({
      source: 'mock-scenario',
      execution: 'simulated',
      detail: 'full',
      lifecycleMutations: 'simulated',
    }).description).toMatch(/不会执行真实 Agent/);
    expect(pipelineLifecycleCapabilityPresentation({
      source: 'tauri-ledger',
      execution: 'unavailable',
      detail: 'ledger',
      lifecycleMutations: 'unavailable',
    }).label).toBe('生命周期控制不可用');
  });
});
