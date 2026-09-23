import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import {
  ListChecks,
  ListTodo,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  RadioTower,
  Terminal,
  Wrench,
  X,
} from 'lucide-react';
import {
  TOOL_DOCK_DEFAULT_WIDTH,
  TOOL_DOCK_MAX_WIDTH,
  TOOL_DOCK_MIN_WIDTH,
  type ToolDockAction,
  type ToolDockSnapshot,
  type ToolDockSurfaceCatalog,
  type ToolDockSurfaceDefinition,
  type ToolDockSurfaceIconKey,
  type ToolDockSurfaceId,
} from '../../domain/toolDock';
import { useI18n, type Locale, type Translate } from '../../i18n';

const TOOL_DOCK_SHELL_RESERVE = 560;
const TOOL_DOCK_RESIZE_STEP = 24;

export interface ToolDockViewProps {
  catalog: ToolDockSurfaceCatalog | null;
  snapshot: ToolDockSnapshot;
  badges?: Partial<Record<ToolDockSurfaceId, number>>;
  onAction: (action: ToolDockAction) => void;
  renderSurface: (surfaceId: ToolDockSurfaceId) => ReactNode;
}

interface ResizeOrigin {
  clientX: number;
  width: number;
}

interface TabDragState {
  surfaceId: ToolDockSurfaceId;
  pointerId: number;
  startClientX: number;
  dragging: boolean;
  currentIndex: number;
}

const TAB_DRAG_THRESHOLD_PX = 5;

