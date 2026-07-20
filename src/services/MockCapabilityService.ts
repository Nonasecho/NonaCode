import type { CapabilityService } from '../contracts/CapabilityService';
import type {
  CapabilityCatalog,
  PipelineQuickPrompt,
  QuickAction,
  RecentThread,
  ToolAction,
} from '../domain/capability';
import { assertToolActionCatalog, cloneToolAction } from '../domain/capability';
import {
  assertToolDockSurfaceCatalog,
  cloneToolDockSurfaceCatalog,
  type ToolDockSurfaceCatalog,
} from '../domain/toolDock';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import {
  pipelineQuickPromptFixture,
  quickActionFixture,
  recentThreadFixture,
  toolActionFixture,
  toolDockSurfaceCatalogFixture,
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
    assertToolActionCatalog(toolActionFixture);
    return toolActionFixture.map(cloneToolAction);
  }

  async getToolDockSurfaceCatalog(): Promise<ToolDockSurfaceCatalog> {
    this.runtime.logEvent('capability.getToolDockSurfaceCatalog');
    this.runtime.maybeThrow('capability.getToolDockSurfaceCatalog');
    await this.runtime.delay(30);
    assertToolDockSurfaceCatalog(toolDockSurfaceCatalogFixture);
    return cloneToolDockSurfaceCatalog(toolDockSurfaceCatalogFixture);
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
