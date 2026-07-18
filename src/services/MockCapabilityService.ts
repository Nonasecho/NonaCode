import type { CapabilityService } from '../contracts/CapabilityService';
import type {
  CapabilityCatalog,
  PipelineQuickPrompt,
  QuickAction,
  RecentThread,
  ToolAction,
} from '../domain/capability';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import {
  pipelineQuickPromptFixture,
  quickActionFixture,
  recentThreadFixture,
  toolActionFixture,
} from '../mocks/fixtures/capabilityFixtures';

export class MockCapabilityService implements CapabilityService {
  constructor(private readonly runtime: ScenarioRuntimeLike) {}

  async getQuickActions(): Promise<QuickAction[]> {
    this.runtime.logEvent('capability.getQuickActions');
    this.runtime.maybeThrow('capability.getQuickActions');
    await this.runtime.delay(30);
    return quickActionFixture.map((action) => ({ ...action }));
  }

  async getToolActions(): Promise<ToolAction[]> {
    this.runtime.logEvent('capability.getToolActions');
    this.runtime.maybeThrow('capability.getToolActions');
    await this.runtime.delay(30);
    return toolActionFixture.map((action) => ({ ...action }));
  }

  async getRecentThreads(): Promise<RecentThread[]> {
    this.runtime.logEvent('capability.getRecentThreads');
    this.runtime.maybeThrow('capability.getRecentThreads');
    await this.runtime.delay(30);
    return recentThreadFixture.map((thread) => ({ ...thread }));
  }

  async getPipelineQuickPrompt(): Promise<PipelineQuickPrompt> {
    this.runtime.logEvent('capability.getPipelineQuickPrompt');
    this.runtime.maybeThrow('capability.getPipelineQuickPrompt');
    await this.runtime.delay(30);
    return { ...pipelineQuickPromptFixture };
  }
}
