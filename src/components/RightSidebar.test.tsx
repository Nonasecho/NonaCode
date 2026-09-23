import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  createEmptyToolDockSnapshot,
  createToolDockSnapshot,
} from '../domain/toolDock';
import { toolDockSurfaceCatalogFixture } from '../mocks/fixtures/capabilityFixtures';
import { RightSidebar } from './RightSidebar';
import type { RightSidebarState } from './rightSidebarState';
import type { TerminalJobsState } from '../shared/terminalJobsState';
import { createTerminalJobsFixture } from '../mocks/fixtures/terminalJobsFixtures';
import { backgroundJobCapabilities, terminalCapabilities } from '../domain/terminalJobs';
import { tunnelCapabilities } from '../domain/tunnel';
import { createTunnelFixture } from '../mocks/fixtures/tunnelFixtures';
import type { TunnelState } from '../features/tunnel/useTunnelState';

describe('RightSidebar Tool Dock adapter', () => {
  it('keeps the Pipeline surface visible while the async catalog is loading', () => {
    renderRightSidebar();

    const dock = screen.getByLabelText('工具 Dock');
    expect(dock).toHaveClass('w-[420px]');
    expect(within(dock).getByRole('heading', { name: '任务流水线' })).toBeInTheDocument();
    expect(within(dock).queryByRole('tablist')).not.toBeInTheDocument();
  });

  it('adapts Terminal and Background Jobs surfaces and projects the running badge', () => {
    const fixture = createTerminalJobsFixture('/mock/workspace');
    const terminalJobsState = terminalJobsStateFixture({
      terminalSnapshot: {
        workspacePath: '/mock/workspace',
        revision: fixture.terminal.revision,
        capabilities: { ...terminalCapabilities },
        sessions: fixture.terminal.sessions,
      },
      selectedTerminalSessionId: fixture.terminal.sessions[0].id,
      jobsSnapshot: {
        workspacePath: '/mock/workspace',
        revision: fixture.jobs.revision,
        capabilities: { ...backgroundJobCapabilities },
        jobs: fixture.jobs.jobs,
      },
      selectedBackgroundJobId: fixture.jobs.jobs[0].id,
      runningJobCount: 1,
    });
    const view = renderRightSidebar({
      dockCatalog: toolDockSurfaceCatalogFixture,
      dockSnapshot: {
        ...createToolDockSnapshot(toolDockSurfaceCatalogFixture),
        openSurfaceIds: ['terminal', 'jobs'],
        activeSurfaceId: 'terminal',
      },
      terminalJobsState,
    });
    expect(screen.getByRole('heading', { name: 'Terminal' })).toBeInTheDocument();
    view.unmount();
    const jobsView = renderRightSidebar({
      dockCatalog: toolDockSurfaceCatalogFixture,
      dockSnapshot: {
        ...createToolDockSnapshot(toolDockSurfaceCatalogFixture),
        openSurfaceIds: ['terminal', 'jobs'],
        activeSurfaceId: 'jobs',
      },
      terminalJobsState,
    });
    expect(screen.getByRole('heading', { name: 'Background Jobs' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /后台任务/ })).toHaveTextContent('1');
    expect(jobsView.container).not.toHaveTextContent(/Tunnel|SSH|Gateway|Remote WebUI/i);
  });

  it('adapts the Local Tunnel surface and projects an active-only badge', () => {
    const fixture = createTunnelFixture('/mock/workspace');
    const tunnelState = tunnelStateFixture({
      snapshot: {
        workspacePath: '/mock/workspace',
        revision: fixture.revision,
        capabilities: { ...tunnelCapabilities },
        tunnel: fixture.tunnel,
      },
      activeCount: 1,
    });
    const view = renderRightSidebar({
      dockCatalog: toolDockSurfaceCatalogFixture,
      dockSnapshot: {
        ...createToolDockSnapshot(toolDockSurfaceCatalogFixture),
        openSurfaceIds: ['tunnel'],
        activeSurfaceId: 'tunnel',
      },
      tunnelState,
    });

    expect(screen.getByRole('heading', { name: 'Local Tunnel' })).toBeInTheDocument();
    expect(screen.getByText('https://local-tunnel.preview.invalid/tunnel-fixture-active')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Local Tunnel/ })).toHaveTextContent('1');
    expect(screen.getByRole('button', { name: '停止 Local Tunnel' })).toBeEnabled();

    view.unmount();
    renderRightSidebar({
      dockCatalog: toolDockSurfaceCatalogFixture,
      dockSnapshot: {
        ...createToolDockSnapshot(toolDockSurfaceCatalogFixture),
        openSurfaceIds: ['tunnel'],
        activeSurfaceId: 'tunnel',
      },
      tunnelState: tunnelStateFixture({
        snapshot: {
          workspacePath: '/mock/workspace',
          revision: 2,
          capabilities: { ...tunnelCapabilities },
          tunnel: {
            ...fixture.tunnel!,
            status: 'stopped',
            updatedAt: '2026-07-18T00:01:00.000Z',
            stoppedAt: '2026-07-18T00:01:00.000Z',
          },
        },
        activeCount: 0,
      }),
    });
    expect(screen.getByRole('tab', { name: 'Local Tunnel' }).textContent).toBe('Local Tunnel');
    expect(screen.queryByRole('button', { name: '停止 Local Tunnel' })).not.toBeInTheDocument();
  });
});

