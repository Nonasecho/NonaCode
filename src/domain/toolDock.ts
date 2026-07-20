import { AppError } from '../shared/types';

export const TOOL_DOCK_SURFACE_IDS = ['pipelines', 'tools', 'terminal', 'jobs', 'tunnel'] as const;
export type ToolDockSurfaceId = (typeof TOOL_DOCK_SURFACE_IDS)[number];

export const TOOL_DOCK_SURFACE_ICON_KEYS = ['pipelines', 'tools', 'terminal', 'jobs', 'tunnel'] as const;
export type ToolDockSurfaceIconKey = (typeof TOOL_DOCK_SURFACE_ICON_KEYS)[number];

export const TOOL_DOCK_SURFACE_KINDS = ['pipeline', 'launcher', 'terminal', 'background-jobs', 'local-tunnel'] as const;
export type ToolDockSurfaceKind = (typeof TOOL_DOCK_SURFACE_KINDS)[number];

export const TOOL_DOCK_MIN_WIDTH = 320;
export const TOOL_DOCK_DEFAULT_WIDTH = 420;
export const TOOL_DOCK_MAX_WIDTH = 560;

export interface ToolDockSurfaceDefinition {
  id: ToolDockSurfaceId;
  label: string;
  description: string;
  icon: ToolDockSurfaceIconKey;
  kind: ToolDockSurfaceKind;
  defaultOrder: number;
  defaultOpen: boolean;
  defaultActive: boolean;
}

export interface ToolDockSurfaceCatalog {
  revision: number;
  surfaces: ToolDockSurfaceDefinition[];
}

export interface ToolDockSnapshot {
  catalogRevision: number;
  openSurfaceIds: ToolDockSurfaceId[];
  activeSurfaceId: ToolDockSurfaceId | null;
  collapsed: boolean;
  width: number;
}

export type ToolDockAction =
  | { type: 'reconcile'; catalog: ToolDockSurfaceCatalog }
  | { type: 'activate'; surfaceId: ToolDockSurfaceId }
  | { type: 'open'; surfaceId: ToolDockSurfaceId }
  | { type: 'close'; surfaceId: ToolDockSurfaceId }
  | { type: 'move'; surfaceId: ToolDockSurfaceId; toIndex: number }
  | { type: 'set-collapsed'; collapsed: boolean }
  | { type: 'set-width'; width: number; maximumWidth?: number };

export function cloneToolDockSurfaceDefinition(
  surface: ToolDockSurfaceDefinition,
): ToolDockSurfaceDefinition {
  return { ...surface };
}

export function cloneToolDockSurfaceCatalog(catalog: ToolDockSurfaceCatalog): ToolDockSurfaceCatalog {
  return {
    revision: catalog.revision,
    surfaces: catalog.surfaces.map(cloneToolDockSurfaceDefinition),
  };
}

export function cloneToolDockSnapshot(snapshot: ToolDockSnapshot): ToolDockSnapshot {
  return {
    ...snapshot,
    openSurfaceIds: [...snapshot.openSurfaceIds],
  };
}

export function assertToolDockSurfaceCatalog(value: unknown): asserts value is ToolDockSurfaceCatalog {
  const error = toolDockSurfaceCatalogValidationError(value);
  if (error) throw new AppError('VALIDATION_ERROR', error);
}

export function toolDockSurfaceCatalogValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Tool Dock surface catalog must be an object';
  if (!isPositiveInteger(value.revision)) return 'Tool Dock catalog revision must be positive';
  if (!Array.isArray(value.surfaces) || value.surfaces.length === 0) {
    return 'Tool Dock catalog must contain surfaces';
  }

  const ids = new Set<ToolDockSurfaceId>();
  const orders = new Set<number>();
  let activeDefaults = 0;
  for (const surface of value.surfaces) {
    if (!isRecord(surface)) return 'Tool Dock surface must be an object';
    if (!isToolDockSurfaceId(surface.id)) return 'Tool Dock surface ID is invalid';
    if (ids.has(surface.id)) return 'Tool Dock surface IDs must be unique';
    ids.add(surface.id);
    if (!canonicalText(surface.label, 40)) return 'Tool Dock surface label is invalid';
    if (!canonicalText(surface.description, 160)) return 'Tool Dock surface description is invalid';
    if (!isToolDockSurfaceIconKey(surface.icon)) return 'Tool Dock surface icon is invalid';
    if (!isToolDockSurfaceKind(surface.kind)) return 'Tool Dock surface kind is invalid';
    if (!Number.isInteger(surface.defaultOrder) || (surface.defaultOrder as number) < 0) {
      return 'Tool Dock default order is invalid';
    }
    if (orders.has(surface.defaultOrder as number)) return 'Tool Dock default order must be unique';
    orders.add(surface.defaultOrder as number);
    if (typeof surface.defaultOpen !== 'boolean' || typeof surface.defaultActive !== 'boolean') {
      return 'Tool Dock default flags are invalid';
    }
    if (surface.defaultActive) {
      activeDefaults += 1;
      if (!surface.defaultOpen) return 'The default active Tool Dock surface must be open';
    }
  }

  if (activeDefaults !== 1) return 'Tool Dock catalog must have exactly one default active surface';
  return null;
}

