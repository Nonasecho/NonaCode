import { describe, expect, it, vi } from 'vitest';
import type { SkillLibraryService } from '../../contracts/SkillLibraryService';
import type {
  SkillLibraryEnablementResult,
  SkillLibraryImportResult,
  SkillLibraryPreview,
  SkillLibrarySnapshot,
} from '../../domain/skillLibrary';
import { skillLibraryCapabilities } from '../../domain/skillLibrary';
import type {
  SkillLibraryCreateResult,
  SkillLibraryDeleteResult,
  SkillLibraryValidationResult,
  SkillPackageArtifact,
} from '../../domain/skillAuthoring';
import { createSkillLibraryFixture } from '../../mocks/fixtures/skillLibraryFixtures';
import { SkillLibraryController } from './SkillLibraryController';

const fixture = createSkillLibraryFixture();
const snapshot: SkillLibrarySnapshot = fixture.snapshot;
const release = snapshot.skills.find((skill) => skill.id === 'release-notes');
if (!release) throw new Error('Expected release fixture');
const enablementResult: SkillLibraryEnablementResult = {
  action: 'enable',
  catalogRevision: 1,
  skill: { ...release, tags: [...release.tags], enabled: true, revision: 2 },
};
const preview: SkillLibraryPreview = fixture.previews[0];
const importResult: SkillLibraryImportResult = {
  catalogRevision: 2,
  skill: {
    ...release,
    id: 'skill-1',
    sortOrder: 60,
    name: 'Dependency Notes',
    source: 'imported',
    health: 'ready',
    healthDetail: null,
    tags: ['dependencies'],
  },
};
const authoredSkill = {
  ...release,
  id: 'review-guide',
  sortOrder: 80,
  name: 'Review Guide',
  description: 'Reviews a focused change against current project contracts.',
  version: '1.0.0',
  source: 'local' as const,
  enablementPolicy: 'user-controlled' as const,
  enabled: false,
  health: 'ready' as const,
  healthDetail: null,
  tags: ['review', 'evidence'],
};
const authoredPreview: SkillLibraryPreview = {
  skillId: authoredSkill.id,
  skillRevision: 1,
  name: authoredSkill.name,
  description: authoredSkill.description,
  version: authoredSkill.version,
  markdown: '# Review Guide\n\nReview current evidence and report only actionable findings.',
};
const createResult: SkillLibraryCreateResult = {
  catalogRevision: 2,
  skill: { ...authoredSkill, revision: 1 },
  preview: authoredPreview,
};
const validationResult: SkillLibraryValidationResult = {
  catalogRevision: 2,
  skill: {
    ...authoredSkill,
    revision: 2,
    updatedAt: '2026-07-18T00:00:01.000Z',
    checkedAt: '2026-07-18T00:00:01.000Z',
  },
  preview: { ...authoredPreview, skillRevision: 2 },
  report: {
    skillId: authoredSkill.id,
    skillRevision: 2,
    status: 'valid',
    checkedAt: '2026-07-18T00:00:01.000Z',
    diagnostics: [],
  },
};
const packageArtifact: SkillPackageArtifact = {
  artifactId: 'skill-artifact-1',
  skillId: authoredSkill.id,
  skillRevision: 2,
  previewRevision: 2,
  name: 'review-guide-1.0.0.mock-skill-package',
  format: 'mock-skill-package',
  entryCount: 2,
  byteCount: 128,
  checksum: 'mock:review-guide:2:2:128',
  createdAt: '2026-07-18T00:00:02.000Z',
};
const deleteResult: SkillLibraryDeleteResult = {
  catalogRevision: 3,
  removedSkillId: authoredSkill.id,
  removedSkillRevision: 2,
};

function service(overrides: Partial<SkillLibraryService> = {}): SkillLibraryService {
  return {
    getCapabilities: () => ({ ...skillLibraryCapabilities }),
    load: vi.fn().mockResolvedValue(snapshot),
    setEnablement: vi.fn().mockResolvedValue(enablementResult),
    loadPreview: vi.fn().mockResolvedValue(preview),
    importSkill: vi.fn().mockResolvedValue(importResult),
    createSkill: vi.fn().mockResolvedValue(createResult),
    validateSkill: vi.fn().mockResolvedValue(validationResult),
    packageSkill: vi.fn().mockResolvedValue(packageArtifact),
    deleteSkill: vi.fn().mockResolvedValue(deleteResult),
    ...overrides,
  };
}