/**
 * The flat prop names the assertions below are written against. It is derived from the nested
 * `RightSidebarState` on purpose: if the state shape moves, this mirror and the converter stop
 * compiling instead of silently drifting.
 */
type RightSidebarFlatState = {
  dockCatalog: RightSidebarState['dock']['catalog'];
  dockSnapshot: RightSidebarState['dock']['snapshot'];
  onDockAction: RightSidebarState['dock']['onAction'];
  pipelines: RightSidebarState['pipeline']['pipelines'];
  capabilities: RightSidebarState['pipeline']['capabilities'];
  loading: RightSidebarState['pipeline']['loading']['list'];
  error: RightSidebarState['pipeline']['errors']['list'];
  selectedPipelineId: RightSidebarState['pipeline']['selectedPipelineId'];
  detailOpen: RightSidebarState['pipeline']['detailOpen'];
  pipelineDetail: RightSidebarState['pipeline']['detail'];
  detailLoading: RightSidebarState['pipeline']['loading']['detail'];
  detailError: RightSidebarState['pipeline']['errors']['detail'];
  pipelineLifecycle: RightSidebarState['pipeline']['lifecycle'];
  lifecycleLoading: RightSidebarState['pipeline']['loading']['lifecycle'];
  lifecycleError: RightSidebarState['pipeline']['errors']['lifecycle'];
  lifecycleMutationPending: RightSidebarState['pipeline']['loading']['lifecycleMutation'];
  lifecycleMutationError: RightSidebarState['pipeline']['errors']['lifecycleMutation'];
  creatingPipeline: RightSidebarState['pipeline']['creating'];
  creationDisabled: RightSidebarState['pipeline']['creationDisabled'];
  activeWorkspace: RightSidebarState['activeWorkspace'];
  terminalJobsState: RightSidebarState['terminalJobsState'];
  tunnelState: RightSidebarState['tunnelState'];
} & RightSidebarState['pipeline']['actions'];

/** The only place that knows how the flat fixture maps onto the nested state. */
function toRightSidebarState(flat: RightSidebarFlatState): RightSidebarState {
  return {
    dock: { catalog: flat.dockCatalog, snapshot: flat.dockSnapshot, onAction: flat.onDockAction },
    pipeline: {
      pipelines: flat.pipelines,
      capabilities: flat.capabilities,
      selectedPipelineId: flat.selectedPipelineId,
      detailOpen: flat.detailOpen,
      detail: flat.pipelineDetail,
      lifecycle: flat.pipelineLifecycle,
      creating: flat.creatingPipeline,
      creationDisabled: flat.creationDisabled,
      loading: {
        list: flat.loading,
        detail: flat.detailLoading,
        lifecycle: flat.lifecycleLoading,
        lifecycleMutation: flat.lifecycleMutationPending,
      },
      errors: {
        list: flat.error,
        detail: flat.detailError,
        lifecycle: flat.lifecycleError,
        lifecycleMutation: flat.lifecycleMutationError,
      },
      actions: {
        onRefresh: flat.onRefresh,
        onCreatePipeline: flat.onCreatePipeline,
        onSelectPipeline: flat.onSelectPipeline,
        onCloseDetail: flat.onCloseDetail,
        onRetryDetail: flat.onRetryDetail,
        onRetryLifecycle: flat.onRetryLifecycle,
        onLifecycleAction: flat.onLifecycleAction,
        onRetryLifecycleMutation: flat.onRetryLifecycleMutation,
      },
    },
    activeWorkspace: flat.activeWorkspace,
    terminalJobsState: flat.terminalJobsState,
    tunnelState: flat.tunnelState,
  };
}