export function createEmptyToolDockSnapshot(): ToolDockSnapshot {
  return {
    catalogRevision: 0,
    openSurfaceIds: [],
    activeSurfaceId: null,
    collapsed: false,
    width: TOOL_DOCK_DEFAULT_WIDTH,
  };
}

export function createToolDockSnapshot(catalog: ToolDockSurfaceCatalog): ToolDockSnapshot {
  assertToolDockSurfaceCatalog(catalog);
  const ordered = orderedSurfaces(catalog);
  const openSurfaceIds = ordered.filter((surface) => surface.defaultOpen).map((surface) => surface.id);
  const activeSurfaceId = ordered.find((surface) => surface.defaultActive)?.id ?? null;
  return {
    catalogRevision: catalog.revision,
    openSurfaceIds,
    activeSurfaceId,
    collapsed: false,
    width: TOOL_DOCK_DEFAULT_WIDTH,
  };
}

export function reconcileToolDockSnapshot(
  snapshot: ToolDockSnapshot,
  catalog: ToolDockSurfaceCatalog,
): ToolDockSnapshot {
  assertToolDockSurfaceCatalog(catalog);
  if (snapshot.catalogRevision === 0) return createToolDockSnapshot(catalog);
  if (catalog.revision < snapshot.catalogRevision) return snapshot;

  const validationError = toolDockSnapshotValidationError(snapshot, null);
  if (validationError) throw new AppError('VALIDATION_ERROR', validationError);

  const available = new Set(catalog.surfaces.map((surface) => surface.id));
  const openSurfaceIds = snapshot.openSurfaceIds.filter((surfaceId) => available.has(surfaceId));
  const activeSurfaceId = snapshot.activeSurfaceId && openSurfaceIds.includes(snapshot.activeSurfaceId)
    ? snapshot.activeSurfaceId
    : openSurfaceIds[0] ?? null;

  if (
    snapshot.catalogRevision === catalog.revision
    && snapshot.activeSurfaceId === activeSurfaceId
    && sameIds(snapshot.openSurfaceIds, openSurfaceIds)
  ) {
    return snapshot;
  }

  return {
    ...snapshot,
    catalogRevision: catalog.revision,
    openSurfaceIds,
    activeSurfaceId,
  };
}

export function reduceToolDockSnapshot(
  snapshot: ToolDockSnapshot,
  action: ToolDockAction,
  catalog: ToolDockSurfaceCatalog,
): ToolDockSnapshot {
  assertToolDockSurfaceCatalog(catalog);
  if (action.type === 'reconcile') return reconcileToolDockSnapshot(snapshot, action.catalog);
  if (snapshot.catalogRevision === 0) {
    return reduceToolDockSnapshot(createToolDockSnapshot(catalog), action, catalog);
  }
  const validationError = toolDockSnapshotValidationError(snapshot, catalog);
  if (validationError) throw new AppError('VALIDATION_ERROR', validationError);

  switch (action.type) {
    case 'activate':
      if (!snapshot.openSurfaceIds.includes(action.surfaceId) || snapshot.activeSurfaceId === action.surfaceId) {
        return snapshot;
      }
      return { ...snapshot, activeSurfaceId: action.surfaceId };
    case 'open': {
      if (!catalog.surfaces.some((surface) => surface.id === action.surfaceId)) return snapshot;
      if (snapshot.openSurfaceIds.includes(action.surfaceId)) {
        return snapshot.activeSurfaceId === action.surfaceId
          ? snapshot
          : { ...snapshot, activeSurfaceId: action.surfaceId };
      }
      return {
        ...snapshot,
        openSurfaceIds: [...snapshot.openSurfaceIds, action.surfaceId],
        activeSurfaceId: action.surfaceId,
      };
    }
    case 'close': {
      const index = snapshot.openSurfaceIds.indexOf(action.surfaceId);
      if (index < 0) return snapshot;
      const openSurfaceIds = snapshot.openSurfaceIds.filter((surfaceId) => surfaceId !== action.surfaceId);
      const activeSurfaceId = snapshot.activeSurfaceId === action.surfaceId
        ? openSurfaceIds[index] ?? openSurfaceIds[index - 1] ?? null
        : snapshot.activeSurfaceId;
      return { ...snapshot, openSurfaceIds, activeSurfaceId };
    }
    case 'move': {
      const fromIndex = snapshot.openSurfaceIds.indexOf(action.surfaceId);
      if (
        fromIndex < 0
        || !Number.isInteger(action.toIndex)
        || action.toIndex < 0
        || action.toIndex >= snapshot.openSurfaceIds.length
        || fromIndex === action.toIndex
      ) {
        return snapshot;
      }
      const openSurfaceIds = [...snapshot.openSurfaceIds];
      const [moved] = openSurfaceIds.splice(fromIndex, 1);
      openSurfaceIds.splice(action.toIndex, 0, moved);
      return { ...snapshot, openSurfaceIds };
    }
    case 'set-collapsed':
      return snapshot.collapsed === action.collapsed ? snapshot : { ...snapshot, collapsed: action.collapsed };
    case 'set-width': {
      if (!Number.isFinite(action.width)) return snapshot;
      const width = clampToolDockWidth(action.width, action.maximumWidth);
      return snapshot.width === width ? snapshot : { ...snapshot, width };
    }
    default:
      return assertNever(action);
  }
}

