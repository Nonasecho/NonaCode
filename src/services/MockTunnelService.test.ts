import { describe, expect, it, vi } from 'vitest';
import { MockTunnelStore } from '../mocks/MockTunnelStore';
import { ScenarioRuntime, type ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { MockTunnelService } from './MockTunnelService';

function createService(runtime: ScenarioRuntimeLike = new ScenarioRuntime()) {
  const store = new MockTunnelStore(() => ({ revision: 1, tunnel: null }));
  const service = new MockTunnelService(runtime, store);
  return { service, store };
}

describe('MockTunnelService', () => {
  it('uses deterministic ID/time/URL and content-free events', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const { service } = createService(runtime);
    const created = await service.create({
      action: 'create-tunnel',
      workspacePath: '/private/workspace',
      expectedRevision: 1,
      localPort: 49_999,
    });
    expect(created.tunnel).toMatchObject({
      id: 'local-tunnel-1',
      localPort: 49_999,
      publicUrl: 'https://local-tunnel.preview.invalid/local-tunnel-1',
      createdAt: '2026-07-18T00:00:00.000Z',
      status: 'active',
    });
    await service.stop({
      action: 'stop-tunnel',
      workspacePath: '/private/workspace',
      expectedRevision: created.revision,
      tunnelId: created.tunnel!.id,
    });
    expect(runtime.getEvents()).toEqual(['tunnel.create', 'tunnel.stop']);
    const events = JSON.stringify(runtime.getEvents());
    expect(events).not.toContain('/private/workspace');
    expect(events).not.toContain('49999');
    expect(events).not.toContain('local-tunnel-1');
  });

  it('clones every input before delay and returns detached snapshots', async () => {
    const runtime = new DeferredRuntime();
    const { service } = createService(runtime);
    const loadInput = { workspacePath: '/workspace' };
    const loading = service.load(loadInput);
    loadInput.workspacePath = '/mutated-workspace';
    runtime.resolveDelay();
    await expect(loading).resolves.toMatchObject({ workspacePath: '/workspace', revision: 1 });

    const createInput = {
      action: 'create-tunnel',
      workspacePath: '/workspace',
      expectedRevision: 1,
      localPort: 8_080,
    } as const;
    const pending = service.create(createInput);
    (createInput as { localPort: number }).localPort = 9_999;
    runtime.resolveDelay();
    const snapshot = await pending;
    expect(snapshot.tunnel!.localPort).toBe(8_080);

    const stopInput = {
      action: 'stop-tunnel',
      workspacePath: '/workspace',
      expectedRevision: snapshot.revision,
      tunnelId: snapshot.tunnel!.id,
    } as const;
    const stopping = service.stop(stopInput);
    (stopInput as { tunnelId: string }).tunnelId = 'mutated-tunnel-id';
    runtime.resolveDelay();
    await expect(stopping).resolves.toMatchObject({
      revision: 3,
      tunnel: { id: snapshot.tunnel!.id, status: 'stopped' },
    });

    snapshot.tunnel!.localPort = 4_444;
    runtime.useImmediateDelay();
    expect((await service.load({ workspacePath: '/workspace' })).tunnel!.localPort).toBe(8_080);
  });

  it('keeps state unchanged on injected errors and rejects work after reset', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const { service, store } = createService(runtime);
    runtime.injectError('tunnel.create', new Error('simulated create failure'));
    await expect(service.create({
      action: 'create-tunnel',
      workspacePath: '/workspace',
      expectedRevision: 1,
      localPort: 8_080,
    })).rejects.toThrow('simulated create failure');
    expect(store.read('/workspace')).toMatchObject({ revision: 1, tunnel: null });

    const deferred = new DeferredRuntime();
    const resetting = createService(deferred);
    const create = resetting.service.create({
      action: 'create-tunnel',
      workspacePath: '/workspace',
      expectedRevision: 1,
      localPort: 8_080,
    });
    resetting.service.reset();
    deferred.resolveDelay();
    await expect(create).rejects.toThrow('changed during the operation');
    expect(resetting.store.read('/workspace')).toMatchObject({ revision: 1, tunnel: null });
  });

  it('returns detached capability metadata', () => {
    const { service } = createService();
    const first = service.getCapabilities();
    expect(first).toMatchObject({ exposure: 'simulated', networkExposure: 'disabled' });
    expect(service.getCapabilities()).not.toBe(first);
  });
});

class DeferredRuntime implements ScenarioRuntimeLike {
  private resolver: (() => void) | null = null;
  private immediate = false;
  private id = 0;
  private readonly events: string[] = [];

  now(): number { return new Date('2026-07-18T00:00:00.000Z').getTime(); }
  isoNow(): string { return '2026-07-18T00:00:00.000Z'; }
  nextId(prefix: string): string { this.id += 1; return `${prefix}-${this.id}`; }
  delay(): Promise<void> {
    if (this.immediate) return Promise.resolve();
    return new Promise((resolve) => { this.resolver = resolve; });
  }
  reset(): void {}
  step(): void {}
  injectError(): void {}
  clearError(): void {}
  maybeThrow(): void {}
  logEvent(event: string): void { this.events.push(event); }
  getEvents(): readonly string[] { return [...this.events]; }
  resolveDelay(): void { this.resolver?.(); this.resolver = null; }
  useImmediateDelay(): void { this.immediate = true; }
}
