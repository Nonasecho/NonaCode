import { invoke } from '@tauri-apps/api/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { skillLibraryTauriCapabilities } from '../domain/skillLibrary';
import { TauriSkillLibraryService } from './TauriSkillLibraryService';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);

describe('TauriSkillLibraryService', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('reports only the capabilities this route can execute', () => {
    const service = new TauriSkillLibraryService();
    const capabilities = service.getCapabilities();

    expect(capabilities).toEqual(skillLibraryTauriCapabilities);
    expect(capabilities).not.toBe(skillLibraryTauriCapabilities);
    expect(capabilities).toMatchObject({
      adapter: 'tauri',
      persistence: 'config',
      enablement: 'persisted',
      filesystemAccess: 'app-owned-read-write',
      preview: 'filesystem',
      import: 'filesystem',
      authoring: 'filesystem',
      validation: 'filesystem',
      packaging: 'filesystem-artifact',
      stageBinding: 'unavailable',
      packageExecution: 'disabled',
      networkAccess: 'disabled',
    });
  });

  it('invokes the exact catalog commands with camelCase arguments in call order', async () => {
    const snapshot = createSnapshotPayload();
    const service = new TauriSkillLibraryService();
    invokeMock
      .mockResolvedValueOnce(snapshot)
      .mockResolvedValueOnce(createEnablementResultPayload());

    await expect(service.load()).resolves.toEqual(snapshot);
    await expect(service.setEnablement({
      action: 'enable',
      skillId: 'release-notes',
      expectedSkillRevision: 1,
    })).resolves.toMatchObject({ action: 'enable', catalogRevision: snapshot.catalogRevision });

    expect(invokeMock.mock.calls).toEqual([
      ['skill_library_load'],
      ['skill_library_set_enablement', {
        input: { action: 'enable', skillId: 'release-notes', expectedSkillRevision: 1 },
      }],
    ]);
  });

  it('returns mapper output rather than the raw wire object', async () => {
    const snapshot = createSnapshotPayload();
    invokeMock.mockResolvedValueOnce(snapshot);

    const mapped = await new TauriSkillLibraryService().load();

    expect(mapped).not.toBe(snapshot);
    expect(mapped.capabilities).not.toBe(snapshot.capabilities);
    expect(mapped.skills[0]).not.toBe(snapshot.skills[0]);
    expect(mapped.skills[0].tags).not.toBe(snapshot.skills[0].tags);
  });

  it('projects enablement requests onto a closed DTO', async () => {
    invokeMock.mockResolvedValueOnce(createEnablementResultPayload());
    const hostileInput = {
      action: 'enable' as const,
      skillId: 'release-notes',
      expectedSkillRevision: 1,
      sourcePath: 'C:/private/skills/release-notes',
      secret: 'must-not-cross-ipc',
    };

    await new TauriSkillLibraryService().setEnablement(hostileInput);

    expect(invokeMock).toHaveBeenCalledWith('skill_library_set_enablement', {
      input: { action: 'enable', skillId: 'release-notes', expectedSkillRevision: 1 },
    });
    expect(JSON.stringify(invokeMock.mock.calls)).not.toContain('must-not-cross-ipc');
    expect(JSON.stringify(invokeMock.mock.calls)).not.toContain('C:/private');
  });

  it('invokes createSkill with the exact camelCase arguments and closes the DTO', async () => {
    const createPayload = {
      catalogRevision: 3,
      skill: {
        id: 'release-notes',
        revision: 1,
        sortOrder: 3,
        name: 'Release Notes',
        description: 'Summarises merged work into a release-ready changelog.',
        version: '1.0.0',
        source: 'local',
        enablementPolicy: 'user-controlled',
        enabled: false,
        health: 'ready',
        healthDetail: null,
        tags: ['release'],
        installedAt: '2026-07-28T00:00:00.000Z',
        updatedAt: '2026-07-28T00:00:00.000Z',
        checkedAt: '2026-07-28T00:00:00.000Z',
      },
      preview: {
        skillId: 'release-notes',
        skillRevision: 1,
        name: 'Release Notes',
        description: 'Summarises merged work into a release-ready changelog.',
        version: '1.0.0',
        markdown: '# Release Notes\nBody text.',
      },
    };
    invokeMock.mockResolvedValueOnce(createPayload);

    const result = await new TauriSkillLibraryService().createSkill({
      action: 'create',
      expectedCatalogRevision: 2,
      id: 'release-notes',
      name: 'Release Notes',
      description: 'Summarises merged work into a release-ready changelog.',
      version: '1.0.0',
      tags: ['release'],
      markdown: '# Release Notes\nBody text.',
    });

    expect(invokeMock).toHaveBeenCalledWith('skill_library_create_skill', {
      input: {
        action: 'create',
        expectedCatalogRevision: 2,
        id: 'release-notes',
        name: 'Release Notes',
        description: 'Summarises merged work into a release-ready changelog.',
        version: '1.0.0',
        tags: ['release'],
        markdown: '# Release Notes\nBody text.',
      },
    });
    expect(result).toMatchObject({ catalogRevision: 3, skill: { id: 'release-notes', revision: 1 } });
    expect(result.preview.markdown).toBe('# Release Notes\nBody text.');
  });

  it('invokes validateSkill with the exact camelCase arguments and closes the DTO', async () => {
    const validatePayload = {
      catalogRevision: 2,
      skill: {
        id: 'release-notes',
        revision: 2,
        sortOrder: 2,
        name: 'Release Notes',
        description: 'Summarises merged work into a release-ready changelog.',
        version: '0.9.2',
        source: 'local',
        enablementPolicy: 'user-controlled',
        enabled: false,
        health: 'ready',
        healthDetail: null,
        tags: ['release'],
        installedAt: '2026-07-02T00:00:00.000Z',
        updatedAt: '2026-07-28T00:00:00.000Z',
        checkedAt: '2026-07-28T00:00:00.000Z',
      },
      preview: {
        skillId: 'release-notes',
        skillRevision: 2,
        name: 'Release Notes',
        description: 'Summarises merged work into a release-ready changelog.',
        version: '0.9.2',
        markdown: '# Release Notes\nBody text.',
      },
      report: {
        skillId: 'release-notes',
        skillRevision: 2,
        status: 'valid',
        checkedAt: '2026-07-28T00:00:00.000Z',
        diagnostics: [],
      },
    };
    invokeMock.mockResolvedValueOnce(validatePayload);

    const result = await new TauriSkillLibraryService().validateSkill({
      action: 'validate',
      skillId: 'release-notes',
      expectedSkillRevision: 1,
    });

    expect(invokeMock).toHaveBeenCalledWith('skill_library_validate_skill', {
      input: {
        action: 'validate',
        skillId: 'release-notes',
        expectedSkillRevision: 1,
      },
    });
    expect(result).toMatchObject({ skill: { revision: 2, health: 'ready' }, report: { status: 'valid' } });
  });

  it('invokes packageSkill with the exact camelCase arguments and closes the DTO', async () => {
    const packagePayload = {
      artifactId: 'artifact-1',
      skillId: 'release-notes',
      skillRevision: 2,
      previewRevision: 2,
      name: 'release-notes-0.9.2.local-skill-directory',
      format: 'local-skill-directory',
      entryCount: 2,
      byteCount: 128,
      checksum: 'sha256:abc',
      createdAt: '2026-07-28T00:00:00.000Z',
    };
    invokeMock.mockResolvedValueOnce(packagePayload);

    const artifact = await new TauriSkillLibraryService().packageSkill({
      action: 'package',
      skillId: 'release-notes',
      expectedSkillRevision: 2,
      expectedPreviewRevision: 2,
    });

    expect(invokeMock).toHaveBeenCalledWith('skill_library_package_skill', {
      input: {
        action: 'package',
        skillId: 'release-notes',
        expectedSkillRevision: 2,
        expectedPreviewRevision: 2,
      },
    });
    expect(artifact).toMatchObject({
      skillId: 'release-notes',
      skillRevision: 2,
      previewRevision: 2,
      format: 'local-skill-directory',
    });
    expect(String(artifact)).not.toContain('C:/private');
  });

  it('invokes deleteSkill with the exact camelCase arguments and closes the DTO', async () => {
    const deletePayload = {
      catalogRevision: 3,
      removedSkillId: 'release-notes',
      removedSkillRevision: 2,
    };
    invokeMock.mockResolvedValueOnce(deletePayload);

    const result = await new TauriSkillLibraryService().deleteSkill({
      action: 'delete',
      skillId: 'release-notes',
      expectedCatalogRevision: 2,
      expectedSkillRevision: 2,
    });

    expect(invokeMock).toHaveBeenCalledWith('skill_library_delete_skill', {
      input: {
        action: 'delete',
        skillId: 'release-notes',
        expectedCatalogRevision: 2,
        expectedSkillRevision: 2,
      },
    });
    expect(result).toEqual({ catalogRevision: 3, removedSkillId: 'release-notes', removedSkillRevision: 2 });
  });

  it.each([
    ['createSkill', (service: TauriSkillLibraryService) => service.createSkill({
      action: 'create',
      expectedCatalogRevision: 1,
      id: 'release-notes',
      name: 'Release Notes',
      description: 'Summarises merged work into a release-ready changelog.',
      version: '1.0.0',
      tags: ['release'],
      markdown: '# Private authored markdown',
    })],
    ['validateSkill', (service: TauriSkillLibraryService) => service.validateSkill({
      action: 'validate',
      skillId: 'release-notes',
      expectedSkillRevision: 1,
    })],
    ['packageSkill', (service: TauriSkillLibraryService) => service.packageSkill({
      action: 'package',
      skillId: 'release-notes',
      expectedSkillRevision: 1,
      expectedPreviewRevision: 1,
    })],
    ['deleteSkill', (service: TauriSkillLibraryService) => service.deleteSkill({
      action: 'delete',
      skillId: 'release-notes',
      expectedCatalogRevision: 1,
      expectedSkillRevision: 1,
    })],
  ])('closes the %s DTO against hostile extra fields and redacts errors', async (operation, call) => {
    const privateText = 'private-authored-skill-directory';
    invokeMock.mockRejectedValueOnce({ code: 'NOT_FOUND', message: `Missing Skill ${privateText}` });
    const error = await call(new TauriSkillLibraryService()).catch((cause: unknown) => cause);

    expect(error).toMatchObject({
      code: 'NOT_FOUND',
      message: 'Requested Skill library resource was not found',
    });
    expect(error).toHaveProperty('context', undefined);
    expect(String(error)).not.toContain(privateText);
  });

  it('invokes loadPreview with the exact camelCase arguments', async () => {
    const previewPayload = {
      skillId: 'release-notes',
      skillRevision: 1,
      name: 'Release Notes',
      description: 'Summarises merged work into a release-ready changelog.',
      version: '0.9.2',
      markdown: '# Release Notes\nBody text.',
    };
    invokeMock.mockResolvedValueOnce(previewPayload);

    const preview = await new TauriSkillLibraryService().loadPreview({
      skillId: 'release-notes',
      expectedSkillRevision: 1,
    });

    expect(invokeMock).toHaveBeenCalledWith('skill_library_load_preview', {
      input: { skillId: 'release-notes', expectedSkillRevision: 1 },
    });
    expect(preview).toMatchObject({ skillId: 'release-notes', skillRevision: 1 });
    expect(preview.markdown).toBe('# Release Notes\nBody text.');
  });

  it('invokes importSkill with the exact camelCase arguments and closes the DTO', async () => {
    const importPayload = {
      catalogRevision: 3,
      skill: {
        id: 'imported-skill',
        revision: 1,
        sortOrder: 3,
        name: 'Imported Skill',
        description: 'An imported skill.',
        version: '1.0.0',
        source: 'imported',
        enablementPolicy: 'user-controlled',
        enabled: false,
        health: 'ready',
        healthDetail: null,
        tags: ['imported'],
        installedAt: '2026-07-28T00:00:00.000Z',
        updatedAt: '2026-07-28T00:00:00.000Z',
        checkedAt: '2026-07-28T00:00:00.000Z',
      },
    };
    invokeMock.mockResolvedValueOnce(importPayload);

    const result = await new TauriSkillLibraryService().importSkill({
      action: 'import',
      expectedCatalogRevision: 2,
      sourcePath: 'C:/source/imported-skill',
    });

    expect(invokeMock).toHaveBeenCalledWith('skill_library_import_skill', {
      input: {
        action: 'import',
        expectedCatalogRevision: 2,
        sourcePath: 'C:/source/imported-skill',
      },
    });
    expect(result).toMatchObject({ catalogRevision: 3 });
    expect(result.skill.source).toBe('imported');
  });

  it('preserves the validated code but replaces backend text for structured failures', async () => {
    const privateText = 'private-authored-skill-directory';
    invokeMock.mockRejectedValueOnce({
      code: 'NOT_FOUND',
      message: `Missing Skill ${privateText}`,
      context: { skillId: privateText },
    });

    const error = await new TauriSkillLibraryService().setEnablement({
      action: 'disable',
      skillId: 'release-notes',
      expectedSkillRevision: 2,
    }).catch((cause: unknown) => cause);

    expect(error).toMatchObject({
      code: 'NOT_FOUND',
      message: 'Requested Skill library resource was not found',
    });
    expect(error).toHaveProperty('context', undefined);
    expect(String(error)).not.toContain(privateText);
  });

  it('normalizes stale-revision conflicts to the validated code with fixed text', async () => {
    invokeMock.mockRejectedValueOnce({
      code: 'VALIDATION_ERROR',
      message: 'Expected Skill revision 4 for C:/private/skills/release-notes',
    });

    const error = await new TauriSkillLibraryService().setEnablement({
      action: 'enable',
      skillId: 'release-notes',
      expectedSkillRevision: 1,
    }).catch((cause: unknown) => cause);

    expect(error).toMatchObject({
      code: 'VALIDATION_ERROR',
      message: 'Skill library input is invalid',
    });
    expect(String(error)).not.toContain('C:/private');
  });

  it('normalizes legacy string, native, mapper, and hostile failures to IPC_ERROR', async () => {
    const privateText = 'private-authored-skill-directory';
    const service = new TauriSkillLibraryService();

    invokeMock.mockRejectedValueOnce(`legacy skill failure ${privateText}`);
    const legacyError = await service.load().catch((cause: unknown) => cause);
    expect(legacyError).toMatchObject({ code: 'IPC_ERROR', message: 'Skill library command failed' });
    expect(String(legacyError)).not.toContain(privateText);

    invokeMock.mockRejectedValueOnce(new Error(`native skill failure ${privateText}`));
    const nativeError = await service.load().catch((cause: unknown) => cause);
    expect(nativeError).toMatchObject({ code: 'IPC_ERROR', message: 'Skill library command failed' });
    expect(String(nativeError)).not.toContain(privateText);

    invokeMock.mockResolvedValueOnce({ ...createSnapshotPayload(), catalogRevision: privateText });
    const mapperError = await service.load().catch((cause: unknown) => cause);
    expect(mapperError).toMatchObject({ code: 'IPC_ERROR', message: 'Skill library command failed' });
    expect(mapperError).toHaveProperty('context', undefined);
    expect(String(mapperError)).not.toContain(privateText);

    const hostile = new Proxy({}, {
      getPrototypeOf() {
        throw new Error(privateText);
      },
    });
    invokeMock.mockRejectedValueOnce(hostile);
    const hostileError = await service.load().catch((cause: unknown) => cause);
    expect(hostileError).toMatchObject({ code: 'IPC_ERROR', message: 'Skill library command failed' });
    expect(String(hostileError)).not.toContain(privateText);
  });
});

