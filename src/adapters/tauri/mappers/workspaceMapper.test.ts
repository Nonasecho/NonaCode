import { describe, expect, it } from 'vitest';
import { expectIpcMapperError } from '../../../test/tauriMapperTestUtils';
import { createWorkspacePayload } from '../../../test/tauriPayloadFixtures';
import { mapWorkspaceCatalogIpc } from './workspaceMapper';

describe('mapWorkspaceCatalogIpc', () => {
  it('maps workspace payloads into a detached domain catalog', () => {
    const validCatalogPayload = createWorkspacePayload();
    const catalog = mapWorkspaceCatalogIpc(validCatalogPayload);

    expect(catalog).toEqual(validCatalogPayload);
    expect(catalog).not.toBe(validCatalogPayload);
    expect(catalog.projects).not.toBe(validCatalogPayload.projects);
    expect(catalog.projects[0]).not.toBe(validCatalogPayload.projects[0]);
  });

  it.each([
    ['kind', 'temporary'],
    ['status', 'offline'],
  ])('rejects unsupported workspace enum values', (project, field) => {
    const payload = createWorkspacePayload();
    payload.projects[0] = { ...payload.projects[0], [project]: field };
    expectIpcMapperError(() => mapWorkspaceCatalogIpc(payload), {
      context: { field: project, value: field },
    });
  });

  it('rejects missing catalog fields', () => {
    expectIpcMapperError(() => mapWorkspaceCatalogIpc({ projects: createWorkspacePayload().projects }), {
      context: { context: 'workspace catalog', field: 'activePath' },
    });
  });

  it.each([
    [{ ...createWorkspacePayload(), projects: {} }, { context: 'workspace catalog', field: 'projects' }],
    [{ ...createWorkspacePayload(), projects: [null] }, { context: 'workspace catalog project 0', field: 'payload' }],
    [{
      ...createWorkspacePayload(),
      projects: [{ ...createWorkspacePayload().projects[0], lastOpenedAt: false }],
    }, { context: 'workspace catalog project 0', field: 'lastOpenedAt' }],
  ])('rejects invalid arrays, objects and nullability', (payload, context) => {
    expectIpcMapperError(() => mapWorkspaceCatalogIpc(payload), { context });
  });
});
