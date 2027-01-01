import { describe, it, expect, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { installAppShellTestEnvironment, renderAppShellWithServices } from '../test/appShellTestHarness';

const appShellMermaidMocks = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn(),
}));

vi.mock('mermaid', () => ({
  default: appShellMermaidMocks,
}));

describe('AppShell · v4 Skills & ClawHub surface omission contract', () => {
  installAppShellTestEnvironment(appShellMermaidMocks);

  it('omits Skills and ClawHub from the v4 shell UI while retaining Memory and MCP without unsolicited skill loads', async () => {
    const { services } = renderAppShellWithServices();
    const loadSkills = vi.spyOn(services.skillLibrary, 'load');
    const loadClawHub = vi.spyOn(services.clawHub, 'browse');
    const mutateSkill = vi.spyOn(services.skillLibrary, 'setEnablement');
    const mutateClawHub = vi.spyOn(services.clawHub, 'mutate');

    expect(await screen.findByRole('region', { name: '对话记录' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Skills' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('skills-workspace')).not.toBeInTheDocument();

    // Command Palette should not expose retired Skills management actions.
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const palette = await screen.findByRole('dialog', { name: '全局命令面板' });
    expect(palette).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Skills/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '浏览项目记忆 Memory' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '管理 MCP 工具服务' })).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });

    // Settings Modal should expose CLI, General, and Project Memory — never Skills/ClawHub/MCP.
    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    expect(await screen.findByRole('dialog', { name: '系统设置弹窗' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /Skills|ClawHub|MCP/ })).not.toBeInTheDocument();

    expect(loadSkills).not.toHaveBeenCalled();
    expect(loadClawHub).not.toHaveBeenCalled();
    expect(mutateSkill).not.toHaveBeenCalled();
    expect(mutateClawHub).not.toHaveBeenCalled();
  });
});
