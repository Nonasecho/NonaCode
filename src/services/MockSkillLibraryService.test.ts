import { describe, expect, it, vi } from 'vitest';
import {
  createSkillLibraryEnablementInput,
  createSkillLibraryImportInput,
  createSkillLibraryPreviewInput,
} from '../domain/skillLibrary';
import {
  createSkillLibraryCreateInput,
  createSkillLibraryDeleteInput,
  createSkillLibraryPackageInput,
  createSkillLibraryValidationInput,
} from '../domain/skillAuthoring';
import { MockProviderModelStore } from '../mocks/MockProviderModelStore';
import { MockSkillLibraryStore } from '../mocks/MockSkillLibraryStore';
import { MockStageWorkflowStore } from '../mocks/MockStageWorkflowStore';
import { createSkillLibraryFixture } from '../mocks/fixtures/skillLibraryFixtures';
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

  it('runs authoring, active validation, packaging, and deletion with operation-only events', async () => {
    const runtime = immediateRuntime();
    const service = new MockSkillLibraryService(runtime, new MockSkillLibraryStore());
    const created = await service.createSkill(createSkillLibraryCreateInput({
      expectedCatalogRevision: 1,
      id: 'review-guide',
      name: 'Review Guide',
      description: 'Reviews a focused change against current project contracts.',
      version: '1.0.0',
      tags: ['review', 'evidence'],
      markdown: '# Review Guide\n\nReview current evidence and report only actionable findings.',
    }));
    const validated = await service.validateSkill(createSkillLibraryValidationInput('review-guide', 1));
    const artifact = await service.packageSkill(createSkillLibraryPackageInput('review-guide', 2, 2));
    const deleted = await service.deleteSkill(createSkillLibraryDeleteInput('review-guide', 2, 2));
    expect(created).toMatchObject({ catalogRevision: 2, skill: { id: 'review-guide', revision: 1 } });
    expect(validated).toMatchObject({ skill: { revision: 2, health: 'ready' }, report: { status: 'valid' } });
    expect(artifact).toMatchObject({ skillId: 'review-guide', skillRevision: 2, previewRevision: 2 });
    expect(deleted).toEqual({ catalogRevision: 3, removedSkillId: 'review-guide', removedSkillRevision: 2 });
    expect(runtime.getEvents()).toEqual([
      'skillLibrary.create',
      'skillLibrary.validate',
      'skillLibrary.package',
      'skillLibrary.delete',
    ]);
  });

  it('maps active warning and invalid reports while protecting always-on state', async () => {
    const runtime = immediateRuntime();
    const fixture = createSkillLibraryFixture();
    for (const skillId of ['change-review', 'planning-compass']) {
      const preview = fixture.previews.find((candidate) => candidate.skillId === skillId);
      if (!preview) throw new Error('Expected ' + skillId + ' preview');
      preview.markdown = null;
    }
    const store = new MockSkillLibraryStore(() => fixture);
    const service = new MockSkillLibraryService(runtime, store);

    const warning = await service.validateSkill(
      createSkillLibraryValidationInput('release-notes', 1),
    );
    expect(warning).toMatchObject({
      skill: { revision: 2, health: 'needs-attention' },
      preview: { skillRevision: 2 },
      report: {
        status: 'warning',
        diagnostics: [{ severity: 'warning', code: 'fixture-warning' }],
      },
    });

    const invalid = await service.validateSkill(
      createSkillLibraryValidationInput('change-review', 1),
    );
    expect(invalid).toMatchObject({
      skill: { revision: 2, health: 'invalid', enabled: false },
      preview: { skillRevision: 2 },
      report: {
        status: 'invalid',
        diagnostics: [
          { severity: 'error', code: 'missing-heading' },
          { severity: 'error', code: 'missing-instructions' },
        ],
      },
    });

    await expect(service.validateSkill(
      createSkillLibraryValidationInput('planning-compass', 1),
    )).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      message: 'Always-on Skill validation must remain valid',
    });
    expect(store.read().skills.find((skill) => skill.id === 'planning-compass')).toMatchObject({
      revision: 1,
      enabled: true,
      health: 'ready',
    });
    expect(runtime.getEvents()).toEqual([
      'skillLibrary.validate',
      'skillLibrary.validate',
      'skillLibrary.validate',
    ]);
  });

  it('retains the prior Skill on injected K03 failures and permits explicit retry', async () => {
    const runtime = immediateRuntime();
    const store = new MockSkillLibraryStore();
    const service = new MockSkillLibraryService(runtime, store);
    runtime.injectError('skillLibrary.create', new Error('create failed'));
    const input = createSkillLibraryCreateInput({
      expectedCatalogRevision: 1,
      id: 'retry-guide',
      name: 'Retry Guide',
      description: 'Keeps a failed authoring attempt available for an explicit retry.',
      version: '1.0.0',
      tags: ['retry'],
      markdown: '# Retry Guide\n\nRetry only after the current failure is visible.',
    });
    await expect(service.createSkill(input)).rejects.toThrow('create failed');
    expect(store.read().catalogRevision).toBe(1);
    runtime.clearError('skillLibrary.create');
    await expect(service.createSkill(input)).resolves.toMatchObject({
      catalogRevision: 2,
      skill: { id: 'retry-guide' },
    });

    runtime.injectError('skillLibrary.validate', new Error('validate failed'));
    await expect(service.validateSkill(createSkillLibraryValidationInput('retry-guide', 1)))
      .rejects.toThrow('validate failed');
    expect(store.read().skills.find((skill) => skill.id === 'retry-guide')).toMatchObject({
      revision: 1,
      health: 'ready',
    });
    runtime.clearError('skillLibrary.validate');
    await expect(service.validateSkill(createSkillLibraryValidationInput('retry-guide', 1)))
      .resolves.toMatchObject({ skill: { revision: 2 } });
  });

  it('rejects a bound user-controlled Skill without mutating the canonical library', async () => {
    const runtime = immediateRuntime();
    const skillStore = new MockSkillLibraryStore();
    const providerStore = new MockProviderModelStore(runtime);
    const stageStore = new MockStageWorkflowStore(providerStore, skillStore);
    const stageSnapshot = stageStore.read('/workspace/review');
    const design = stageSnapshot.stages.find((stage) => stage.id === 'design');
    if (!design) throw new Error('Expected Design Stage');
    stageStore.mutate({
      action: 'update-stage',
      workspacePath: stageSnapshot.workspacePath,
      expectedRevision: stageSnapshot.revision,
      expectedModelCatalogRevision: stageSnapshot.modelCatalogRevision,
      expectedSkillCatalogRevision: stageSnapshot.skillCatalogRevision,
      stageId: design.id,
      label: design.label,
      description: design.description,
      preferredModelId: design.preferredModelId,
      skillIds: ['release-notes'],
    });
    const service = new MockSkillLibraryService(runtime, skillStore, stageStore);

    await expect(service.deleteSkill(createSkillLibraryDeleteInput('release-notes', 1, 1)))
      .rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
        message: expect.stringContaining('/workspace/review / design (Design)'),
      });
    expect(skillStore.read().skills.some((skill) => skill.id === 'release-notes')).toBe(true);
    expect(runtime.getEvents()).toEqual(['skillLibrary.delete']);
  });

  it('rolls deletion back when Stage bindings mutate or reset during the delay', async () => {
    const runtime = new DeferredRuntime();
    const skillStore = new MockSkillLibraryStore();
    const providerStore = new MockProviderModelStore(runtime);
    const stageStore = new MockStageWorkflowStore(providerStore, skillStore);
    const service = new MockSkillLibraryService(runtime, skillStore, stageStore);
    const stageSnapshot = stageStore.read('/workspace/review');

    const changedDuringDelete = service.deleteSkill(
      createSkillLibraryDeleteInput('release-notes', 1, 1),
    );
    expect(runtime.pendingCount()).toBe(1);
    stageStore.mutate({
      action: 'toggle-stage',
      workspacePath: stageSnapshot.workspacePath,
      expectedRevision: stageSnapshot.revision,
      expectedModelCatalogRevision: stageSnapshot.modelCatalogRevision,
      expectedSkillCatalogRevision: stageSnapshot.skillCatalogRevision,
      stageId: 'audit',
      enabled: true,
    });
    runtime.resolveNext();
    await expect(changedDuringDelete).rejects.toThrow('Stage Skill bindings changed during the operation');
    expect(skillStore.read().skills.some((skill) => skill.id === 'release-notes')).toBe(true);

    stageStore.reset();
    const resetDuringDelete = service.deleteSkill(
      createSkillLibraryDeleteInput('workspace-map', 1, 1),
    );
    expect(runtime.pendingCount()).toBe(1);
    stageStore.reset();
    runtime.resolveNext();
    await expect(resetDuringDelete).rejects.toThrow('Stage Skill bindings changed during the operation');
    expect(skillStore.read().skills.some((skill) => skill.id === 'workspace-map')).toBe(true);
    expect(runtime.getEvents()).toEqual(['skillLibrary.delete', 'skillLibrary.delete']);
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
