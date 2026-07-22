import { describe, expect, it } from 'vitest';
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
import { AppError, type AppErrorCode } from '../shared/types';
import { MockSkillLibraryStore } from './MockSkillLibraryStore';
import { createSkillLibraryRegistryMutationRequest } from './MockSkillLibraryStore';

const NOW = '2026-07-18T00:03:00.000Z';

describe('MockSkillLibraryStore', () => {
  it('returns detached application-scoped snapshots and previews', () => {
    const firstStore = new MockSkillLibraryStore();
    const secondStore = new MockSkillLibraryStore();
    const first = firstStore.read();
    const second = firstStore.read();
    expect(first).toEqual(second);
    expect(first).not.toBe(second);
    first.skills[0].name = 'Changed';
    expect(firstStore.read().skills[0].name).toBe('Planning Compass');
    expect(secondStore.read().skills[0].name).toBe('Planning Compass');
    const preview = firstStore.readPreview(createSkillLibraryPreviewInput('planning-compass', 1));
    preview.name = 'Changed preview';
    expect(firstStore.readPreview(createSkillLibraryPreviewInput('planning-compass', 1)).name)
      .toBe('Planning Compass');
  });

  it('changes only the target Skill revision and keeps its preview current', () => {
    const store = new MockSkillLibraryStore();
    const before = store.read();
    const transaction = store.beginEnablement(
      createSkillLibraryEnablementInput('enable', 'release-notes', 1),
      'enable-release-1',
    );
    expect(store.read().skills.find((skill) => skill.id === 'release-notes')?.enabled).toBe(false);
    const result = store.completeEnablement(transaction, NOW);
    expect(result).toMatchObject({
      action: 'enable',
      catalogRevision: before.catalogRevision,
      skill: { id: 'release-notes', enabled: true, revision: 2, updatedAt: NOW },
    });
    expect(store.read().skills.find((skill) => skill.id === 'change-review')).toEqual(
      before.skills.find((skill) => skill.id === 'change-review'),
    );
    expect(store.readPreview(createSkillLibraryPreviewInput('release-notes', 2)).skillRevision).toBe(2);
  });

  it('enforces policy, health, stale revision, duplicate state, and per-target locks', () => {
    const store = new MockSkillLibraryStore();
    expectAppError(() => store.beginEnablement(
      createSkillLibraryEnablementInput('disable', 'planning-compass', 1),
      'disable-always-on',
    ), 'VALIDATION_ERROR');
    expectAppError(() => store.beginEnablement(
      createSkillLibraryEnablementInput('enable', 'legacy-audit', 1),
      'enable-invalid',
    ), 'VALIDATION_ERROR');
    expectAppError(() => store.beginEnablement(
      createSkillLibraryEnablementInput('enable', 'change-review', 1),
      'enable-current',
    ), 'VALIDATION_ERROR');
    expectAppError(() => store.beginEnablement(
      createSkillLibraryEnablementInput('enable', 'release-notes', 2),
      'enable-stale',
    ), 'VALIDATION_ERROR');

    const release = store.beginEnablement(
      createSkillLibraryEnablementInput('enable', 'release-notes', 1),
      'parallel-release',
    );
    const review = store.beginEnablement(
      createSkillLibraryEnablementInput('disable', 'change-review', 1),
      'parallel-review',
    );
    expectAppError(() => store.beginEnablement(
      createSkillLibraryEnablementInput('enable', 'release-notes', 1),
      'duplicate-release',
    ), 'VALIDATION_ERROR');
    expect(store.completeEnablement(release, NOW).skill.enabled).toBe(true);
    expect(store.completeEnablement(review, NOW).skill.enabled).toBe(false);
  });

  it('imports a known candidate atomically without retaining or returning its path', () => {
    const store = new MockSkillLibraryStore();
    const privatePath = 'C:/private/team/dependency-notes';
    const before = store.read();
    const transaction = store.beginImport(
      createSkillLibraryImportInput(privatePath, before.catalogRevision),
      'import-op-1',
      'skill-runtime-1',
    );
    expect(JSON.stringify(transaction)).not.toContain(privatePath);
    expect(store.read().skills).toHaveLength(before.skills.length);
    const result = store.completeImport(transaction, NOW);
    expect(result).toMatchObject({
      catalogRevision: before.catalogRevision + 1,
      skill: { id: 'skill-runtime-1', name: 'Dependency Notes', source: 'imported', enabled: false },
    });
    expect(JSON.stringify(result)).not.toContain(privatePath);
    expect(JSON.stringify(store.read())).not.toContain(privatePath);
    expect(store.readPreview(createSkillLibraryPreviewInput('skill-runtime-1', 1)).markdown)
      .toContain('# Dependency Notes');
    const error = expectAppError(() => store.beginImport(
      createSkillLibraryImportInput(privatePath, 2),
      'import-op-2',
      'skill-runtime-2',
    ), 'VALIDATION_ERROR');
    expect(error.message).not.toContain(privatePath);
  });

  it('rejects unknown candidates and serializes import without blocking unrelated enablement', () => {
    const store = new MockSkillLibraryStore();
    const unknown = 'C:/private/unknown-selection';
    const error = expectAppError(() => store.beginImport(
      createSkillLibraryImportInput(unknown, 1),
      'unknown-import',
      'skill-unknown',
    ), 'VALIDATION_ERROR');
    expect(error.message).not.toContain(unknown);
    expect(store.read().catalogRevision).toBe(1);

    const importing = store.beginImport(
      createSkillLibraryImportInput('C:/private/release-gate', 1),
      'import-lock-1',
      'skill-release-gate',
    );
    expectAppError(() => store.beginImport(
      createSkillLibraryImportInput('C:/private/dependency-notes', 1),
      'import-lock-2',
      'skill-dependency-notes',
    ), 'VALIDATION_ERROR');
    const enablement = store.beginEnablement(
      createSkillLibraryEnablementInput('enable', 'release-notes', 1),
      'enable-during-import',
    );
    expect(store.completeEnablement(enablement, NOW).skill.enabled).toBe(true);
    expect(store.completeImport(importing, NOW).catalogRevision).toBe(2);
  });

  it('serializes ClawHub membership and per-Skill registry work with K01 locks', () => {
    const store = new MockSkillLibraryStore();
    const candidate = {
      name: 'Context Lens',
      description: 'A registry candidate',
      version: '1.4.0',
      tags: ['context'],
      markdown: '# Context Lens',
    };
    const importing = store.beginImport(
      createSkillLibraryImportInput('C:/private/dependency-notes', 1),
      'import-before-registry',
      'skill-import',
    );
    expectAppError(() => store.beginRegistryMutation(
      createSkillLibraryRegistryMutationRequest('install', 1, null, null, 'skill-clawhub', candidate),
      'registry-during-import',
    ), 'VALIDATION_ERROR');
    store.rollbackImport(importing);

    const registry = store.beginRegistryMutation(
      createSkillLibraryRegistryMutationRequest('update', 1, 'dependency-ledger', 1, null, {
        ...candidate,
        name: 'Dependency Ledger',
      }),
      'registry-update',
    );
    expectAppError(() => store.beginEnablement(
      createSkillLibraryEnablementInput('enable', 'dependency-ledger', 1),
      'enablement-during-registry',
    ), 'VALIDATION_ERROR');
    store.rollbackRegistryMutation(registry);
    expect(store.beginEnablement(
      createSkillLibraryEnablementInput('enable', 'dependency-ledger', 1),
      'enablement-after-registry',
    )).toMatchObject({ skillId: 'dependency-ledger' });
  });

  it('creates, validates, packages, and deletes one authored Skill atomically', () => {
    const store = new MockSkillLibraryStore();
    const create = createSkillLibraryCreateInput({
      expectedCatalogRevision: 1,
      id: 'review-guide',
      name: 'Review Guide',
      description: 'Reviews a focused change against current project contracts.',
      version: '1.0.0',
      tags: ['review', 'evidence'],
      markdown: '# Review Guide\n\nReview current evidence and report only actionable findings.',
    });
    const createTransaction = store.beginCreate(create, 'create-review-guide');
    const created = store.completeCreate(createTransaction, NOW);
    expect(created).toMatchObject({
      catalogRevision: 2,
      skill: { id: 'review-guide', source: 'local', revision: 1, enabled: false },
      preview: { skillId: 'review-guide', skillRevision: 1 },
    });

    const validationInput = createSkillLibraryValidationInput('review-guide', 1);
    const validation = store.completeValidation(
      store.beginValidation(validationInput, 'validate-review-guide'),
      NOW,
    );
    expect(validation).toMatchObject({
      catalogRevision: 2,
      skill: { id: 'review-guide', revision: 2, health: 'ready' },
      report: { status: 'valid', skillRevision: 2 },
    });

    const packageInput = createSkillLibraryPackageInput('review-guide', 2, 2);
    const artifact = store.completePackage(
      store.beginPackage(packageInput, 'package-review-guide'),
      'skill-package-1',
      NOW,
    );
    expect(artifact).toMatchObject({
      artifactId: 'skill-package-1',
      skillId: 'review-guide',
      skillRevision: 2,
      previewRevision: 2,
    });
    const detachedArtifact = store.readPackageArtifact('review-guide')!;
    detachedArtifact.name = 'Changed';
    expect(store.readPackageArtifact('review-guide')?.name).not.toBe('Changed');

    const deleteInput = createSkillLibraryDeleteInput('review-guide', 2, 2);
    const deleted = store.completeDelete(store.beginDelete(deleteInput, 'delete-review-guide'));
    expect(deleted).toEqual({ catalogRevision: 3, removedSkillId: 'review-guide', removedSkillRevision: 2 });
    expect(store.read().skills.some((skill) => skill.id === 'review-guide')).toBe(false);
    expect(store.readValidationReport('review-guide')).toBeNull();
    expect(store.readPackageArtifact('review-guide')).toBeNull();
    expect(() => store.readPreview(createSkillLibraryPreviewInput('review-guide', 2))).toThrow('not found');
  });

  it('maps active validation markers and protects fixture Skills from packaging/deletion', () => {
    const store = new MockSkillLibraryStore();
    const warning = store.completeValidation(
      store.beginValidation(createSkillLibraryValidationInput('release-notes', 1), 'validate-warning'),
      NOW,
    );
    expect(warning).toMatchObject({
      skill: { health: 'needs-attention', revision: 2 },
      report: { status: 'warning' },
    });
    const invalid = store.completeValidation(
      store.beginValidation(createSkillLibraryValidationInput('legacy-audit', 1), 'validate-invalid'),
      NOW,
    );
    expect(invalid).toMatchObject({
      skill: { health: 'invalid', enabled: false, revision: 2 },
      report: { status: 'invalid' },
    });
    expectAppError(() => store.beginPackage(
      createSkillLibraryPackageInput('planning-compass', 1, 1),
      'package-protected',
    ), 'VALIDATION_ERROR');
    expectAppError(() => store.beginDelete(
      createSkillLibraryDeleteInput('planning-compass', 1, 1),
      'delete-protected',
    ), 'VALIDATION_ERROR');
  });

  it('invalidates delayed transactions on reset and restores fixture state', () => {
    const store = new MockSkillLibraryStore();
    const enablement = store.beginEnablement(
      createSkillLibraryEnablementInput('enable', 'release-notes', 1),
      'reset-enable',
    );
    const importing = store.beginImport(
      createSkillLibraryImportInput('C:/private/dependency-notes', 1),
      'reset-import',
      'skill-reset',
    );
    store.reset();
    expect(store.getGeneration()).toBe(1);
    expectAppError(() => store.completeEnablement(enablement, NOW), 'VALIDATION_ERROR');
    expectAppError(() => store.completeImport(importing, NOW), 'VALIDATION_ERROR');
    const reset = store.read();
    expect(reset.catalogRevision).toBe(1);
    expect(reset.skills).toHaveLength(7);
    expect(reset.skills[0]).toMatchObject({ id: 'planning-compass', revision: 1 });
  });
});

function expectAppError(operation: () => unknown, code: AppErrorCode): AppError {
  try {
    operation();
  } catch (cause) {
    expect(cause).toBeInstanceOf(AppError);
    expect((cause as AppError).code).toBe(code);
    return cause as AppError;
  }
  throw new Error('Expected AppError');
}
