import type {
  PipelineCapabilities,
  PipelineDetail,
  PipelineLifecycleAction,
  PipelineLifecycleSnapshot,
  PipelineSummary,
} from '../domain/pipeline';
import type { ToolDockAction, ToolDockSnapshot, ToolDockSurfaceCatalog } from '../domain/toolDock';
import type { Workspace } from '../domain/workspace';
import type { TerminalJobsState } from '../shared/terminalJobsState';
import type { TunnelState } from '../features/tunnel/useTunnelState';

/**
 * The pipeline half of the shared `RightSidebar`, in the same four-part shape the feature views
 * use: data fields at the top level, then `loading`, `errors` and `actions`.
 *
 * `creationDisabled` and `onCreatePipeline` are deliberately part of the contract but not owned
 * by `usePipelineState`: creation is the shell's flow (it refreshes the workspace catalog on
 * failure and opens the tool dock on success), so the hook returns
 * `Omit<PipelineSidebarState, 'creationDisabled' | 'onCreatePipeline'>` and the shell fills the
 * two in while composing the sidebar state.
 */
export interface PipelineSidebarState {
  pipelines: PipelineSummary[];
  capabilities: PipelineCapabilities;
  selectedPipelineId: string | null;
  detailOpen: boolean;
  detail: PipelineDetail | null;
  lifecycle: PipelineLifecycleSnapshot | null;
  creating: boolean;
  creationDisabled: boolean;
  loading: {
    list: boolean;
    detail: boolean;
    lifecycle: boolean;
    lifecycleMutation: PipelineLifecycleAction | null;
  };
  errors: {
    list: string | null;
    detail: string | null;
    lifecycle: string | null;
    lifecycleMutation: string | null;
  };
  actions: {
    onRefresh: () => void;
    onCreatePipeline: () => void;
    onSelectPipeline: (pipelineId: string) => void;
    onCloseDetail: () => void;
    onRetryDetail: () => void;
    onRetryLifecycle: () => void;
    onLifecycleAction: (action: PipelineLifecycleAction, rejectionReason?: string | null) => void;
    onRetryLifecycleMutation: () => void;
  };
}

/** The tool-dock half: the surface catalog, the snapshot the badges derive from, the dispatcher. */
export interface DockSidebarState {
  catalog: ToolDockSurfaceCatalog | null;
  snapshot: ToolDockSnapshot;
  onAction: (action: ToolDockAction) => void;
}

/**
 * Everything the shared `RightSidebar` renders from - the single prop it takes, aggregating the
 * three domains it hosts: the tool dock plus pipelines, terminal sessions plus background jobs,
 * and tunnels.
 */
export interface RightSidebarState {
  dock: DockSidebarState;
  pipeline: PipelineSidebarState;
  activeWorkspace: Workspace | null;
  terminalJobsState: TerminalJobsState;
  tunnelState: TunnelState;
}
