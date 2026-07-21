import { describe, expect, it, vi } from 'vitest';
import type { SkillLibraryService } from '../../contracts/SkillLibraryService';
import type {
  SkillLibraryEnablementResult,
  SkillLibraryImportResult,
  SkillLibraryPreview,
  SkillLibrarySnapshot,
} from '../../domain/skillLibrary';
import { skillLibraryCapabilities } from '../../domain/skillLibrary';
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

function service(overrides: Partial<SkillLibraryService> = {}): SkillLibraryService {
  return {
    getCapabilities: () => ({ ...skillLibraryCapabilities }),
    load: vi.fn().mockResolvedValue(snapshot),
    setEnablement: vi.fn().mockResolvedValue(enablementResult),
    loadPreview: vi.fn().mockResolvedValue(preview),
    importSkill: vi.fn().mockResolvedValue(importResult),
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
    const controller = new SkillLibraryController(service({
      load: vi.fn().mockImplementation(() => load.promise),
      setEnablement: vi.fn().mockImplementation(() => enablement.promise),
      importSkill: vi.fn().mockImplementation(() => imported.promise),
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
    controller.cancelAll();
    enablement.resolve(enablementResult);
    imported.resolve(importResult);
    await expect(pendingEnablement).resolves.toBeNull();
    await expect(pendingImport).resolves.toBeNull();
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