export function ToolDockView({
  catalog,
  snapshot,
  badges = {},
  onAction,
  renderSurface,
}: ToolDockViewProps) {
  const { t, locale } = useI18n();
  const [openerVisible, setOpenerVisible] = useState(false);
  const [maximumWidth, setMaximumWidth] = useState(() => toolDockMaximumWidth(currentViewportWidth()));
  const [resizeOrigin, setResizeOrigin] = useState<ResizeOrigin | null>(null);
  const [draggingSurfaceId, setDraggingSurfaceId] = useState<ToolDockSurfaceId | null>(null);
  const openerRef = useRef<HTMLButtonElement>(null);
  const firstMenuItemRef = useRef<HTMLButtonElement>(null);
  const tablistRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef(new Map<ToolDockSurfaceId, HTMLButtonElement>());
  const focusAfterChangeRef = useRef<ToolDockSurfaceId | null>(null);
  const focusOpenerAfterChangeRef = useRef(false);
  const tabDragStateRef = useRef<TabDragState | null>(null);
  const suppressTabClickRef = useRef(false);

  const surfacesById = useMemo(
    () => new Map((catalog?.surfaces ?? []).map((surface) => [surface.id, surface])),
    [catalog],
  );
  const openSurfaces = snapshot.openSurfaceIds
    .map((surfaceId) => surfacesById.get(surfaceId))
    .filter((surface): surface is ToolDockSurfaceDefinition => Boolean(surface));
  const closedSurfaces = (catalog?.surfaces ?? []).filter(
    (surface) => !snapshot.openSurfaceIds.includes(surface.id),
  );
  const activeSurface = snapshot.activeSurfaceId
    ? surfacesById.get(snapshot.activeSurfaceId) ?? null
    : null;

  useEffect(() => {
    const surfaceId = focusAfterChangeRef.current;
    if (surfaceId) {
      focusAfterChangeRef.current = null;
      tabRefs.current.get(surfaceId)?.focus();
      return;
    }
    if (focusOpenerAfterChangeRef.current) {
      focusOpenerAfterChangeRef.current = false;
      openerRef.current?.focus();
    }
  }, [snapshot.openSurfaceIds]);

  useEffect(() => {
    if (openerVisible) firstMenuItemRef.current?.focus();
  }, [openerVisible]);

  useEffect(() => {
    function handleViewportResize() {
      const nextMaximum = toolDockMaximumWidth(currentViewportWidth());
      setMaximumWidth(nextMaximum);
      if (snapshot.width > nextMaximum) {
        onAction({ type: 'set-width', width: snapshot.width, maximumWidth: nextMaximum });
      }
    }

    window.addEventListener('resize', handleViewportResize);
    return () => window.removeEventListener('resize', handleViewportResize);
  }, [onAction, snapshot.width]);

  useEffect(() => {
    if (!resizeOrigin) return;
    const origin = resizeOrigin;

    function handlePointerMove(event: globalThis.PointerEvent) {
      const width = origin.width + origin.clientX - event.clientX;
      onAction({ type: 'set-width', width, maximumWidth });
    }

    function handlePointerUp() {
      setResizeOrigin(null);
    }

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp, { once: true });
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [maximumWidth, onAction, resizeOrigin]);

  function activateFromKeyboard(event: KeyboardEvent<HTMLButtonElement>, surfaceId: ToolDockSurfaceId) {
    const currentIndex = snapshot.openSurfaceIds.indexOf(surfaceId);
    if (currentIndex < 0) return;
    // Ctrl/Cmd + 方向键：移动标签位置（拖拽的键盘等价操作）
    if ((event.ctrlKey || event.metaKey) && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      const offset = event.key === 'ArrowRight' ? 1 : -1;
      const targetIndex = currentIndex + offset;
      if (targetIndex < 0 || targetIndex >= snapshot.openSurfaceIds.length) return;
      event.preventDefault();
      moveSurface(surfaceId, targetIndex);
      return;
    }
    let nextIndex: number | null = null;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      const offset = event.key === 'ArrowRight' ? 1 : -1;
      nextIndex = (currentIndex + offset + snapshot.openSurfaceIds.length) % snapshot.openSurfaceIds.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = snapshot.openSurfaceIds.length - 1;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    const nextId = snapshot.openSurfaceIds[nextIndex];
    onAction({ type: 'activate', surfaceId: nextId });
    tabRefs.current.get(nextId)?.focus();
  }

  function closeSurface(surfaceId: ToolDockSurfaceId) {
    const index = snapshot.openSurfaceIds.indexOf(surfaceId);
    const remaining = snapshot.openSurfaceIds.filter((openId) => openId !== surfaceId);
    focusAfterChangeRef.current = remaining[index] ?? remaining[index - 1] ?? null;
    focusOpenerAfterChangeRef.current = remaining.length === 0;
    onAction({ type: 'close', surfaceId });
  }

  function moveSurface(surfaceId: ToolDockSurfaceId, toIndex: number) {
    focusAfterChangeRef.current = surfaceId;
    onAction({ type: 'move', surfaceId, toIndex });
  }

  function openSurface(surfaceId: ToolDockSurfaceId) {
    focusAfterChangeRef.current = surfaceId;
    onAction({ type: 'open', surfaceId });
    setOpenerVisible(false);
    openerRef.current?.focus();
  }

  function tabDropIndex(clientX: number): number {
    const list = tablistRef.current;
    if (!list) return tabDragStateRef.current?.currentIndex ?? 0;
    const groups = Array.from(list.children) as HTMLElement[];
    for (let index = 0; index < groups.length; index += 1) {
      const rect = groups[index].getBoundingClientRect();
      if (clientX < rect.left + rect.width / 2) return index;
    }
    return Math.max(0, groups.length - 1);
  }

  function handleTabPointerDown(event: PointerEvent<HTMLButtonElement>, surfaceId: ToolDockSurfaceId) {
    if (event.button !== 0 || snapshot.openSurfaceIds.length < 2) return;
    tabDragStateRef.current = {
      surfaceId,
      pointerId: event.pointerId,
      startClientX: event.clientX,
      dragging: false,
      currentIndex: snapshot.openSurfaceIds.indexOf(surfaceId),
    };
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // jsdom 等环境不支持 pointer capture 时忽略
    }
  }

  function handleTabPointerMove(event: PointerEvent<HTMLButtonElement>) {
    const drag = tabDragStateRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!drag.dragging) {
      if (Math.abs(event.clientX - drag.startClientX) < TAB_DRAG_THRESHOLD_PX) return;
      drag.dragging = true;
      setDraggingSurfaceId(drag.surfaceId);
    }
    const targetIndex = tabDropIndex(event.clientX);
    if (targetIndex !== drag.currentIndex) {
      drag.currentIndex = targetIndex;
      moveSurface(drag.surfaceId, targetIndex);
    }
  }

  function handleTabPointerEnd(event: PointerEvent<HTMLButtonElement>) {
    const drag = tabDragStateRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (drag.dragging) suppressTabClickRef.current = true;
    tabDragStateRef.current = null;
    setDraggingSurfaceId(null);
    try {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    } catch {
      // jsdom 等环境不支持 pointer capture 时忽略
    }
  }

  function handleTabClick(surfaceId: ToolDockSurfaceId) {
    if (suppressTabClickRef.current) {
      suppressTabClickRef.current = false;
      return;
    }
    onAction({ type: 'activate', surfaceId });
  }

  function handleResizeKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    let width: number | null = null;
    if (event.key === 'ArrowLeft') width = snapshot.width + TOOL_DOCK_RESIZE_STEP;
    if (event.key === 'ArrowRight') width = snapshot.width - TOOL_DOCK_RESIZE_STEP;
    if (event.key === 'Home') width = TOOL_DOCK_MIN_WIDTH;
    if (event.key === 'End') width = maximumWidth;
    if (width === null) return;
    event.preventDefault();
    onAction({ type: 'set-width', width, maximumWidth });
  }

  function handleResizePointerDown(event: PointerEvent<HTMLDivElement>) {
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setResizeOrigin({ clientX: event.clientX, width: snapshot.width });
  }

  function renderOpener(compact: boolean) {
    return (
      <div className="relative">
        <button
          ref={openerRef}
          type="button"
          className={compact ? 'panel-toggle' : 'icon-button'}
          aria-label={t('dock.openTab')}
          title={t('dock.openTab')}
          aria-haspopup="menu"
          aria-expanded={openerVisible}
          disabled={closedSurfaces.length === 0}
          onClick={() => setOpenerVisible((visible) => !visible)}
        >
          <Plus size={18} />
        </button>
        {openerVisible ? (
          <div
            role="menu"
            aria-label={t('dock.availableTabs')}
            className={[
              'absolute z-30 w-48 overflow-hidden rounded-[8px] border border-line-200 bg-surface p-1 shadow-lg',
              compact ? 'bottom-0 right-12' : 'right-0 top-10',
            ].join(' ')}
            onKeyDown={(event) => {
              if (event.key !== 'Escape') return;
              event.preventDefault();
              setOpenerVisible(false);
              openerRef.current?.focus();
            }}
          >
            {closedSurfaces.map((surface, index) => (
              <button
                key={surface.id}
                ref={index === 0 ? firstMenuItemRef : undefined}
                type="button"
                role="menuitem"
                className="flex h-9 w-full items-center gap-2 rounded-[6px] px-2 text-left text-[12px] text-ink-700 hover:bg-surface-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
                onClick={() => openSurface(surface.id)}
              >
                <ToolDockIcon icon={surface.icon} size={15} />
                <span className="truncate">{surfaceLabel(surface, t, locale)}</span>
              </button>
            ))}
          </div>
        ) : null}
      </div>
    );
  }

  if (snapshot.collapsed) {
    return (
      <aside
        aria-label={t('dock.aria')}
        data-tool-dock-version="t03"
        className="flex h-full w-[64px] shrink-0 flex-col items-center border-l border-line-200 bg-surface py-4"
      >
        <button
          type="button"
          className="panel-toggle"
          onClick={() => onAction({ type: 'set-collapsed', collapsed: false })}
          aria-label={t('dock.expand')}
          title={t('dock.expand')}
        >
          <PanelRightOpen size={18} />
        </button>
        <div className="mt-6 flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-1">
          {openSurfaces.map((surface) => (
            <button
              key={surface.id}
              type="button"
              className={[
                'relative flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] outline-none transition focus-visible:ring-2 focus-visible:ring-sky-300',
                snapshot.activeSurfaceId === surface.id
                  ? 'bg-accent text-white shadow-sm'
                  : 'text-ink-muted-500 hover:bg-surface-raised hover:text-ink-900',
              ].join(' ')}
              aria-label={surfaceLabel(surface, t, locale)}
              title={surfaceLabel(surface, t, locale)}
              aria-pressed={snapshot.activeSurfaceId === surface.id}
              onClick={() => {
                onAction({ type: 'activate', surfaceId: surface.id });
                onAction({ type: 'set-collapsed', collapsed: false });
              }}
            >
              <ToolDockIcon icon={surface.icon} size={18} />
              <ToolDockBadge value={badges[surface.id]} />
            </button>
          ))}
        </div>
        {renderOpener(true)}
      </aside>
    );
  }

  return (
    <aside
      aria-label={t('dock.aria')}
      data-tool-dock-version="t03"
      className="relative flex h-full shrink-0 flex-col border-l border-line-200 bg-surface"
      style={{ width: snapshot.width }}
    >
      <div
        role="separator"
        aria-label={t('dock.resize')}
        aria-orientation="vertical"
        aria-valuemin={TOOL_DOCK_MIN_WIDTH}
        aria-valuemax={maximumWidth}
        aria-valuenow={snapshot.width}
        tabIndex={0}
        className="absolute inset-y-0 left-0 z-20 w-2 -translate-x-1/2 cursor-col-resize outline-none focus-visible:bg-sky-300/70"
        onPointerDown={handleResizePointerDown}
        onKeyDown={handleResizeKeyDown}
        onDoubleClick={() => onAction({
          type: 'set-width',
          width: TOOL_DOCK_DEFAULT_WIDTH,
          maximumWidth,
        })}
      />

      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line-200 px-3">
        <button
          type="button"
          className="panel-toggle shrink-0"
          onClick={() => onAction({ type: 'set-collapsed', collapsed: true })}
          aria-label={t('dock.collapse')}
          title={t('dock.collapse')}
        >
          <PanelRightClose size={18} />
        </button>

        <div
          ref={tablistRef}
          className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto py-1"
          role="tablist"
          aria-label={t('dock.tabs')}
        >
          {openSurfaces.map((surface) => {
            const active = snapshot.activeSurfaceId === surface.id;
            return (
              <div
                key={surface.id}
                className={[
                  'flex h-7 shrink-0 items-center rounded-md border transition',
                  active ? 'border-line-300 bg-surface-raised text-blue-600 shadow-2xs font-semibold' : 'border-transparent bg-surface text-ink-muted-600 hover:bg-surface-base',
                  draggingSurfaceId === surface.id ? 'opacity-70' : '',
                ].join(' ')}
              >
                <button
                  ref={(node) => {
                    if (node) tabRefs.current.set(surface.id, node);
                    else tabRefs.current.delete(surface.id);
                  }}
                  type="button"
                  role="tab"
                  id={toolDockTabId(surface.id)}
                  aria-controls={toolDockPanelId(surface.id)}
                  aria-selected={active}
                  tabIndex={active ? 0 : -1}
                  className="flex h-full max-w-28 cursor-grab touch-none select-none items-center gap-1.5 px-2 text-[11px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-400 active:cursor-grabbing"
                  onPointerDown={(event) => handleTabPointerDown(event, surface.id)}
                  onPointerMove={handleTabPointerMove}
                  onPointerUp={handleTabPointerEnd}
                  onPointerCancel={handleTabPointerEnd}
                  onClick={() => handleTabClick(surface.id)}
                  onKeyDown={(event) => activateFromKeyboard(event, surface.id)}
                >
                  <ToolDockIcon icon={surface.icon} size={13} />
                  <span className="truncate">{surfaceLabel(surface, t, locale)}</span>
                  {badges[surface.id] !== undefined ? (
                    <span className="min-w-4 rounded-full bg-surface-block px-1 text-center text-[9px] text-ink-muted-600 font-mono">
                      {compactBadge(badges[surface.id])}
                    </span>
                  ) : null}
                </button>
                <button
                  type="button"
                  className="mr-0.5 flex h-5 w-4 items-center justify-center rounded text-ink-muted-400 hover:bg-surface-block-70 hover:text-ink-800"
                  aria-label={t('dock.closeTab', { label: surfaceLabel(surface, t, locale) })}
                  title={t('dock.closeTab', { label: surfaceLabel(surface, t, locale) })}
                  onClick={() => closeSurface(surface.id)}
                >
                  <X size={11} />
                </button>
              </div>
            );
          })}
        </div>
        {renderOpener(false)}
      </div>

      {activeSurface ? (
        <>
          {openSurfaces.map((surface) => {
            const active = surface.id === activeSurface.id;
            return (
              <section
                key={surface.id}
                role="tabpanel"
                id={toolDockPanelId(surface.id)}
                aria-labelledby={toolDockTabId(surface.id)}
                hidden={!active}
                className={active ? 'min-h-0 min-w-0 flex-1 overflow-hidden' : 'hidden'}
              >
                {active ? renderSurface(surface.id) : null}
              </section>
            );
          })}
        </>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <Wrench size={24} className="text-ink-faint" />
          <p className="text-[13px] font-medium text-ink-muted-600">{t('dock.empty')}</p>
          <button
            type="button"
            className="icon-button"
            aria-label={t('dock.openTab')}
            title={t('dock.openTab')}
            onClick={() => setOpenerVisible(true)}
          >
            <Plus size={18} />
          </button>
        </div>
      )}
    </aside>
  );
}