function renderRightSidebar(
  overrides: Partial<RightSidebarFlatState> = {},
) {
  const props: RightSidebarFlatState = {
    dockCatalog: null,
    dockSnapshot: createEmptyToolDockSnapshot(),
    onDockAction: vi.fn(),
    pipelines: [],
    capabilities: {
      source: 'mock-scenario',
      execution: 'simulated',
      detail: 'full',
      lifecycleMutations: 'simulated',
    },
    loading: false,
    error: null,
    selectedPipelineId: null,
    detailOpen: false,
    pipelineDetail: null,
    detailLoading: false,
    detailError: null,
    pipelineLifecycle: null,
    lifecycleLoading: false,
    lifecycleError: null,
    lifecycleMutationPending: null,
    lifecycleMutationError: null,
    creatingPipeline: false,
    creationDisabled: false,
    activeWorkspace: {
      id: 'workspace-default',
      name: 'Mock Project',
      path: '/mock/workspace',
      kind: 'default',
      status: 'available',
      lastOpenedAt: null,
    },
    terminalJobsState: terminalJobsStateFixture(),
    tunnelState: tunnelStateFixture(),
    onRefresh: vi.fn(),
    onCreatePipeline: vi.fn(),
    onSelectPipeline: vi.fn(),
    onCloseDetail: vi.fn(),
    onRetryDetail: vi.fn(),
    onRetryLifecycle: vi.fn(),
    onLifecycleAction: vi.fn(),
    onRetryLifecycleMutation: vi.fn(),
    ...overrides,
  };
  return render(<RightSidebar state={toRightSidebarState(props)} />);
}

function tunnelStateFixture(overrides: Partial<TunnelState> = {}): TunnelState {
  return {
    workspacePath: '/mock/workspace',
    snapshot: null,
    loading: false,
    error: null,
    mutationPending: null,
    mutationError: null,
    activeCount: 0,
    refresh: vi.fn().mockResolvedValue(false),
    createTunnel: vi.fn().mockResolvedValue(false),
    stopTunnel: vi.fn().mockResolvedValue(false),
    ...overrides,
  };
}

function terminalJobsStateFixture(overrides: Partial<TerminalJobsState> = {}): TerminalJobsState {
  return {
    workspacePath: '/mock/workspace',
    terminalSnapshot: null,
    terminalLoading: false,
    terminalError: null,
    terminalMutationPending: null,
    terminalMutationError: null,
    selectedTerminalSessionId: null,
    jobsSnapshot: null,
    jobsLoading: false,
    jobsError: null,
    jobsMutationPending: null,
    jobsMutationError: null,
    selectedBackgroundJobId: null,
    runningJobCount: 0,
    selectTerminalSession: vi.fn(),
    selectBackgroundJob: vi.fn(),
    refreshTerminal: vi.fn().mockResolvedValue(false),
    createTerminalSession: vi.fn().mockResolvedValue(false),
    submitTerminalInput: vi.fn().mockResolvedValue(false),
    resizeTerminalSession: vi.fn().mockResolvedValue(false),
    stopTerminalSession: vi.fn().mockResolvedValue(false),
    closeTerminalSession: vi.fn().mockResolvedValue(false),
    refreshJobs: vi.fn().mockResolvedValue(false),
    startBackgroundJob: vi.fn().mockResolvedValue(false),
    stopBackgroundJob: vi.fn().mockResolvedValue(false),
    ...overrides,
  };
}
