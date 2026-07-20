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
