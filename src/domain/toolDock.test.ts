import { describe, expect, it } from 'vitest';
import {
  TOOL_DOCK_DEFAULT_WIDTH,
  TOOL_DOCK_MAX_WIDTH,
  TOOL_DOCK_MIN_WIDTH,
  cloneToolDockSnapshot,
  cloneToolDockSurfaceCatalog,
  createEmptyToolDockSnapshot,
  createToolDockSnapshot,
  reconcileToolDockSnapshot,
  reduceToolDockSnapshot,
  toolDockSnapshotValidationError,
  toolDockSurfaceCatalogValidationError,
  type ToolDockSurfaceCatalog,
  type ToolDockSurfaceId,
} from './toolDock';

const catalog: ToolDockSurfaceCatalog = {
  revision: 1,
  surfaces: [
    {
      id: 'pipelines',
      label: '流水线',
      description: '查看任务流水线',
      icon: 'pipelines',
      kind: 'pipeline',
      defaultOrder: 0,
      defaultOpen: true,
      defaultActive: true,
    },
    {
      id: 'tools',
      label: '工具',
      description: '打开工作区工具',
      icon: 'tools',
      kind: 'launcher',
      defaultOrder: 1,
      defaultOpen: true,
      defaultActive: false,
    },
  ],
};

describe('Tool Dock domain', () => {
  it('validates a complete catalog and rejects duplicate or invalid defaults', () => {
    expect(toolDockSurfaceCatalogValidationError(catalog)).toBeNull();
    expect(toolDockSurfaceCatalogValidationError({ ...catalog, revision: 0 })).toBe(
      'Tool Dock catalog revision must be positive',
    );
    expect(toolDockSurfaceCatalogValidationError({
      ...catalog,
      surfaces: [catalog.surfaces[0], { ...catalog.surfaces[0] }],
    })).toBe('Tool Dock surface IDs must be unique');
    expect(toolDockSurfaceCatalogValidationError({
      ...catalog,
      surfaces: [catalog.surfaces[0], { ...catalog.surfaces[1], defaultOrder: 0 }],
    })).toBe('Tool Dock default order must be unique');
    expect(toolDockSurfaceCatalogValidationError({
      ...catalog,
      surfaces: [{ ...catalog.surfaces[0], label: ' ' }, catalog.surfaces[1]],
    })).toBe('Tool Dock surface label is invalid');
    expect(toolDockSurfaceCatalogValidationError({
      ...catalog,
      surfaces: [{ ...catalog.surfaces[0], icon: 'not-an-icon' }, catalog.surfaces[1]],
    })).toBe('Tool Dock surface icon is invalid');
    expect(toolDockSurfaceCatalogValidationError({
      ...catalog,
      surfaces: [{ ...catalog.surfaces[0], kind: 'not-a-kind' }, catalog.surfaces[1]],
    })).toBe('Tool Dock surface kind is invalid');
    expect(toolDockSurfaceCatalogValidationError({
      ...catalog,
      surfaces: [{ ...catalog.surfaces[0], defaultOpen: 'yes' }, catalog.surfaces[1]],
    })).toBe('Tool Dock default flags are invalid');
    expect(toolDockSurfaceCatalogValidationError({
      ...catalog,
      surfaces: catalog.surfaces.map((surface) => ({ ...surface, defaultActive: false })),
    })).toBe('Tool Dock catalog must have exactly one default active surface');
    expect(toolDockSurfaceCatalogValidationError({
      ...catalog,
      surfaces: [{ ...catalog.surfaces[0], defaultOpen: false }, catalog.surfaces[1]],
    })).toBe('The default active Tool Dock surface must be open');
  });

  it('creates ordered defaults and detached clones', () => {
    const reversed = { ...catalog, surfaces: [...catalog.surfaces].reverse() };
    const snapshot = createToolDockSnapshot(reversed);
    const clonedCatalog = cloneToolDockSurfaceCatalog(catalog);
    const clonedSnapshot = cloneToolDockSnapshot(snapshot);

    expect(snapshot).toEqual({
      catalogRevision: 1,
      openSurfaceIds: ['pipelines', 'tools'],
      activeSurfaceId: 'pipelines',
      collapsed: false,
      width: TOOL_DOCK_DEFAULT_WIDTH,
    });
    expect(clonedCatalog).toEqual(catalog);
    expect(clonedCatalog).not.toBe(catalog);
    expect(clonedCatalog.surfaces[0]).not.toBe(catalog.surfaces[0]);
    expect(clonedSnapshot).toEqual(snapshot);
    expect(clonedSnapshot.openSurfaceIds).not.toBe(snapshot.openSurfaceIds);
  });

  it('closes with next and previous fallback, empties, and reopens', () => {
    let snapshot = createToolDockSnapshot(catalog);
    snapshot = reduceToolDockSnapshot(snapshot, { type: 'close', surfaceId: 'pipelines' }, catalog);
    expect(snapshot.openSurfaceIds).toEqual(['tools']);
    expect(snapshot.activeSurfaceId).toBe('tools');

    snapshot = reduceToolDockSnapshot(snapshot, { type: 'open', surfaceId: 'pipelines' }, catalog);
    expect(snapshot.openSurfaceIds).toEqual(['tools', 'pipelines']);
    expect(snapshot.activeSurfaceId).toBe('pipelines');

    snapshot = reduceToolDockSnapshot(snapshot, { type: 'close', surfaceId: 'pipelines' }, catalog);
    expect(snapshot.openSurfaceIds).toEqual(['tools']);
    expect(snapshot.activeSurfaceId).toBe('tools');

    snapshot = reduceToolDockSnapshot(snapshot, { type: 'close', surfaceId: 'tools' }, catalog);
    expect(snapshot.openSurfaceIds).toEqual([]);
    expect(snapshot.activeSurfaceId).toBeNull();

    snapshot = reduceToolDockSnapshot(snapshot, { type: 'open', surfaceId: 'tools' }, catalog);
    expect(snapshot.openSurfaceIds).toEqual(['tools']);
    expect(snapshot.activeSurfaceId).toBe('tools');
  });

  it('validates complete snapshot invariants and catalog membership', () => {
    const snapshot = createToolDockSnapshot(catalog);
    expect(toolDockSnapshotValidationError(snapshot, catalog)).toBeNull();
    expect(toolDockSnapshotValidationError({ ...snapshot, openSurfaceIds: ['tools', 'tools'] }, catalog)).toBe(
      'Tool Dock open surfaces must be unique',
    );
    expect(toolDockSnapshotValidationError({ ...snapshot, activeSurfaceId: null }, catalog)).toBe(
      'Tool Dock with open surfaces must have an active surface',
    );
    expect(toolDockSnapshotValidationError({ ...snapshot, activeSurfaceId: 'missing' }, catalog)).toBe(
      'Tool Dock active surface ID is invalid',
    );
    expect(toolDockSnapshotValidationError(
      { ...snapshot, openSurfaceIds: ['tools'], activeSurfaceId: 'tools' },
      { ...catalog, surfaces: [catalog.surfaces[0]] },
    )).toBe('Tool Dock snapshot contains an unavailable surface');
  });

  it('moves tabs without changing active identity', () => {
    const activeTools = reduceToolDockSnapshot(
      createToolDockSnapshot(catalog),
      { type: 'activate', surfaceId: 'tools' },
      catalog,
    );
    const moved = reduceToolDockSnapshot(
      activeTools,
      { type: 'move', surfaceId: 'tools', toIndex: 0 },
      catalog,
    );
    expect(moved.openSurfaceIds).toEqual(['tools', 'pipelines']);
    expect(moved.activeSurfaceId).toBe('tools');
  });

  it('returns the same object for semantic no-ops', () => {
    const snapshot = createToolDockSnapshot(catalog);
    const unknownSurface = 'missing' as ToolDockSurfaceId;
    expect(reduceToolDockSnapshot(snapshot, { type: 'activate', surfaceId: 'pipelines' }, catalog)).toBe(snapshot);
    expect(reduceToolDockSnapshot(snapshot, { type: 'activate', surfaceId: unknownSurface }, catalog)).toBe(snapshot);
    expect(reduceToolDockSnapshot(snapshot, { type: 'open', surfaceId: 'pipelines' }, catalog)).toBe(snapshot);
    expect(reduceToolDockSnapshot(snapshot, { type: 'open', surfaceId: unknownSurface }, catalog)).toBe(snapshot);
    expect(reduceToolDockSnapshot(snapshot, { type: 'move', surfaceId: 'tools', toIndex: 1 }, catalog)).toBe(snapshot);
    expect(reduceToolDockSnapshot(snapshot, { type: 'move', surfaceId: unknownSurface, toIndex: 0 }, catalog)).toBe(snapshot);
    expect(reduceToolDockSnapshot(snapshot, { type: 'set-collapsed', collapsed: false }, catalog)).toBe(snapshot);
    const closed = reduceToolDockSnapshot(snapshot, { type: 'close', surfaceId: 'tools' }, catalog);
    expect(reduceToolDockSnapshot(closed, { type: 'close', surfaceId: 'tools' }, catalog)).toBe(closed);
    expect(reduceToolDockSnapshot(closed, { type: 'close', surfaceId: unknownSurface }, catalog)).toBe(closed);
  });

  it('preserves layout across collapse and clamps width to domain and viewport bounds', () => {
    let snapshot = createToolDockSnapshot(catalog);
    snapshot = reduceToolDockSnapshot(snapshot, { type: 'set-collapsed', collapsed: true }, catalog);
    snapshot = reduceToolDockSnapshot(snapshot, { type: 'set-width', width: 999 }, catalog);
    expect(snapshot.collapsed).toBe(true);
    expect(snapshot.width).toBe(TOOL_DOCK_MAX_WIDTH);
    expect(snapshot.openSurfaceIds).toEqual(['pipelines', 'tools']);

    snapshot = reduceToolDockSnapshot(
      snapshot,
      { type: 'set-width', width: 500, maximumWidth: 390 },
      catalog,
    );
    expect(snapshot.width).toBe(390);
    snapshot = reduceToolDockSnapshot(snapshot, { type: 'set-width', width: 10 }, catalog);
    expect(snapshot.width).toBe(TOOL_DOCK_MIN_WIDTH);
  });

  it('ignores non-finite width and invalid moves atomically', () => {
    const snapshot = createToolDockSnapshot(catalog);
    expect(reduceToolDockSnapshot(snapshot, { type: 'set-width', width: Number.NaN }, catalog)).toBe(snapshot);
    expect(reduceToolDockSnapshot(snapshot, { type: 'move', surfaceId: 'tools', toIndex: -1 }, catalog)).toBe(snapshot);
    expect(reduceToolDockSnapshot(snapshot, { type: 'move', surfaceId: 'tools', toIndex: 2 }, catalog)).toBe(snapshot);
  });

  it('reconciles catalog revisions without reopening user-closed surfaces', () => {
    let snapshot = createToolDockSnapshot(catalog);
    snapshot = reduceToolDockSnapshot(snapshot, { type: 'close', surfaceId: 'tools' }, catalog);
    const nextCatalog = { ...catalog, revision: 2 };
    const reconciled = reconcileToolDockSnapshot(snapshot, nextCatalog);
    expect(reconciled.catalogRevision).toBe(2);
    expect(reconciled.openSurfaceIds).toEqual(['pipelines']);
    expect(reconciled.activeSurfaceId).toBe('pipelines');
  });

  it('keeps revision-3 Terminal, Jobs, and Tunnel surfaces default closed during migration', () => {
    const revisionThree: ToolDockSurfaceCatalog = {
      revision: 3,
      surfaces: [
        ...catalog.surfaces,
        {
          id: 'terminal',
          label: 'Terminal',
          description: '模拟 Terminal 会话',
          icon: 'terminal',
          kind: 'terminal',
          defaultOrder: 2,
          defaultOpen: false,
          defaultActive: false,
        },
        {
          id: 'jobs',
          label: '后台任务',
          description: '模拟后台任务',
          icon: 'jobs',
          kind: 'background-jobs',
          defaultOrder: 3,
          defaultOpen: false,
          defaultActive: false,
        },
        {
          id: 'tunnel',
          label: 'Local Tunnel',
          description: '模拟 Local Tunnel',
          icon: 'tunnel',
          kind: 'local-tunnel',
          defaultOrder: 4,
          defaultOpen: false,
          defaultActive: false,
        },
      ],
    };
    const migrated = reconcileToolDockSnapshot(createToolDockSnapshot(catalog), revisionThree);
    expect(migrated).toMatchObject({
      catalogRevision: 3,
      openSurfaceIds: ['pipelines', 'tools'],
      activeSurfaceId: 'pipelines',
    });
    expect(reduceToolDockSnapshot(migrated, { type: 'open', surfaceId: 'terminal' }, revisionThree)).toMatchObject({
      openSurfaceIds: ['pipelines', 'tools', 'terminal'],
      activeSurfaceId: 'terminal',
    });
    expect(reduceToolDockSnapshot(migrated, { type: 'open', surfaceId: 'tunnel' }, revisionThree)).toMatchObject({
      openSurfaceIds: ['pipelines', 'tools', 'tunnel'],
      activeSurfaceId: 'tunnel',
    });

    const revisionTwo: ToolDockSurfaceCatalog = {
      revision: 2,
      surfaces: revisionThree.surfaces.filter((surface) => surface.id !== 'tunnel'),
    };
    const revisionTwoUserState = {
      catalogRevision: 2,
      openSurfaceIds: ['jobs', 'pipelines', 'terminal'] as ToolDockSurfaceId[],
      activeSurfaceId: 'jobs' as const,
      collapsed: true,
      width: 512,
    };
    expect(toolDockSnapshotValidationError(revisionTwoUserState, revisionTwo)).toBeNull();
    expect(reconcileToolDockSnapshot(revisionTwoUserState, revisionThree)).toEqual({
      ...revisionTwoUserState,
      catalogRevision: 3,
    });
  });

  it('removes unavailable surfaces and selects the first remaining open surface', () => {
    const toolsOnlyCatalog: ToolDockSurfaceCatalog = {
      revision: 2,
      surfaces: [{
        ...catalog.surfaces[1],
        defaultOrder: 0,
        defaultActive: true,
      }],
    };
    const reconciled = reconcileToolDockSnapshot(createToolDockSnapshot(catalog), toolsOnlyCatalog);
    expect(reconciled.openSurfaceIds).toEqual(['tools']);
    expect(reconciled.activeSurfaceId).toBe('tools');
    expect(reconciled.catalogRevision).toBe(2);
  });

  it('initializes an empty pre-catalog snapshot on reconciliation', () => {
    expect(reconcileToolDockSnapshot(createEmptyToolDockSnapshot(), catalog)).toEqual(
      createToolDockSnapshot(catalog),
    );
  });

  it('initializes before applying an action and ignores a stale catalog revision', () => {
    const initializedAndClosed = reduceToolDockSnapshot(
      createEmptyToolDockSnapshot(),
      { type: 'close', surfaceId: 'pipelines' },
      catalog,
    );
    expect(initializedAndClosed).toMatchObject({
      catalogRevision: 1,
      openSurfaceIds: ['tools'],
      activeSurfaceId: 'tools',
    });

    const current = createToolDockSnapshot({ ...catalog, revision: 2 });
    expect(reconcileToolDockSnapshot(current, catalog)).toBe(current);
  });
});
