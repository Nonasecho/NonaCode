import { describe, expect, it, vi } from 'vitest';
import {
  createSkillLibraryEnablementInput,
  createSkillLibraryImportInput,
  createSkillLibraryPreviewInput,
} from '../domain/skillLibrary';
import { MockSkillLibraryStore } from '../mocks/MockSkillLibraryStore';
import { ScenarioRuntime, type ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { MockSkillLibraryService } from './MockSkillLibraryService';

describe('MockSkillLibraryService', () => {
  it('uses operation-only events and deterministic runtime values without path leakage', async () => {
    const runtime = immediateRuntime();
    const service = new MockSkillLibraryService(runtime, new MockSkillLibraryStore());
    const privatePath = 'C:/private/team/dependency-notes';
    await service.load();
    await service.loadPreview(createSkillLibraryPreviewInput('planning-compass', 1));
    const enabled = await service.setEnablement(
      createSkillLibraryEnablementInput('enable', 'release-notes', 1),
    );
    const imported = await service.importSkill(createSkillLibraryImportInput(privatePath, 1));
    expect(enabled).toMatchObject({ skill: { revision: 2, updatedAt: '2026-07-18T00:00:00.000Z' } });
    expect(imported).toMatchObject({
      catalogRevision: 2,
      skill: { id: 'skill-3', installedAt: '2026-07-18T00:00:00.000Z' },
    });
    expect(runtime.getEvents()).toEqual([
      'skillLibrary.load',
      'skillLibrary.preview',
      'skillLibrary.enable',
      'skillLibrary.import',
    ]);
    expect(JSON.stringify(runtime.getEvents())).not.toContain('release-notes');
    expect(JSON.stringify(runtime.getEvents())).not.toContain(privatePath);
    expect(JSON.stringify(imported)).not.toContain(privatePath);
  });

  it('logs no event for structurally invalid input and one event for a valid rejected call', async () => {
    const runtime = immediateRuntime();
    const service = new MockSkillLibraryService(runtime);
    await expect(service.setEnablement({
      action: 'enable',
      skillId: 'bad id',
      expectedSkillRevision: 1,
    })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(runtime.getEvents()).toEqual([]);
    await expect(service.setEnablement(
      createSkillLibraryEnablementInput('disable', 'planning-compass', 1),
    )).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(runtime.getEvents()).toEqual(['skillLibrary.disable']);
  });

  it('allows unrelated target operations to overlap and returns detached output', async () => {
    const runtime = new DeferredRuntime();
    const store = new MockSkillLibraryStore();
    const service = new MockSkillLibraryService(runtime, store);
    const enabling = service.setEnablement(
      createSkillLibraryEnablementInput('enable', 'release-notes', 1),
    );
    const disabling = service.setEnablement(
      createSkillLibraryEnablementInput('disable', 'change-review', 1),
    );
    expect(runtime.pendingCount()).toBe(2);
    runtime.resolveNext();
    runtime.resolveNext();
    const [enabled, disabled] = await Promise.all([enabling, disabling]);
    expect(enabled.skill.enabled).toBe(true);
    expect(disabled.skill.enabled).toBe(false);
    enabled.skill.name = 'Changed';
    expect(store.read().skills.find((skill) => skill.id === 'release-notes')?.name).toBe('Release Notes');
    expect(runtime.getEvents()).toEqual(['skillLibrary.enable', 'skillLibrary.disable']);
  });

  it('rolls failures back, sanitizes import errors, and supports explicit retry', async () => {
    const runtime = immediateRuntime();
    const store = new MockSkillLibraryStore();
    const service = new MockSkillLibraryService(runtime, store);
    runtime.injectError('skillLibrary.enable', new Error('simulated enable failure'));
    await expect(service.setEnablement(
      createSkillLibraryEnablementInput('enable', 'release-notes', 1),
    )).rejects.toThrow('simulated enable failure');
    expect(store.read().skills.find((skill) => skill.id === 'release-notes')).toMatchObject({
      enabled: false,
      revision: 1,
    });
    runtime.clearError('skillLibrary.enable');
    await expect(service.setEnablement(
      createSkillLibraryEnablementInput('enable', 'release-notes', 1),
    )).resolves.toMatchObject({ skill: { enabled: true, revision: 2 } });

    const privatePath = 'C:/private/team/release-gate';
    runtime.injectError('skillLibrary.import', new Error(`failure at ${privatePath}`));
    const importError = await service.importSkill(createSkillLibraryImportInput(privatePath, 1))
      .then(() => null, (cause: unknown) => cause as Error);
    expect(importError?.message).toBe('Skill import did not complete');
    expect(importError?.message).not.toContain(privatePath);
    expect(JSON.stringify(store.read())).not.toContain(privatePath);
    runtime.clearError('skillLibrary.import');
    await expect(service.importSkill(createSkillLibraryImportInput(privatePath, 1)))
      .resolves.toMatchObject({ catalogRevision: 2, skill: { name: 'Release Gate' } });
  });

  it('prevents delayed commits after reset and exposes detached capabilities', async () => {
    const runtime = new DeferredRuntime();
    const store = new MockSkillLibraryStore();
    const service = new MockSkillLibraryService(runtime, store);
    const pending = service.setEnablement(
      createSkillLibraryEnablementInput('enable', 'release-notes', 1),
    );
    service.reset();
    runtime.resolveNext();
    await expect(pending).rejects.toThrow('changed during the operation');
    expect(store.read().skills.find((skill) => skill.id === 'release-notes')).toMatchObject({
      enabled: false,
      revision: 1,
    });
    const capabilities = service.getCapabilities();
    expect(capabilities).toMatchObject({
      persistence: 'session-only',
      filesystemAccess: 'disabled',
      networkAccess: 'disabled',
      packageExecution: 'disabled',
    });
    expect(service.getCapabilities()).not.toBe(capabilities);
  });
});

function immediateRuntime(): ScenarioRuntime {
  const runtime = new ScenarioRuntime();
  vi.spyOn(runtime, 'delay').mockResolvedValue();
  return runtime;
}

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
  pendingCount(): number { return this.resolvers.length; }
  resolveNext(): void { this.resolvers.shift()?.(); }
}