export function toolDockMaximumWidth(viewportWidth: number): number {
  if (!Number.isFinite(viewportWidth)) return TOOL_DOCK_MAX_WIDTH;
  return Math.max(
    TOOL_DOCK_MIN_WIDTH,
    Math.min(TOOL_DOCK_MAX_WIDTH, Math.floor(viewportWidth - TOOL_DOCK_SHELL_RESERVE)),
  );
}

function ToolDockIcon({ icon, size }: { icon: ToolDockSurfaceIconKey; size: number }) {
  switch (icon) {
    case 'pipelines':
      return <ListChecks size={size} />;
    case 'tools':
      return <Wrench size={size} />;
    case 'terminal':
      return <Terminal size={size} />;
    case 'jobs':
      return <ListTodo size={size} />;
    case 'tunnel':
      return <RadioTower size={size} />;
    default:
      return assertNever(icon);
  }
}

function ToolDockBadge({ value }: { value: number | undefined }) {
  if (value === undefined || value <= 0) return null;
  return (
    <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-emerald-500 px-1 text-[10px] font-semibold text-white">
      {compactBadge(value)}
    </span>
  );
}

function compactBadge(value: number | undefined): string {
  if (value === undefined) return '';
  return value > 9 ? '9+' : String(value);
}

function surfaceLabel(surface: ToolDockSurfaceDefinition, t: Translate, locale: Locale): string {
  if (locale === 'zh-CN') return surface.label;
  switch (surface.id) {
    case 'pipelines': return t('dock.surface.pipelines');
    case 'tools': return t('dock.surface.tools');
    case 'terminal': return t('dock.surface.terminal');
    case 'jobs': return t('dock.surface.jobs');
    case 'tunnel': return t('dock.surface.tunnel');
    default: return surface.label;
  }
}

function toolDockTabId(surfaceId: ToolDockSurfaceId): string {
  return `tool-dock-tab-${surfaceId}`;
}

function toolDockPanelId(surfaceId: ToolDockSurfaceId): string {
  return `tool-dock-panel-${surfaceId}`;
}

function currentViewportWidth(): number {
  return typeof window === 'undefined' ? 1440 : window.innerWidth;
}

function assertNever(value: never): never {
  throw new Error(`Unhandled Tool Dock icon: ${String(value)}`);
}
