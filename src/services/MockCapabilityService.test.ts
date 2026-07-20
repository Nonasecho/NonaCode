import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScenarioRuntime } from '../mocks/scenarioRuntime';
import { MockCapabilityService } from './MockCapabilityService';

describe('MockCapabilityService Tool Dock catalog', () => {
  let runtime: ScenarioRuntime;
  let service: MockCapabilityService;

  beforeEach(() => {
    vi.useFakeTimers();
    runtime = new ScenarioRuntime();
    service = new MockCapabilityService(runtime);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns the approved detached Tool Dock surfaces and launcher actions', async () => {
    const pending = Promise.all([
      service.getToolDockSurfaceCatalog(),
      service.getToolActions(),
    ]);
    await vi.advanceTimersByTimeAsync(30);
    const [catalog, actions] = await pending;

    expect(catalog.revision).toBe(3);
    expect(catalog.surfaces.map((surface) => surface.id)).toEqual(['pipelines', 'tools', 'terminal', 'jobs', 'tunnel']);
    expect(catalog.surfaces.map((surface) => surface.kind)).toEqual(['pipeline', 'launcher', 'terminal', 'background-jobs', 'local-tunnel']);
    expect(catalog.surfaces.slice(2).every((surface) => !surface.defaultOpen)).toBe(true);
    expect(actions.map((action) => [action.id, action.target])).toEqual([
      ['files', 'files'],
      ['git-review', 'git'],
    ]);
    expect(JSON.stringify({ catalog, actions })).toMatch(/terminal|background/i);
    expect(runtime.getEvents()).toEqual([
      'capability.getToolDockSurfaceCatalog',
      'capability.getToolActions',
    ]);

    catalog.surfaces[0].label = 'changed';
    actions[0].title = 'changed';
    const nextPending = Promise.all([
      service.getToolDockSurfaceCatalog(),
      service.getToolActions(),
    ]);
    await vi.advanceTimersByTimeAsync(30);
    const [nextCatalog, nextActions] = await nextPending;
    expect(nextCatalog.surfaces[0].label).toBe('流水线');
    expect(nextActions[0].title).toBe('打开文件');
  });

  it('exposes deterministic operation-specific failure injection', async () => {
    runtime.injectError('capability.getToolDockSurfaceCatalog', new Error('dock catalog failed'));
    await expect(service.getToolDockSurfaceCatalog()).rejects.toThrow('dock catalog failed');
    expect(runtime.getEvents()).toEqual(['capability.getToolDockSurfaceCatalog']);
  });
});
