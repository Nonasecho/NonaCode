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

describe('AppShell · v4 MCP surface omission contract', () => {
  installAppShellTestEnvironment(appShellMermaidMocks);

  it('omits MCP management from Sidebar, Command Palette, and Settings Modal without unsolicited MCP calls', async () => {
    const { services } = renderAppShellWithServices();
    const browseHub = vi.spyOn(services.mcpHub, 'browse');
    const installHub = vi.spyOn(services.mcpHub, 'install');
    const listServers = vi.spyOn(services.mcpServer, 'load');
    const createServer = vi.spyOn(services.mcpServer, 'create');

    expect(await screen.findByRole('region', { name: '对话记录' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'MCP' })).not.toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const palette = await screen.findByRole('dialog', { name: '全局命令面板' });
    expect(palette).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /MCP/ })).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    expect(await screen.findByRole('dialog', { name: '系统设置弹窗' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /MCP/ })).not.toBeInTheDocument();

    expect(browseHub).not.toHaveBeenCalled();
    expect(installHub).not.toHaveBeenCalled();
    expect(listServers).not.toHaveBeenCalled();
    expect(createServer).not.toHaveBeenCalled();
  });
});
