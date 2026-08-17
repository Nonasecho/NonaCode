import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { TunnelService } from '../../contracts/TunnelService';
import type { TunnelWorkspaceState } from '../../domain/tunnel';
import { MockTunnelStore } from '../../mocks/MockTunnelStore';
import { ScenarioRuntime, type ScenarioRuntimeLike } from '../../mocks/scenarioRuntime';
import { MockTunnelService } from '../../services/MockTunnelService';
import { useTunnelState } from './useTunnelState';

describe('useTunnelState', () => {
  it('clears replaced scope and restores each workspace session state', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const service = new MockTunnelService(runtime, new MockTunnelStore(() => ({ revision: 1, tunnel: null })));
    const view = render(<Harness service={service} workspacePath="/one" />);
    await screen.findByTestId('tunnel-empty');
    fireEvent.click(screen.getByTestId('create-tunnel'));
    expect(await screen.findByTestId('tunnel-active-8080')).toBeInTheDocument();

    view.rerender(<Harness service={service} workspacePath="/two" />);
    expect(await screen.findByTestId('tunnel-empty')).toBeInTheDocument();
    view.rerender(<Harness service={service} workspacePath="/one" />);
    expect(await screen.findByTestId('tunnel-active-8080')).toBeInTheDocument();
  });

  it('drops old service results after service and workspace replacement', async () => {
    const oldRuntime = new DeferredRuntime();
    const oldService = new MockTunnelService(oldRuntime, new MockTunnelStore());
    const newRuntime = new ScenarioRuntime();
    vi.spyOn(newRuntime, 'delay').mockResolvedValue();
    const newService = new MockTunnelService(newRuntime, new MockTunnelStore());
    const view = render(<Harness service={oldService} workspacePath="/workspace/empty" />);
    view.rerender(<Harness service={newService} workspacePath="/mock/workspace" />);
    expect(await screen.findByTestId('tunnel-active-4173')).toBeInTheDocument();
    oldRuntime.resolveAll();
    await waitFor(() => expect(screen.getByTestId('tunnel-active-4173')).toBeInTheDocument());
  });

  it('clears a pending old-service mutation and ignores its late success', async () => {
    const oldRuntime = new DeferredRuntime();
    const oldService = new MockTunnelService(
      oldRuntime,
      new MockTunnelStore(() => ({ revision: 1, tunnel: null })),
    );
    const view = render(<Harness service={oldService} workspacePath="/one" />);
    await waitFor(() => expect(oldRuntime.pendingCount()).toBe(1));
    oldRuntime.resolveAll();
    expect(await screen.findByTestId('tunnel-empty')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('create-tunnel'));
    expect(await screen.findByTestId('tunnel-pending')).toHaveTextContent('create');
    await waitFor(() => expect(oldRuntime.pendingCount()).toBe(1));

    const newRuntime = new ScenarioRuntime();
    vi.spyOn(newRuntime, 'delay').mockResolvedValue();
    const newService = new MockTunnelService(
      newRuntime,
      new MockTunnelStore(() => activeFixture(4_174, 'replacement-tunnel')),
    );
    view.rerender(<Harness service={newService} workspacePath="/one" />);
    expect(await screen.findByTestId('tunnel-active-4174')).toBeInTheDocument();
    expect(screen.queryByTestId('tunnel-pending')).not.toBeInTheDocument();

    oldRuntime.resolveAll();
    await waitFor(() => expect(screen.getByTestId('tunnel-active-4174')).toBeInTheDocument());
    expect(screen.queryByTestId('tunnel-active-8080')).not.toBeInTheDocument();
    expect(screen.queryByTestId('tunnel-mutation-error')).not.toBeInTheDocument();
  });

  it('keeps focused load and mutation failures recoverable', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    runtime.injectError('tunnel.load', new Error('load failed'));
    const service = new MockTunnelService(runtime, new MockTunnelStore(() => ({ revision: 1, tunnel: null })));
    render(<Harness service={service} workspacePath="/one" />);
    expect(await screen.findByTestId('tunnel-error')).toHaveTextContent('无法读取 Local Tunnel 状态');
    runtime.clearError('tunnel.load');
    fireEvent.click(screen.getByTestId('refresh-tunnel'));
    expect(await screen.findByTestId('tunnel-empty')).toBeInTheDocument();

    runtime.injectError('tunnel.create', new Error('create failed'));
    fireEvent.click(screen.getByTestId('create-tunnel'));
    expect(await screen.findByTestId('tunnel-mutation-error')).toHaveTextContent('无法更新 Local Tunnel');
    runtime.clearError('tunnel.create');
    fireEvent.click(screen.getByTestId('create-tunnel'));
    expect(await screen.findByTestId('tunnel-active-8080')).toBeInTheDocument();
  });

  it('retries stop with the latest complete snapshot revision', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const service = new MockTunnelService(runtime, new MockTunnelStore());
    const stop = vi.spyOn(service, 'stop');
    render(<Harness service={service} workspacePath="/mock/workspace" />);
    expect(await screen.findByTestId('tunnel-active-4173')).toBeInTheDocument();

    runtime.injectError('tunnel.stop', new Error('stop failed'));
    fireEvent.click(screen.getByTestId('stop-tunnel'));
    expect(await screen.findByTestId('tunnel-mutation-error')).toHaveTextContent('无法更新 Local Tunnel');
    runtime.clearError('tunnel.stop');
    fireEvent.click(screen.getByTestId('stop-tunnel'));
    expect(await screen.findByTestId('tunnel-stopped-4173')).toBeInTheDocument();

    expect(stop).toHaveBeenCalledTimes(2);
    expect(stop.mock.calls.map(([input]) => input.expectedRevision)).toEqual([1, 1]);
  });
});

