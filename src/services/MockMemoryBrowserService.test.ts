import { describe, expect, it, vi } from 'vitest';
import { createMemoryBrowseInput, createMemoryReadInput } from '../domain/memory';
import { MockMemoryStore } from '../mocks/MockMemoryStore';
import { ScenarioRuntime, type ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { MockMemoryBrowserService } from './MockMemoryBrowserService';

const WORKSPACE = '/mock/workspace';

describe('MockMemoryBrowserService', () => {
  it('logs operation names only and returns detached browse/read output', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const service = new MockMemoryBrowserService(runtime, new MockMemoryStore());
    const page = await service.browse(createMemoryBrowseInput(WORKSPACE, 'private query'));
    const detail = await service.read(createMemoryReadInput(
      WORKSPACE,
      'memory:mock-first-memory-browser',
    ));
    page.items.length = 0;
    detail.aliases.push('changed');
    expect((await service.browse(createMemoryBrowseInput(WORKSPACE))).items).not.toHaveLength(0);
    expect((await service.read(createMemoryReadInput(WORKSPACE, detail.id))).aliases).not.toContain('changed');
    expect(runtime.getEvents()).toEqual([
      'memory.browse', 'memory.read', 'memory.browse', 'memory.read',
    ]);
    expect(JSON.stringify(runtime.getEvents())).not.toContain('private query');
    expect(JSON.stringify(runtime.getEvents())).not.toContain(detail.id);
  });

  it('clones input before the runtime delay', async () => {
    const runtime = new DeferredRuntime();
    const service = new MockMemoryBrowserService(runtime, new MockMemoryStore());
    const input = createMemoryBrowseInput(WORKSPACE, 'typed memory');
    const pending = service.browse(input);
    input.query = 'changed';
    runtime.resolveNext();
    await expect(pending).resolves.toMatchObject({ normalizedQuery: 'typed memory' });
  });

  it('supports independent injected failures and explicit retry', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const service = new MockMemoryBrowserService(runtime, new MockMemoryStore());
    runtime.injectError('memory.read', new Error('simulated Memory read failure'));
    await expect(service.read(createMemoryReadInput(
      WORKSPACE,
      'memory:mock-first-memory-browser',
    ))).rejects.toThrow('simulated Memory read failure');
    runtime.clearError('memory.read');
    await expect(service.read(createMemoryReadInput(
      WORKSPACE,
      'memory:mock-first-memory-browser',
    ))).resolves.toMatchObject({ slug: 'mock-first-memory-browser' });
    expect(runtime.getEvents()).toEqual(['memory.read', 'memory.read']);
  });

  it('rejects delayed browse and read results after reset', async () => {
    const runtime = new DeferredRuntime();
    const service = new MockMemoryBrowserService(runtime, new MockMemoryStore());
    const browse = service.browse(createMemoryBrowseInput(WORKSPACE));
    service.reset();
    runtime.resolveNext();
    await expect(browse).rejects.toThrow('changed during the operation');

    const read = service.read(createMemoryReadInput(WORKSPACE, 'memory:mock-first-memory-browser'));
    service.reset();
    runtime.resolveNext();
    await expect(read).rejects.toThrow('changed during the operation');
  });
});

class DeferredRuntime implements ScenarioRuntimeLike {
  private readonly resolvers: Array<() => void> = [];
  private readonly errors = new Map<string, Error>();
  private readonly events: string[] = [];
  private id = 0;

  now(): number { return new Date('2026-07-22T00:00:00.000Z').getTime(); }
  isoNow(): string { return '2026-07-22T00:00:00.000Z'; }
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
