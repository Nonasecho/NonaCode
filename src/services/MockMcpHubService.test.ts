import { describe, expect, it, vi } from 'vitest';
import { MockMcpHubStore } from '../mocks/MockMcpHubStore';
import { ScenarioRuntime, type ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { MockMcpHubService } from './MockMcpHubService';

describe('MockMcpHubService', () => {
  it('uses operation-only events and deterministic runtime IDs/timestamps', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const store = new MockMcpHubStore();
    const service = new MockMcpHubService(runtime, store);
    await service.browse({ query: 'private query', categoryId: null });
    const installed = await service.install({
      action: 'install', entryId: 'repo-navigator', expectedRevision: 1,
    });
    expect(installed).toMatchObject({
      revision: 2,
      entry: { installationStatus: 'installed', installedAt: '2026-07-18T00:00:00.000Z' },
    });
    expect(runtime.getEvents()).toEqual(['mcpHub.browse', 'mcpHub.install']);
    const events = JSON.stringify(runtime.getEvents());
    expect(events).not.toContain('private query');
    expect(events).not.toContain('repo-navigator');
  });

  it('makes installing observable during delay and returns detached output', async () => {
    const runtime = new DeferredRuntime();
    const store = new MockMcpHubStore();
    const service = new MockMcpHubService(runtime, store);
    const pending = service.install({
      action: 'install', entryId: 'repo-navigator', expectedRevision: 1,
    });
    const installing = store.read();
    expect(installing.revision).toBe(1);
    expect(installing.entries.find((entry) => entry.id === 'repo-navigator')?.installationStatus)
      .toBe('installing');
    runtime.resolveNext();
    const installed = await pending;
    installed.entry.name = 'Changed';
    expect(store.read().entries[0].name).toBe('Repo Navigator');
  });

  it('clones browse input before delay', async () => {
    const runtime = new DeferredRuntime();
    const service = new MockMcpHubService(runtime, new MockMcpHubStore());
    const input = { query: 'repo', categoryId: null as string | null };
    const pending = service.browse(input);
    input.query = 'schema';
    runtime.resolveNext();
    await expect(pending).resolves.toMatchObject({
      normalizedQuery: 'repo',
      entries: [{ id: 'repo-navigator' }],
    });
  });

  it('rolls injected failures back and allows explicit retry', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const store = new MockMcpHubStore();
    const service = new MockMcpHubService(runtime, store);
    runtime.injectError('mcpHub.install', new Error('simulated install failure'));
    await expect(service.install({
      action: 'install', entryId: 'repo-navigator', expectedRevision: 1,
    })).rejects.toThrow('simulated install failure');
    const rolledBack = store.read();
    expect(rolledBack.revision).toBe(1);
    expect(rolledBack.entries.find((entry) => entry.id === 'repo-navigator')?.installationStatus)
      .toBe('available');
    runtime.clearError('mcpHub.install');
    await expect(service.install({
      action: 'install', entryId: 'repo-navigator', expectedRevision: 1,
    })).resolves.toMatchObject({ revision: 2, entry: { installationStatus: 'installed' } });
    expect(runtime.getEvents()).toEqual(['mcpHub.install', 'mcpHub.install']);
  });

  it('logs rejected valid invocations and prevents delayed commit after reset', async () => {
    const immediate = new ScenarioRuntime();
    vi.spyOn(immediate, 'delay').mockResolvedValue();
    const service = new MockMcpHubService(immediate, new MockMcpHubStore());
    await expect(service.install({
      action: 'install', entryId: 'schema-lens', expectedRevision: 1,
    })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(immediate.getEvents()).toEqual(['mcpHub.install']);

    const runtime = new DeferredRuntime();
    const store = new MockMcpHubStore();
    const resetting = new MockMcpHubService(runtime, store);
    const pending = resetting.install({
      action: 'install', entryId: 'repo-navigator', expectedRevision: 1,
    });
    resetting.reset();
    runtime.resolveNext();
    await expect(pending).rejects.toThrow('changed during the operation');
    const resetState = store.read();
    expect(resetState.revision).toBe(1);
    expect(resetState.entries.find((entry) => entry.id === 'repo-navigator')?.installationStatus)
      .toBe('available');
  });

  it('returns detached capability metadata', () => {
    const service = new MockMcpHubService(new ScenarioRuntime());
    const first = service.getCapabilities();
    expect(first).toMatchObject({ installation: 'simulated', networkAccess: 'disabled' });
    expect(service.getCapabilities()).not.toBe(first);
  });
});

class DeferredRuntime implements ScenarioRuntimeLike {
  private readonly resolvers: Array<() => void> = [];
  private readonly errors = new Map<string, Error>();
  private readonly events: string[] = [];
  private id = 0;

  now(): number { return new Date('2026-07-18T00:00:00.000Z').getTime(); }
  isoNow(): string { return '2026-07-18T00:00:00.000Z'; }
  nextId(prefix: string): string { this.id += 1; return `${prefix}-${this.id}`; }
  delay(): Promise<void> { return new Promise((resolve) => this.resolvers.push(resolve)); }
  reset(): void {}
  step(): void {}
  injectError(operation: string, error: Error): void { this.errors.set(operation, error); }
  clearError(operation: string): void { this.errors.delete(operation); }
  maybeThrow(operation: string): void { const error = this.errors.get(operation); if (error) throw error; }
  logEvent(event: string): void { this.events.push(event); }
  getEvents(): readonly string[] { return [...this.events]; }
  resolveNext(): void { this.resolvers.shift()?.(); }
}