function createSnapshotPayload() {
  return {
    catalogRevision: 2,
    capabilities: { ...skillLibraryTauriCapabilities },
    skills: [
      {
        id: 'planning-compass',
        revision: 3,
        sortOrder: 1,
        name: 'Planning Compass',
        description: 'Guides scope framing before implementation starts.',
        version: '1.2.0',
        source: 'local',
        enablementPolicy: 'user-controlled',
        enabled: true,
        health: 'ready',
        healthDetail: null,
        tags: ['planning'],
        installedAt: '2026-07-01T00:00:00.000Z',
        updatedAt: '2026-07-20T00:00:00.000Z',
        checkedAt: '2026-07-27T00:00:00.000Z',
      },
      {
        id: 'release-notes',
        revision: 1,
        sortOrder: 2,
        name: 'Release Notes',
        description: 'Summarises merged work into a release-ready changelog.',
        version: '0.9.2',
        source: 'local',
        enablementPolicy: 'user-controlled',
        enabled: false,
        health: 'ready',
        healthDetail: null,
        tags: ['release'],
        installedAt: '2026-07-02T00:00:00.000Z',
        updatedAt: '2026-07-02T00:00:00.000Z',
        checkedAt: '2026-07-27T00:00:00.000Z',
      },
    ],
  };
}

function createEnablementResultPayload() {
  const snapshot = createSnapshotPayload();
  return {
    action: 'enable',
    catalogRevision: snapshot.catalogRevision,
    skill: { ...snapshot.skills[1], revision: 2, enabled: true },
  };
}
