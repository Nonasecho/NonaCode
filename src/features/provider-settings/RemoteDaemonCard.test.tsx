import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  buildCliBaseUrl,
  extractCollabFromBaseUrl,
  extractCustomBinFromBaseUrl,
  extractRemoteConfigFromBaseUrl,
} from '../../domain/cliHarnessSettings';
import { ScenarioRuntime } from '../../mocks/scenarioRuntime';
import { MockProviderModelSettingsService } from '../../services/MockProviderModelSettingsService';
import { RemoteDaemonCard } from './RemoteDaemonCard';

describe('Stage 3 RemoteDaemonCard & remote CLI URL builders', () => {
  it('round-trips remote endpoint, remote workspace, bin, and collab flags in cli:// URLs', () => {
    const built = buildCliBaseUrl('cli://claude', '/opt/bin/claude', true, {
      endpointUrl: 'http://127.0.0.1:4190/',
      remoteWorkspace: '/home/dev/nonacode',
    });
    expect(extractCustomBinFromBaseUrl(built)).toBe('/opt/bin/claude');
    expect(extractCollabFromBaseUrl(built)).toBe(true);
    expect(extractRemoteConfigFromBaseUrl(built)).toEqual({
      endpointUrl: 'http://127.0.0.1:4190',
      remoteWorkspace: '/home/dev/nonacode',
    });

    const cleared = buildCliBaseUrl('cli://claude', '/opt/bin/claude', true, null);
    expect(extractRemoteConfigFromBaseUrl(cleared)).toBeNull();
    expect(extractCollabFromBaseUrl(cleared)).toBe(true);
  });

  it('probes remote daemon health, saves remote execution config with keystore token, and disconnects back to local', async () => {
    const runtime = new ScenarioRuntime({ delayMs: 0 });
    const service = new MockProviderModelSettingsService(runtime);
    let snapshot = await service.loadSettings();
    const onSettingsChanged = vi.fn(async () => {
      snapshot = await service.loadSettings();
      return true;
    });

    const { rerender } = render(
      <RemoteDaemonCard
        service={service}
        snapshot={snapshot}
        onSettingsChanged={onSettingsChanged}
      />,
    );

    // Expand remote daemon config card.
    fireEvent.click(screen.getByRole('button', { name: /远程主机守护进程/ }));

    const tokenInput = screen.getByPlaceholderText('留空则沿用已保存令牌');
    fireEvent.change(tokenInput, { target: { value: 'tok-live-secret' } });

    // Probe connection.
    fireEvent.click(screen.getByRole('button', { name: '测试连接' }));
    await waitFor(() => {
      expect(screen.getByText(/已连接 127\.0\.0\.1:4190 \(linux\/x86_64\)/)).toBeInTheDocument();
    });

    // Save remote execution config.
    fireEvent.click(screen.getByRole('button', { name: '启用远程执行' }));
    await waitFor(() => {
      expect(onSettingsChanged).toHaveBeenCalledTimes(1);
    });
    snapshot = await service.loadSettings();

    const claudeProvider = snapshot.providers.find((p) => p.id === 'claude-cli');
    expect(extractRemoteConfigFromBaseUrl(claudeProvider?.baseUrl)).toEqual({
      endpointUrl: 'http://127.0.0.1:4190',
      remoteWorkspace: '/home/dev/workspace',
    });
    expect(claudeProvider?.credential.status).toBe('configured');

    // Rerender with updated snapshot and switch back to local execution.
    rerender(
      <RemoteDaemonCard
        service={service}
        snapshot={snapshot}
        onSettingsChanged={onSettingsChanged}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '切回本地执行' }));
    await waitFor(() => {
      expect(onSettingsChanged).toHaveBeenCalledTimes(2);
    });
    snapshot = await service.loadSettings();

    const disconnectedClaude = snapshot.providers.find((p) => p.id === 'claude-cli');
    expect(extractRemoteConfigFromBaseUrl(disconnectedClaude?.baseUrl)).toBeNull();
  });
});
