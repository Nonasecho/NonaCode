import type { ComponentProps } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  createEmptyToolDockSnapshot,
  createToolDockSnapshot,
} from '../domain/toolDock';
import {
  toolActionFixture,
  toolDockSurfaceCatalogFixture,
} from '../mocks/fixtures/capabilityFixtures';
import { RightSidebar } from './RightSidebar';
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

  it('adapts the approved Tools launchers to AppShell navigation callbacks', () => {
    const onNavigateToFiles = vi.fn();
    const onNavigateToGit = vi.fn();
    renderRightSidebar({
      dockCatalog: toolDockSurfaceCatalogFixture,
      dockSnapshot: {
        ...createToolDockSnapshot(toolDockSurfaceCatalogFixture),
        activeSurfaceId: 'tools',
      },
      onNavigateToFiles,
      onNavigateToGit,
    });

    expect(screen.getByRole('tab', { name: /工具/ })).toHaveAttribute('aria-selected', 'true');
    const panel = screen.getByRole('tabpanel');
    const launchers = within(panel).getAllByRole('button');
    expect(launchers).toHaveLength(2);
    fireEvent.click(within(panel).getByRole('button', { name: /打开文件/ }));
    fireEvent.click(within(panel).getByRole('button', { name: /打开 Git 审查/ }));

    expect(onNavigateToFiles).toHaveBeenCalledOnce();
    expect(onNavigateToGit).toHaveBeenCalledOnce();
    expect(panel).not.toHaveTextContent(/Terminal|Tunnel|SSH|Gateway|Remote|Background/i);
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

function renderRightSidebar(
  overrides: Partial<ComponentProps<typeof RightSidebar>> = {},
) {
  const props: ComponentProps<typeof RightSidebar> = {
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
    toolActions: toolActionFixture,
    onRefresh: vi.fn(),
    onCreatePipeline: vi.fn(),
    onSelectPipeline: vi.fn(),
    onCloseDetail: vi.fn(),
    onRetryDetail: vi.fn(),
    onRetryLifecycle: vi.fn(),
    onLifecycleAction: vi.fn(),
    onRetryLifecycleMutation: vi.fn(),
    onNavigateToFiles: vi.fn(),
    onNavigateToGit: vi.fn(),
    ...overrides,
  };
  return render(<RightSidebar {...props} />);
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