function Harness({ service, workspacePath }: { service: TunnelService; workspacePath: string }) {
  const state = useTunnelState(service, workspacePath);
  return (
    <div>
      {state.error ? <span data-testid="tunnel-error">{state.error}</span> : null}
      {state.mutationError ? <span data-testid="tunnel-mutation-error">{state.mutationError}</span> : null}
      {state.mutationPending ? <span data-testid="tunnel-pending">{state.mutationPending}</span> : null}
      {state.snapshot?.tunnel
        ? <span data-testid={`tunnel-${state.snapshot.tunnel.status}-${state.snapshot.tunnel.localPort}`} />
        : state.snapshot ? <span data-testid="tunnel-empty" /> : null}
      <button type="button" data-testid="refresh-tunnel" onClick={() => void state.refresh()} />
      <button type="button" data-testid="create-tunnel" onClick={() => void state.createTunnel(8_080)} />
      {state.snapshot?.tunnel ? (
        <button
          type="button"
          data-testid="stop-tunnel"
          onClick={() => void state.stopTunnel(state.snapshot!.tunnel!.id)}
        />
      ) : null}
    </div>
  );
}

function activeFixture(localPort: number, id: string): TunnelWorkspaceState {
  return {
    revision: 1,
    tunnel: {
      id,
      localPort,
      publicUrl: `https://local-tunnel.preview.invalid/${id}`,
      status: 'active',
      createdAt: '2026-07-18T00:00:00.000Z',
      updatedAt: '2026-07-18T00:00:00.000Z',
      stoppedAt: null,
      failureMessage: null,
    },
  };
}

class DeferredRuntime implements ScenarioRuntimeLike {
  private readonly resolvers: Array<() => void> = [];
  private id = 0;
  now(): number { return new Date('2026-07-18T00:00:00.000Z').getTime(); }
  isoNow(): string { return '2026-07-18T00:00:00.000Z'; }
  nextId(prefix: string): string { this.id += 1; return `${prefix}-${this.id}`; }
  delay(): Promise<void> { return new Promise((resolve) => this.resolvers.push(resolve)); }
  reset(): void {}
  step(): void {}
  injectError(): void {}
  clearError(): void {}
  maybeThrow(): void {}
  logEvent(): void {}
  getEvents(): readonly string[] { return []; }
  pendingCount(): number { return this.resolvers.length; }
  resolveAll(): void { this.resolvers.splice(0).forEach((resolve) => resolve()); }
}
