import { describe, expect, it } from 'vitest';
import { AppError } from '../../../shared/types';
import { mapWorkspaceCatalogIpc } from './workspaceMapper';

const validCatalogPayload = {
  projects: [
    {
      id: 'workspace-1',
      name: 'NonaCode',
      path: 'D:/code/NonaCode',
      kind: 'managed',
      status: 'available',
      lastOpenedAt: null,
    },
  ],
  activePath: 'D:/code/NonaCode',
};

describe('mapWorkspaceCatalogIpc', () => {
  it('maps workspace payloads into a detached domain catalog', () => {
    const catalog = mapWorkspaceCatalogIpc(validCatalogPayload);

    expect(catalog).toEqual(validCatalogPayload);
    expect(catalog).not.toBe(validCatalogPayload);
    expect(catalog.projects).not.toBe(validCatalogPayload.projects);
    expect(catalog.projects[0]).not.toBe(validCatalogPayload.projects[0]);
  });

  it.each([
    [{ ...validCatalogPayload.projects[0], kind: 'temporary' }, 'kind'],
    [{ ...validCatalogPayload.projects[0], status: 'offline' }, 'status'],
  ])('rejects unsupported workspace enum values', (project, field) => {
    expect(() => mapWorkspaceCatalogIpc({ ...validCatalogPayload, projects: [project] })).toThrowError(AppError);
    try {
      mapWorkspaceCatalogIpc({ ...validCatalogPayload, projects: [project] });
    } catch (error) {
      expect(error).toMatchObject({ code: 'IPC_ERROR', context: { field } });
    }
  });

  it('rejects missing catalog fields', () => {
    expect(() => mapWorkspaceCatalogIpc({ projects: validCatalogPayload.projects })).toThrowError(AppError);
  });
});
