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
      id: 'terminal',
      label: 'Terminal',
      description: '管理模拟 Terminal 会话',
      icon: 'terminal',
      kind: 'terminal',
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
      openSurfaceIds: ['pipelines', 'terminal'],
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
    expect(snapshot.openSurfaceIds).toEqual(['terminal']);
    expect(snapshot.activeSurfaceId).toBe('terminal');

    snapshot = reduceToolDockSnapshot(snapshot, { type: 'open', surfaceId: 'pipelines' }, catalog);
    expect(snapshot.openSurfaceIds).toEqual(['terminal', 'pipelines']);
    expect(snapshot.activeSurfaceId).toBe('pipelines');

    snapshot = reduceToolDockSnapshot(snapshot, { type: 'close', surfaceId: 'pipelines' }, catalog);
    expect(snapshot.openSurfaceIds).toEqual(['terminal']);
    expect(snapshot.activeSurfaceId).toBe('terminal');

    snapshot = reduceToolDockSnapshot(snapshot, { type: 'close', surfaceId: 'terminal' }, catalog);
    expect(snapshot.openSurfaceIds).toEqual([]);
    expect(snapshot.activeSurfaceId).toBeNull();

    snapshot = reduceToolDockSnapshot(snapshot, { type: 'open', surfaceId: 'terminal' }, catalog);
    expect(snapshot.openSurfaceIds).toEqual(['terminal']);
    expect(snapshot.activeSurfaceId).toBe('terminal');
  });

  it('validates complete snapshot invariants and catalog membership', () => {
    const snapshot = createToolDockSnapshot(catalog);
    expect(toolDockSnapshotValidationError(snapshot, catalog)).toBeNull();
    expect(toolDockSnapshotValidationError({ ...snapshot, openSurfaceIds: ['terminal', 'terminal'] }, catalog)).toBe(
      'Tool Dock open surfaces must be unique',
    );
    expect(toolDockSnapshotValidationError({ ...snapshot, activeSurfaceId: null }, catalog)).toBe(
      'Tool Dock with open surfaces must have an active surface',
    );
    expect(toolDockSnapshotValidationError({ ...snapshot, activeSurfaceId: 'missing' }, catalog)).toBe(
      'Tool Dock active surface ID is invalid',
    );
    expect(toolDockSnapshotValidationError(
      { ...snapshot, openSurfaceIds: ['terminal'], activeSurfaceId: 'terminal' },
      { ...catalog, surfaces: [catalog.surfaces[0]] },
    )).toBe('Tool Dock snapshot contains an unavailable surface');
  });

  it('moves tabs without changing active identity', () => {
    const activeTerminal = reduceToolDockSnapshot(
      createToolDockSnapshot(catalog),
      { type: 'activate', surfaceId: 'terminal' },
      catalog,
    );
    const moved = reduceToolDockSnapshot(
      activeTerminal,
      { type: 'move', surfaceId: 'terminal', toIndex: 0 },
      catalog,
    );
    expect(moved.openSurfaceIds).toEqual(['terminal', 'pipelines']);
    expect(moved.activeSurfaceId).toBe('terminal');
  });

  it('returns the same object for semantic no-ops', () => {
    const snapshot = createToolDockSnapshot(catalog);
    const unknownSurface = 'missing' as ToolDockSurfaceId;
    expect(reduceToolDockSnapshot(snapshot, { type: 'activate', surfaceId: 'pipelines' }, catalog)).toBe(snapshot);
    expect(reduceToolDockSnapshot(snapshot, { type: 'activate', surfaceId: unknownSurface }, catalog)).toBe(snapshot);
    expect(reduceToolDockSnapshot(snapshot, { type: 'open', surfaceId: 'pipelines' }, catalog)).toBe(snapshot);
    expect(reduceToolDockSnapshot(snapshot, { type: 'open', surfaceId: unknownSurface }, catalog)).toBe(snapshot);
    expect(reduceToolDockSnapshot(snapshot, { type: 'move', surfaceId: 'terminal', toIndex: 1 }, catalog)).toBe(snapshot);
    expect(reduceToolDockSnapshot(snapshot, { type: 'move', surfaceId: unknownSurface, toIndex: 0 }, catalog)).toBe(snapshot);
    expect(reduceToolDockSnapshot(snapshot, { type: 'set-collapsed', collapsed: false }, catalog)).toBe(snapshot);
    const closed = reduceToolDockSnapshot(snapshot, { type: 'close', surfaceId: 'terminal' }, catalog);
    expect(reduceToolDockSnapshot(closed, { type: 'close', surfaceId: 'terminal' }, catalog)).toBe(closed);
    expect(reduceToolDockSnapshot(closed, { type: 'close', surfaceId: unknownSurface }, catalog)).toBe(closed);
  });

  it('preserves layout across collapse and clamps width to domain and viewport bounds', () => {
    let snapshot = createToolDockSnapshot(catalog);
    snapshot = reduceToolDockSnapshot(snapshot, { type: 'set-collapsed', collapsed: true }, catalog);
    snapshot = reduceToolDockSnapshot(snapshot, { type: 'set-width', width: 999 }, catalog);
    expect(snapshot.collapsed).toBe(true);
    expect(snapshot.width).toBe(TOOL_DOCK_MAX_WIDTH);
    expect(snapshot.openSurfaceIds).toEqual(['pipelines', 'terminal']);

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
    expect(reduceToolDockSnapshot(snapshot, { type: 'move', surfaceId: 'terminal', toIndex: -1 }, catalog)).toBe(snapshot);
    expect(reduceToolDockSnapshot(snapshot, { type: 'move', surfaceId: 'terminal', toIndex: 2 }, catalog)).toBe(snapshot);
  });

  it('reconciles catalog revisions without reopening user-closed surfaces', () => {
    let snapshot = createToolDockSnapshot(catalog);
    snapshot = reduceToolDockSnapshot(snapshot, { type: 'close', surfaceId: 'terminal' }, catalog);
    const nextCatalog = { ...catalog, revision: 2 };
    const reconciled = reconcileToolDockSnapshot(snapshot, nextCatalog);
    expect(reconciled.catalogRevision).toBe(2);
    expect(reconciled.openSurfaceIds).toEqual(['pipelines']);
    expect(reconciled.activeSurfaceId).toBe('pipelines');
  });

  it('keeps revision-4 Jobs and Tunnel surfaces default closed during migration', () => {
    const revisionFour: ToolDockSurfaceCatalog = {
      revision: 4,
      surfaces: [
        ...catalog.surfaces,
        {
          id: 'jobs',
          label: '后台任务',
          description: '模拟后台任务',
          icon: 'jobs',
          kind: 'background-jobs',
          defaultOrder: 2,
          defaultOpen: false,
          defaultActive: false,
        },
        {
          id: 'tunnel',
          label: 'Local Tunnel',
          description: '模拟 Local Tunnel',
          icon: 'tunnel',
          kind: 'local-tunnel',
          defaultOrder: 3,
          defaultOpen: false,
          defaultActive: false,
        },
      ],
    };
    const migrated = reconcileToolDockSnapshot(createToolDockSnapshot(catalog), revisionFour);
    expect(migrated).toMatchObject({
      catalogRevision: 4,
      openSurfaceIds: ['pipelines', 'terminal'],
      activeSurfaceId: 'pipelines',
    });
    expect(reduceToolDockSnapshot(migrated, { type: 'open', surfaceId: 'jobs' }, revisionFour)).toMatchObject({
      openSurfaceIds: ['pipelines', 'terminal', 'jobs'],
      activeSurfaceId: 'jobs',
    });
    expect(reduceToolDockSnapshot(migrated, { type: 'open', surfaceId: 'tunnel' }, revisionFour)).toMatchObject({
      openSurfaceIds: ['pipelines', 'terminal', 'tunnel'],
      activeSurfaceId: 'tunnel',
    });

    const revisionThree: ToolDockSurfaceCatalog = {
      revision: 3,
      surfaces: revisionFour.surfaces.filter((surface) => surface.id !== 'tunnel'),
    };
    const revisionThreeUserState = {
      catalogRevision: 3,
      openSurfaceIds: ['jobs', 'pipelines', 'terminal'] as ToolDockSurfaceId[],
      activeSurfaceId: 'jobs' as const,
      collapsed: true,
      width: 512,
    };
    expect(toolDockSnapshotValidationError(revisionThreeUserState, revisionThree)).toBeNull();
    expect(reconcileToolDockSnapshot(revisionThreeUserState, revisionFour)).toEqual({
      ...revisionThreeUserState,
      catalogRevision: 4,
    });
  });

  it('removes unavailable surfaces and selects the first remaining open surface', () => {
    const terminalOnlyCatalog: ToolDockSurfaceCatalog = {
      revision: 2,
      surfaces: [{
        ...catalog.surfaces[1],
        defaultOrder: 0,
        defaultActive: true,
      }],
    };
    const reconciled = reconcileToolDockSnapshot(createToolDockSnapshot(catalog), terminalOnlyCatalog);
    expect(reconciled.openSurfaceIds).toEqual(['terminal']);
    expect(reconciled.activeSurfaceId).toBe('terminal');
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
      openSurfaceIds: ['terminal'],
      activeSurfaceId: 'terminal',
    });

    const current = createToolDockSnapshot({ ...catalog, revision: 2 });
    expect(reconcileToolDockSnapshot(current, catalog)).toBe(current);
  });
});
