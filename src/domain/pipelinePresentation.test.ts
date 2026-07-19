import { describe, expect, it } from 'vitest';
import {
  pipelineLifecycleActionPresentation,
  pipelineLifecycleCapabilityPresentation,
  pipelineLifecyclePhasePresentation,
  pipelineStagePresentation,
} from './pipelinePresentation';

describe('Pipeline lifecycle presentation', () => {
  it('presents lifecycle phases, actions, apply Stage, and adapter capability', () => {
    expect(pipelineLifecyclePhasePresentation('rejected')).toMatchObject({ label: '审查已打回', tone: 'rose' });
    expect(pipelineLifecycleActionPresentation('complete-stage', 'reviewing').label).toBe('通过审查并完成');
    expect(pipelineLifecycleActionPresentation('complete-stage', 'executing').label).toBe('完成当前阶段');
    expect(pipelineStagePresentation('apply').label).toBe('应用结果');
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
