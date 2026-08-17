import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Workspace } from '../../domain/workspace';
import { tunnelCapabilities, type TunnelWorkspaceSnapshot } from '../../domain/tunnel';
import { formatI18nDateTime } from '../../i18n';
import { TunnelDockSurface } from './TunnelDockSurface';
import type { TunnelState } from './useTunnelState';

const workspace: Workspace = {
  id: 'workspace-1',
  name: 'Workspace',
  path: '/workspace',
  kind: 'managed',
  status: 'available',
  lastOpenedAt: null,
};

const activeSnapshot: TunnelWorkspaceSnapshot = {
  workspacePath: '/workspace',
  revision: 2,
  capabilities: { ...tunnelCapabilities },
  tunnel: {
    id: 'local-tunnel-very-long-identifier',
    localPort: 8_080,
    publicUrl: 'https://local-tunnel.preview.invalid/local-tunnel-very-long-identifier',
    status: 'active',
    createdAt: '2026-07-18T00:00:00.000Z',
    updatedAt: '2026-07-18T00:00:00.000Z',
    stoppedAt: null,
    failureMessage: null,
  },
};

function createState(overrides: Partial<TunnelState> = {}): TunnelState {
  return {
    workspacePath: '/workspace',
    snapshot: { ...activeSnapshot, tunnel: null },
    loading: false,
    error: null,
    mutationPending: null,
    mutationError: null,
    activeCount: 0,
    refresh: vi.fn().mockResolvedValue(true),
    createTunnel: vi.fn().mockResolvedValue(true),
    stopTunnel: vi.fn().mockResolvedValue(true),
    ...overrides,
  };
}

describe('TunnelDockSurface', () => {
  it('renders unavailable, loading, and focused read retry states', () => {
    const refresh = vi.fn().mockResolvedValue(true);
    const view = render(<TunnelDockSurface workspace={{ ...workspace, status: 'missing' }} state={createState({ workspacePath: null, snapshot: null, refresh })} />);
    expect(screen.getByText(/不会连接主机或暴露网络端口/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '刷新 Local Tunnel' })).toBeDisabled();

    view.rerender(<TunnelDockSurface workspace={workspace} state={createState({ snapshot: null, loading: true, refresh })} />);
    expect(screen.getByText('正在加载 Local Tunnel…')).toBeInTheDocument();
    view.rerender(<TunnelDockSurface workspace={workspace} state={createState({ snapshot: null, error: 'Tunnel load failed', refresh })} />);
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(refresh).toHaveBeenCalled();
  });

  it('validates the port and clears authored text only after accepted creation', async () => {
    const createTunnel = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const view = render(<TunnelDockSurface workspace={workspace} state={createState({ createTunnel })} />);
    const input = screen.getByLabelText('本地端口');
    expect(input).toHaveAttribute('min', '1');
    expect(input).toHaveAttribute('max', '65535');
    expect(input).toHaveAttribute('placeholder', '1-65535');
    fireEvent.change(input, { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: '创建 Local Tunnel' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('1 到 65535 之间的整数');
    expect(createTunnel).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: '8080' } });
    fireEvent.click(screen.getByRole('button', { name: '创建 Local Tunnel' }));
    await waitFor(() => expect(createTunnel).toHaveBeenCalledWith(8_080));
    expect(input).toHaveValue(8080);
    view.rerender(<TunnelDockSurface workspace={workspace} state={createState({ createTunnel, mutationError: 'Create failed' })} />);
    fireEvent.click(screen.getByRole('button', { name: '重新创建' }));
    await waitFor(() => expect(createTunnel).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(input).toHaveValue(null));
  });

  it('shows active status, public URL, active badge semantics, and stop action', () => {
    const stopTunnel = vi.fn().mockResolvedValue(true);
    render(<TunnelDockSurface workspace={workspace} state={createState({ snapshot: activeSnapshot, activeCount: 1, stopTunnel })} />);
    expect(screen.getAllByText('运行中')).toHaveLength(2);
    expect(screen.getByLabelText('Local Tunnel 公开 URL')).toHaveTextContent(activeSnapshot.tunnel!.publicUrl!);
    expect(screen.getByText(/不代表可访问的网络地址/)).toBeInTheDocument();
    expect(screen.queryByLabelText('本地端口')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '停止 Local Tunnel' }));
    expect(stopTunnel).toHaveBeenCalledWith(activeSnapshot.tunnel!.id);
  });

  it('renders stopped and failed status while allowing replacement creation', () => {
    const stopped: TunnelWorkspaceSnapshot = {
      ...activeSnapshot,
      revision: 3,
      tunnel: {
        ...activeSnapshot.tunnel!,
        status: 'stopped',
        updatedAt: '2026-07-18T00:01:00.000Z',
        stoppedAt: '2026-07-18T00:01:00.000Z',
      },
    };
    const view = render(<TunnelDockSurface workspace={workspace} state={createState({ snapshot: stopped })} />);
    expect(screen.getAllByText('已停止')).toHaveLength(2);
    expect(screen.getAllByText(formatI18nDateTime('2026-07-18T00:01:00.000Z', 'zh-CN'))).toHaveLength(2);
    expect(screen.getByLabelText('本地端口')).toBeEnabled();
    expect(screen.queryByRole('button', { name: '停止 Local Tunnel' })).not.toBeInTheDocument();

    view.rerender(<TunnelDockSurface workspace={workspace} state={createState({
      snapshot: {
        ...activeSnapshot,
        tunnel: {
          ...activeSnapshot.tunnel!,
          status: 'failed',
          publicUrl: null,
          failureMessage: 'Deterministic fixture failure with a long diagnostic that remains locally wrapped.',
        },
      },
    })} />);
    expect(screen.getAllByText('失败')).toHaveLength(2);
    expect(screen.getByText(/Deterministic fixture failure/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Local Tunnel 公开 URL')).not.toBeInTheDocument();
  });

  it('locks same-domain controls during a mutation and exposes stop retry', () => {
    const stopTunnel = vi.fn().mockResolvedValue(true);
    render(<TunnelDockSurface workspace={workspace} state={createState({
      snapshot: activeSnapshot,
      activeCount: 1,
      mutationPending: 'stop',
      mutationError: 'Stop failed',
      stopTunnel,
    })} />);
    expect(screen.getByRole('button', { name: '刷新 Local Tunnel' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '停止 Local Tunnel' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '重试停止' })).toBeDisabled();
    expect(screen.getByTestId('tunnel-mutation-pending')).toHaveTextContent('正在停止模拟 Local Tunnel');
    expect(screen.getByTestId('tunnel-mutation-pending').closest('[data-tunnel-surface-version="t03"]'))
      .toHaveAttribute('aria-busy', 'true');
    expect(stopTunnel).not.toHaveBeenCalled();
  });
});
