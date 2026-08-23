import { describe, expect, it, vi } from 'vitest';
import { MockProviderModelStore } from '../mocks/MockProviderModelStore';
import { ScenarioRuntime, type ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { MockProviderModelSettingsService } from './MockProviderModelSettingsService';

describe('MockProviderModelSettingsService', () => {
  it('uses deterministic operation keys and returns detached state', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const service = new MockProviderModelSettingsService(runtime);

    const first = await service.loadSettings();
    first.providers[0].displayName = 'Changed';
    expect((await service.loadSettings()).providers[0].displayName).toBe('Anthropic');

    await service.mutateSettings({
      action: 'update-provider',
      expectedRevision: 1,
      providerId: 'google',
      displayName: 'Google AI',
      baseUrl: 'https://generativelanguage.googleapis.com',
      protocol: 'openai-completions',
      enabled: true,
    });
    expect(runtime.getEvents()).toEqual([
      'providerSettings.load',
      'providerSettings.load',
      'providerSettings.update-provider',
    ]);
    expect(runtime.delay).toHaveBeenCalledWith(45);
    expect(runtime.delay).toHaveBeenCalledWith(70);
  });

  it('does not leak credentials or import content through events, results, or errors', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const service = new MockProviderModelSettingsService(runtime);
    const secret = 'credential-value-that-must-not-leak';

    const result = await service.mutateSettings({
      action: 'set-credential',
      expectedRevision: 1,
      providerId: 'google',
      secret,
    });
    expect(JSON.stringify(result)).not.toContain(secret);
    expect(JSON.stringify(runtime.getEvents())).not.toContain(secret);

    runtime.injectError('providerSettings.previewImport', new Error('preview unavailable'));
    await expect(service.previewImport({
      sourceText: JSON.stringify({ version: 1, providers: [], credential: secret }),
    })).rejects.toThrow('preview unavailable');
    expect(JSON.stringify(runtime.getEvents())).not.toContain(secret);
  });

  it('keeps canonical state unchanged when a runtime mutation error is injected', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const store = new MockProviderModelStore(runtime);
    const service = new MockProviderModelSettingsService(runtime, store);
    runtime.injectError('providerSettings.update-provider', new Error('save failed'));

    await expect(service.mutateSettings({
      action: 'update-provider',
      expectedRevision: 1,
      providerId: 'google',
      displayName: 'Google AI',
      baseUrl: 'https://generativelanguage.googleapis.com',
      protocol: 'openai-completions',
      enabled: true,
    })).rejects.toThrow('save failed');
    expect(store.read().revision).toBe(1);
    expect(store.read().providers.find((provider) => provider.id === 'google')?.displayName).toBe('Google');
  });

  it('rejects a delayed result after reset and restores fixtures', async () => {
    const runtime = new DeferredRuntime();
    const service = new MockProviderModelSettingsService(runtime);
    const pending = service.loadSettings();
    service.reset();
    runtime.resolveDelay();

    await expect(pending).rejects.toThrow('changed during the operation');
    expect((await immediateLoad(service, runtime)).revision).toBe(1);
  });
});

class DeferredRuntime implements ScenarioRuntimeLike {
  private resolver: (() => void) | null = null;
  private immediate = false;
  private events: string[] = [];

  now(): number { return new Date('2026-07-18T00:00:00.000Z').getTime(); }
  isoNow(): string { return '2026-07-18T00:00:00.000Z'; }
  nextId(prefix: string): string { return `${prefix}-1`; }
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

async function immediateLoad(
  service: MockProviderModelSettingsService,
  runtime: DeferredRuntime,
) {
  runtime.useImmediateDelay();
  return service.loadSettings();
}
