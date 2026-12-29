import { describe, it, expect, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { installAppShellTestEnvironment, renderAppShellWithServices } from '../test/appShellTestHarness';

const appShellMermaidMocks = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn(),
}));

vi.mock('mermaid', () => ({
  default: appShellMermaidMocks,
}));

describe('AppShell · v4 Pipeline clutter omission and workspace isolation', () => {
  installAppShellTestEnvironment(appShellMermaidMocks);

  it('replaces the legacy Pipeline sidebar with the Diff / Files / Terminal Right Inspector and never mutates pipelines', async () => {
    const { services } = renderAppShellWithServices({ rightDrawerOpen: true });
    const createPipeline = vi.spyOn(services.pipeline, 'create');
    const mutateLifecycle = vi.spyOn(services.pipeline, 'mutateLifecycle');

    expect(await screen.findByRole('region', { name: '对话记录' })).toBeInTheDocument();
    expect(await screen.findByRole('complementary', { name: '代码检视与终端面板' })).toBeInTheDocument();
    expect(screen.queryByText('任务流水线')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '创建任务流水线' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', {
      name: 'posix-project：/home/user/projects/posix-project',
    }));
    await waitFor(() => {
      expect(screen.getByRole('button', {
        name: 'posix-project：/home/user/projects/posix-project',
      })).toHaveAttribute('aria-pressed', 'true');
    });

    expect(createPipeline).not.toHaveBeenCalled();
    expect(mutateLifecycle).not.toHaveBeenCalled();
  });
});