describe('SkillLibraryController', () => {
  it('validates and returns detached output from every boundary', async () => {
    const adapter = service();
    const controller = new SkillLibraryController(adapter);
    const loaded = await controller.load();
    expect(loaded).toEqual(snapshot);
    expect(loaded).not.toBe(snapshot);
    expect(loaded?.skills[0]).not.toBe(snapshot.skills[0]);
    const enabled = await controller.setEnablement({
      action: 'enable', skillId: 'release-notes', expectedSkillRevision: 1,
    });
    expect(enabled).toEqual(enablementResult);
    expect(enabled).not.toBe(enablementResult);
    const loadedPreview = await controller.loadPreview({
      skillId: 'planning-compass', expectedSkillRevision: 1,
    });
    expect(loadedPreview).toEqual(preview);
    expect(loadedPreview).not.toBe(preview);
    const imported = await controller.importSkill({
      action: 'import', expectedCatalogRevision: 1, sourcePath: 'C:/private/dependency-notes',
    });
    expect(imported).toEqual(importResult);
    expect(imported).not.toBe(importResult);

    const created = await controller.createSkill({
      action: 'create', expectedCatalogRevision: 1, id: authoredSkill.id,
      name: authoredSkill.name, description: authoredSkill.description, version: authoredSkill.version,
      tags: [...authoredSkill.tags], markdown: authoredPreview.markdown!,
    });
    expect(created).toEqual(createResult);
    expect(created).not.toBe(createResult);
    const validated = await controller.validateSkill({
      action: 'validate', skillId: authoredSkill.id, expectedSkillRevision: 1,
    });
    expect(validated).toEqual(validationResult);
    expect(validated).not.toBe(validationResult);
    const artifact = await controller.packageSkill({
      action: 'package', skillId: authoredSkill.id, expectedSkillRevision: 2, expectedPreviewRevision: 2,
    });
    expect(artifact).toEqual(packageArtifact);
    expect(artifact).not.toBe(packageArtifact);
    const deleted = await controller.deleteSkill({
      action: 'delete', skillId: authoredSkill.id, expectedCatalogRevision: 2, expectedSkillRevision: 2,
    });
    expect(deleted).toEqual(deleteResult);
    expect(deleted).not.toBe(deleteResult);
  });

  it('rejects malformed and non-corresponding current output as IPC errors', async () => {
    const malformedLoad = new SkillLibraryController(service({
      load: vi.fn().mockResolvedValue({ ...snapshot, catalogRevision: 0 }),
    }));
    await expect(malformedLoad.load()).rejects.toMatchObject({ code: 'IPC_ERROR' });

    const wrongEnablement = new SkillLibraryController(service({
      setEnablement: vi.fn().mockResolvedValue({ ...enablementResult, action: 'disable' }),
    }));
    await expect(wrongEnablement.setEnablement({
      action: 'enable', skillId: 'release-notes', expectedSkillRevision: 1,
    })).rejects.toMatchObject({ code: 'IPC_ERROR' });

    const wrongPreview = new SkillLibraryController(service({
      loadPreview: vi.fn().mockResolvedValue({ ...preview, skillId: 'change-review' }),
    }));
    await expect(wrongPreview.loadPreview({
      skillId: 'planning-compass', expectedSkillRevision: 1,
    })).rejects.toMatchObject({ code: 'IPC_ERROR' });

    const wrongImport = new SkillLibraryController(service({
      importSkill: vi.fn().mockResolvedValue({ ...importResult, catalogRevision: 3 }),
    }));
    await expect(wrongImport.importSkill({
      action: 'import', expectedCatalogRevision: 1, sourcePath: 'C:/private/dependency-notes',
    })).rejects.toMatchObject({ code: 'IPC_ERROR' });

    const wrongCreate = new SkillLibraryController(service({
      createSkill: vi.fn().mockResolvedValue({ ...createResult, catalogRevision: 4 }),
    }));
    await expect(wrongCreate.createSkill({
      action: 'create', expectedCatalogRevision: 1, id: authoredSkill.id,
      name: authoredSkill.name, description: authoredSkill.description, version: authoredSkill.version,
      tags: [...authoredSkill.tags], markdown: authoredPreview.markdown!,
    })).rejects.toMatchObject({ code: 'IPC_ERROR' });

    const wrongValidation = new SkillLibraryController(service({
      validateSkill: vi.fn().mockResolvedValue({
        ...validationResult,
        report: { ...validationResult.report, skillId: 'change-review' },
      }),
    }));
    await expect(wrongValidation.validateSkill({
      action: 'validate', skillId: authoredSkill.id, expectedSkillRevision: 1,
    })).rejects.toMatchObject({ code: 'IPC_ERROR' });

    const wrongPackage = new SkillLibraryController(service({
      packageSkill: vi.fn().mockResolvedValue({ ...packageArtifact, skillRevision: 1 }),
    }));
    await expect(wrongPackage.packageSkill({
      action: 'package', skillId: authoredSkill.id, expectedSkillRevision: 2, expectedPreviewRevision: 2,
    })).rejects.toMatchObject({ code: 'IPC_ERROR' });

    const wrongDelete = new SkillLibraryController(service({
      deleteSkill: vi.fn().mockResolvedValue({ ...deleteResult, removedSkillId: 'change-review' }),
    }));
    await expect(wrongDelete.deleteSkill({
      action: 'delete', skillId: authoredSkill.id, expectedCatalogRevision: 2, expectedSkillRevision: 2,
    })).rejects.toMatchObject({ code: 'IPC_ERROR' });
  });

  it('drops obsolete load/preview success and failure independently', async () => {
    const firstLoad = deferred<SkillLibrarySnapshot>();
    const secondLoad = deferred<SkillLibrarySnapshot>();
    const firstPreview = deferred<SkillLibraryPreview>();
    const secondPreview = deferred<SkillLibraryPreview>();
    const adapter = service({
      load: vi.fn()
        .mockImplementationOnce(() => firstLoad.promise)
        .mockImplementationOnce(() => secondLoad.promise),
      loadPreview: vi.fn()
        .mockImplementationOnce(() => firstPreview.promise)
        .mockImplementationOnce(() => secondPreview.promise),
    });
    const controller = new SkillLibraryController(adapter);
    const staleLoad = controller.load();
    const currentLoad = controller.load();
    firstLoad.resolve(snapshot);
    await expect(staleLoad).resolves.toBeNull();
    secondLoad.resolve(snapshot);
    await expect(currentLoad).resolves.toEqual(snapshot);

    const stalePreview = controller.loadPreview({ skillId: 'planning-compass', expectedSkillRevision: 1 });
    const currentPreview = controller.loadPreview({ skillId: 'planning-compass', expectedSkillRevision: 1 });
    firstPreview.reject(new Error('late preview failure'));
    await expect(stalePreview).resolves.toBeNull();
    secondPreview.resolve(preview);
    await expect(currentPreview).resolves.toEqual(preview);
  });

  it('invalidates reads when mutations start and drops replaced mutations', async () => {
    const load = deferred<SkillLibrarySnapshot>();
    const enablement = deferred<SkillLibraryEnablementResult>();
    const imported = deferred<SkillLibraryImportResult>();
    const created = deferred<SkillLibraryCreateResult>();
    const validated = deferred<SkillLibraryValidationResult>();
    const packaged = deferred<SkillPackageArtifact>();
    const deleted = deferred<SkillLibraryDeleteResult>();
    const controller = new SkillLibraryController(service({
      load: vi.fn().mockImplementation(() => load.promise),
      setEnablement: vi.fn().mockImplementation(() => enablement.promise),
      importSkill: vi.fn().mockImplementation(() => imported.promise),
      createSkill: vi.fn().mockImplementation(() => created.promise),
      validateSkill: vi.fn().mockImplementation(() => validated.promise),
      packageSkill: vi.fn().mockImplementation(() => packaged.promise),
      deleteSkill: vi.fn().mockImplementation(() => deleted.promise),
    }));
    const staleLoad = controller.load();
    const pendingEnablement = controller.setEnablement({
      action: 'enable', skillId: 'release-notes', expectedSkillRevision: 1,
    });
    load.resolve(snapshot);
    await expect(staleLoad).resolves.toBeNull();
    const pendingImport = controller.importSkill({
      action: 'import', expectedCatalogRevision: 1, sourcePath: 'C:/private/dependency-notes',
    });
    const pendingCreate = controller.createSkill({
      action: 'create', expectedCatalogRevision: 1, id: authoredSkill.id,
      name: authoredSkill.name, description: authoredSkill.description, version: authoredSkill.version,
      tags: [...authoredSkill.tags], markdown: authoredPreview.markdown!,
    });
    const pendingValidation = controller.validateSkill({
      action: 'validate', skillId: authoredSkill.id, expectedSkillRevision: 1,
    });
    const pendingPackage = controller.packageSkill({
      action: 'package', skillId: authoredSkill.id, expectedSkillRevision: 2, expectedPreviewRevision: 2,
    });
    const pendingDelete = controller.deleteSkill({
      action: 'delete', skillId: authoredSkill.id, expectedCatalogRevision: 2, expectedSkillRevision: 2,
    });
    controller.cancelAll();
    enablement.resolve(enablementResult);
    imported.resolve(importResult);
    created.resolve(createResult);
    validated.reject(new Error('late validation failure'));
    packaged.resolve(packageArtifact);
    deleted.reject(new Error('late deletion failure'));
    await expect(pendingEnablement).resolves.toBeNull();
    await expect(pendingImport).resolves.toBeNull();
    await expect(pendingCreate).resolves.toBeNull();
    await expect(pendingValidation).resolves.toBeNull();
    await expect(pendingPackage).resolves.toBeNull();
    await expect(pendingDelete).resolves.toBeNull();
  });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