export function clampToolDockWidth(width: number, maximumWidth = TOOL_DOCK_MAX_WIDTH): number {
  const effectiveMaximum = Number.isFinite(maximumWidth)
    ? Math.max(TOOL_DOCK_MIN_WIDTH, Math.min(TOOL_DOCK_MAX_WIDTH, Math.floor(maximumWidth)))
    : TOOL_DOCK_MAX_WIDTH;
  return Math.max(TOOL_DOCK_MIN_WIDTH, Math.min(effectiveMaximum, Math.round(width)));
}

export function toolDockSnapshotValidationError(
  value: unknown,
  catalog: ToolDockSurfaceCatalog | null,
): string | null {
  if (!isRecord(value)) return 'Tool Dock snapshot must be an object';
  if (!Number.isInteger(value.catalogRevision) || (value.catalogRevision as number) < 0) {
    return 'Tool Dock snapshot catalog revision is invalid';
  }
  if (!Array.isArray(value.openSurfaceIds)) return 'Tool Dock open surfaces must be an array';
  const openSurfaceIds = value.openSurfaceIds;
  if (!openSurfaceIds.every(isToolDockSurfaceId)) return 'Tool Dock open surface ID is invalid';
  if (new Set(openSurfaceIds).size !== openSurfaceIds.length) return 'Tool Dock open surfaces must be unique';
  if (value.activeSurfaceId !== null && !isToolDockSurfaceId(value.activeSurfaceId)) {
    return 'Tool Dock active surface ID is invalid';
  }
  if (value.activeSurfaceId !== null && !openSurfaceIds.includes(value.activeSurfaceId)) {
    return 'Tool Dock active surface must be open';
  }
  if (openSurfaceIds.length > 0 && value.activeSurfaceId === null) {
    return 'Tool Dock with open surfaces must have an active surface';
  }
  if (typeof value.collapsed !== 'boolean') return 'Tool Dock collapsed flag is invalid';
  if (
    !Number.isInteger(value.width)
    || (value.width as number) < TOOL_DOCK_MIN_WIDTH
    || (value.width as number) > TOOL_DOCK_MAX_WIDTH
  ) {
    return 'Tool Dock width is invalid';
  }
  if (catalog) {
    const catalogError = toolDockSurfaceCatalogValidationError(catalog);
    if (catalogError) return catalogError;
    const available = new Set(catalog.surfaces.map((surface) => surface.id));
    if (openSurfaceIds.some((surfaceId) => !available.has(surfaceId))) {
      return 'Tool Dock snapshot contains an unavailable surface';
    }
  }
  return null;
}

function orderedSurfaces(catalog: ToolDockSurfaceCatalog): ToolDockSurfaceDefinition[] {
  return [...catalog.surfaces].sort((left, right) => left.defaultOrder - right.defaultOrder);
}

function sameIds(left: ToolDockSurfaceId[], right: ToolDockSurfaceId[]): boolean {
  return left.length === right.length && left.every((surfaceId, index) => surfaceId === right[index]);
}

function isToolDockSurfaceId(value: unknown): value is ToolDockSurfaceId {
  return typeof value === 'string' && TOOL_DOCK_SURFACE_IDS.includes(value as ToolDockSurfaceId);
}

function isToolDockSurfaceIconKey(value: unknown): value is ToolDockSurfaceIconKey {
  return typeof value === 'string' && TOOL_DOCK_SURFACE_ICON_KEYS.includes(value as ToolDockSurfaceIconKey);
}

function isToolDockSurfaceKind(value: unknown): value is ToolDockSurfaceKind {
  return typeof value === 'string' && TOOL_DOCK_SURFACE_KINDS.includes(value as ToolDockSurfaceKind);
}

function canonicalText(value: unknown, maximumLength: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= maximumLength && value === value.trim();
}

function isPositiveInteger(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) > 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertNever(value: never): never {
  throw new Error(`Unhandled Tool Dock action: ${String(value)}`);
}
