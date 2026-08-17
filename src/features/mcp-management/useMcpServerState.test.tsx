import { act, render, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ConfirmPort } from '../../contracts/PlatformPort';
import type { McpServerService } from '../../contracts/McpServerService';
import type { McpServerDraft } from '../../domain/mcpServer';
import { createEmptyMcpServerFixture } from '../../mocks/fixtures/mcpServerFixtures';
import { MockMcpServerStore } from '../../mocks/MockMcpServerStore';
import { ScenarioRuntime, type ScenarioRuntimeLike } from '../../mocks/scenarioRuntime';
import { MockMcpServerService } from '../../services/MockMcpServerService';
import { useMcpServerState, type McpServerState } from './useMcpServerState';

describe('useMcpServerState', () => {
  it('loads only while active and retains the last snapshot on a current load error', async () => {
    const runtime = immediateRuntime();
    const service = new MockMcpServerService(runtime);
    const box = stateBox();
    const view = render(<Harness service={service} confirmPort={confirmPort()} active={false} box={box} />);
    expect(box.current?.snapshot).toBeNull();

    view.rerender(<Harness service={service} confirmPort={confirmPort()} active box={box} />);
    await waitFor(() => expect(box.current?.snapshot?.servers).toHaveLength(3));
    expect(box.current?.selectedServerId).toBe('local-fixture');

    runtime.injectError('mcpServer.load', new Error('server refresh failed'));
    await act(async () => {
      expect(await box.current?.refresh()).toBe(false);
    });
    expect(box.current?.loadError).toContain('MCP Server 列表暂时无法读取，请重试。');
    expect(box.current?.showingRetainedData).toBe(true);
    expect(box.current?.snapshot?.servers).toHaveLength(3);
  });

  it('recovers from an initial no-data load error through explicit refresh', async () => {
    const runtime = immediateRuntime();
    runtime.injectError('mcpServer.load', new Error('initial server load failed'));
    const box = stateBox();
    render(<Harness
      service={new MockMcpServerService(runtime)}
      confirmPort={confirmPort()}
      active
      box={box}
    />);
    await waitFor(() => expect(box.current?.loadError).toContain('MCP Server 列表暂时无法读取，请重试。'));
    expect(box.current?.snapshot).toBeNull();
    expect(box.current?.showingRetainedData).toBe(false);

    runtime.clearError('mcpServer.load');
    await act(async () => {
      expect(await box.current?.refresh()).toBe(true);
    });
    expect(box.current?.snapshot?.servers).toHaveLength(3);
    expect(box.current?.loadError).toBeNull();
  });

  it('runs different Server operations concurrently while keeping their pending state independent', async () => {
    const runtime = new DeferredRuntime();
    const box = stateBox();
    render(<Harness
      service={new MockMcpServerService(runtime)}
      confirmPort={confirmPort()}
      active
      box={box}
    />);
    await resolveNext(runtime);
    await waitFor(() => expect(box.current?.snapshot?.servers).toHaveLength(3));

    let testPromise!: Promise<boolean>;
    let diagnosePromise!: Promise<boolean>;
    act(() => {
      testPromise = box.current!.testConnection('local-fixture');
      diagnosePromise = box.current!.runDiagnostics('legacy-events');
    });
    await waitFor(() => expect(runtime.pendingCount()).toBe(2));
    expect(box.current?.targetOperations['local-fixture']?.pendingAction).toBe('test-connection');
    expect(box.current?.targetOperations['legacy-events']?.pendingAction).toBe('run-diagnostics');

    await act(async () => {
      runtime.resolveNext();
      expect(await testPromise).toBe(true);
    });
    expect(box.current?.targetOperations['local-fixture']).toBeUndefined();
    expect(box.current?.targetOperations['legacy-events']?.pendingAction).toBe('run-diagnostics');

    await act(async () => {
      runtime.resolveNext();
      expect(await diagnosePromise).toBe(true);
    });
    expect(box.current?.snapshot?.servers.find((server) => server.id === 'local-fixture')?.revision).toBe(2);
    expect(box.current?.snapshot?.servers.find((server) => server.id === 'legacy-events')?.revision).toBe(3);
  });

  it('accepts a same-revision transient lifecycle refresh before the operation completes once', async () => {
    const runtime = new DeferredRuntime();
    const box = stateBox();
    render(<Harness
      service={new MockMcpServerService(runtime)}
      confirmPort={confirmPort()}
      active
      box={box}
    />);
    await resolveNext(runtime);
    await waitFor(() => expect(box.current?.snapshot).not.toBeNull());

    let enablePromise!: Promise<boolean>;
    let refreshPromise!: Promise<boolean>;
    act(() => {
      enablePromise = box.current!.enableServer('local-fixture');
      refreshPromise = box.current!.refresh();
    });
    await waitFor(() => expect(runtime.pendingCount()).toBe(2));
    await act(async () => {
      runtime.resolveAt(1);
      expect(await refreshPromise).toBe(true);
    });
    expect(box.current?.snapshot?.servers.find((server) => server.id === 'local-fixture'))
      .toMatchObject({ lifecycleStatus: 'enabling', revision: 1 });
    expect(box.current?.targetOperations['local-fixture']?.pendingAction).toBe('enable');

    await act(async () => {
      runtime.resolveNext();
      expect(await enablePromise).toBe(true);
    });
    expect(box.current?.snapshot?.servers.find((server) => server.id === 'local-fixture'))
      .toMatchObject({ lifecycleStatus: 'running', revision: 2 });
  });

  it('excludes authored update content from retry state and retries content-free lifecycle failures', async () => {
    const runtime = immediateRuntime();
    const box = stateBox();
    render(<Harness
      service={new MockMcpServerService(runtime)}
      confirmPort={confirmPort()}
      active
      box={box}
    />);
    await waitFor(() => expect(box.current?.snapshot).not.toBeNull());

    const transientValue = 'x'.repeat(18);
    runtime.injectError('mcpServer.update', new Error('update failed'));
    await act(async () => {
      expect(await box.current?.updateServer('local-fixture', stdioDraft(transientValue))).toBe(false);
    });
    expect(box.current?.targetOperations['local-fixture']).toMatchObject({
      failedAction: 'update',
      retryAvailable: false,
    });
    expect(JSON.stringify(box.current)).not.toContain(transientValue);
    runtime.clearError('mcpServer.update');
    act(() => box.current?.clearServerError('local-fixture'));

    runtime.injectError('mcpServer.enable', new Error('enable failed'));
    await act(async () => {
      expect(await box.current?.enableServer('local-fixture')).toBe(false);
    });
    expect(box.current?.targetOperations['local-fixture']).toMatchObject({
      failedAction: 'enable',
      retryAvailable: true,
    });
    runtime.clearError('mcpServer.enable');
    await act(async () => {
      expect(await box.current?.retryServerOperation('local-fixture')).toBe(true);
    });
    expect(box.current?.snapshot?.servers.find((server) => server.id === 'local-fixture'))
      .toMatchObject({ lifecycleStatus: 'running', revision: 2 });
  });

  it('cancels deletion without a service call and deletes only after confirmation', async () => {
    const runtime = immediateRuntime();
    const service = new MockMcpServerService(runtime);
    const deleteSpy = vi.spyOn(service, 'delete');
    const confirm = vi.fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    const box = stateBox();
    render(<Harness service={service} confirmPort={{ confirm }} active box={box} />);
    await waitFor(() => expect(box.current?.snapshot).not.toBeNull());

    await act(async () => {
      expect(await box.current?.deleteServer('local-fixture')).toBe(false);
    });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(deleteSpy).not.toHaveBeenCalled();
    expect(box.current?.targetOperations['local-fixture']).toBeUndefined();
    expect(box.current?.snapshot?.servers.some((server) => server.id === 'local-fixture')).toBe(true);

    await act(async () => {
      expect(await box.current?.deleteServer('local-fixture')).toBe(true);
    });
    expect(deleteSpy).toHaveBeenCalledTimes(1);
    expect(box.current?.snapshot?.servers.some((server) => server.id === 'local-fixture')).toBe(false);
    expect(box.current?.selectedServerId).toBe('knowledge-stream');
  });

  it('abandons deletion when selection changes during confirmation', async () => {
    const runtime = immediateRuntime();
    const service = new MockMcpServerService(runtime);
    const deleteSpy = vi.spyOn(service, 'delete');
    let resolveConfirmation!: (confirmed: boolean) => void;
    const confirm = vi.fn(() => new Promise<boolean>((resolve) => {
      resolveConfirmation = resolve;
    }));
    const box = stateBox();
    render(<Harness service={service} confirmPort={{ confirm }} active box={box} />);
    await waitFor(() => expect(box.current?.snapshot).not.toBeNull());

    let deletePromise!: Promise<boolean>;
    act(() => {
      deletePromise = box.current!.deleteServer('local-fixture');
    });
    await waitFor(() => expect(box.current?.confirmingDeleteServerId).toBe('local-fixture'));
    act(() => expect(box.current?.selectServer('knowledge-stream')).toBe(true));
    expect(box.current?.confirmingDeleteServerId).toBeNull();

    await act(async () => {
      resolveConfirmation(true);
      expect(await deletePromise).toBe(false);
    });
    expect(deleteSpy).not.toHaveBeenCalled();
    expect(box.current?.snapshot?.servers.some((server) => server.id === 'local-fixture')).toBe(true);
  });

  it('retains tools on failure, retries discovery, and marks definitions stale after revision change', async () => {
    const runtime = immediateRuntime();
    const box = stateBox();
    render(<Harness
      service={new MockMcpServerService(runtime)}
      confirmPort={confirmPort()}
      active
      box={box}
    />);
    await waitFor(() => expect(box.current?.snapshot).not.toBeNull());
    act(() => expect(box.current?.selectServer('knowledge-stream')).toBe(true));

    await act(async () => {
      expect(await box.current?.listTools('knowledge-stream')).toBe(true);
    });
    expect(box.current?.tools.result?.total).toBe(2);
    expect(box.current?.tools.stale).toBe(false);

    runtime.injectError('mcpServer.listTools', new Error('tools failed'));
    await act(async () => {
      expect(await box.current?.listTools('knowledge-stream')).toBe(false);
    });
    expect(box.current?.tools.error).toContain('Tool 定义暂时无法读取，请重试。');
    expect(box.current?.tools.result?.total).toBe(2);
    expect(box.current?.tools.stale).toBe(true);

    runtime.clearError('mcpServer.listTools');
    await act(async () => {
      expect(await box.current?.retryTools()).toBe(true);
    });
    expect(box.current?.tools.stale).toBe(false);

    await act(async () => {
      expect(await box.current?.testConnection('knowledge-stream')).toBe(true);
    });
    expect(box.current?.tools.result?.total).toBe(2);
    expect(box.current?.tools.stale).toBe(true);
  });

  it('suppresses selected work after navigation while allowing the accepted canonical operation to finish', async () => {
    const runtime = new DeferredRuntime();
    const service = new MockMcpServerService(runtime);
    const box = stateBox();
    const view = render(<Harness service={service} confirmPort={confirmPort()} active box={box} />);
    await resolveNext(runtime);
    await waitFor(() => expect(box.current?.snapshot).not.toBeNull());

    let enablePromise!: Promise<boolean>;
    act(() => {
      enablePromise = box.current!.enableServer('local-fixture');
    });
    await waitFor(() => expect(runtime.pendingCount()).toBe(1));
    expect(box.current?.targetOperations['local-fixture']?.pendingAction).toBe('enable');

    view.rerender(<Harness service={service} confirmPort={confirmPort()} active={false} box={box} />);
    await waitFor(() => expect(box.current?.targetOperations['local-fixture']).toBeUndefined());
    await act(async () => {
      runtime.resolveNext();
      expect(await enablePromise).toBe(false);
    });

    view.rerender(<Harness service={service} confirmPort={confirmPort()} active box={box} />);
    await resolveNext(runtime);
    await waitFor(() => expect(
      box.current?.snapshot?.servers.find((server) => server.id === 'local-fixture')?.lifecycleStatus,
    ).toBe('running'));
  });

  it('suppresses a completion after selection changes and restores it on canonical refresh', async () => {
    const runtime = new DeferredRuntime();
    const box = stateBox();
    render(<Harness
      service={new MockMcpServerService(runtime)}
      confirmPort={confirmPort()}
      active
      box={box}
    />);
    await resolveNext(runtime);
    await waitFor(() => expect(box.current?.selectedServerId).toBe('local-fixture'));

    let testPromise!: Promise<boolean>;
    act(() => {
      testPromise = box.current!.testConnection('local-fixture');
    });
    await waitFor(() => expect(runtime.pendingCount()).toBe(1));
    act(() => expect(box.current?.selectServer('knowledge-stream')).toBe(true));
    expect(box.current?.targetOperations['local-fixture']).toBeUndefined();
    await act(async () => {
      runtime.resolveNext();
      expect(await testPromise).toBe(false);
    });
    expect(box.current?.snapshot?.servers.find((server) => server.id === 'local-fixture')?.revision).toBe(1);

    let refreshPromise!: Promise<boolean>;
    act(() => {
      refreshPromise = box.current!.refresh();
    });
    await resolveNext(runtime);
    await act(async () => expect(await refreshPromise).toBe(true));
    expect(box.current?.snapshot?.servers.find((server) => server.id === 'local-fixture')?.revision).toBe(2);
    expect(box.current?.selectedServerId).toBe('knowledge-stream');
  });

  it('clears every old projection and advances draft reset on service replacement', async () => {
    const oldRuntime = new DeferredRuntime();
    const oldService = new MockMcpServerService(oldRuntime);
    const box = stateBox();
    const view = render(<Harness service={oldService} confirmPort={confirmPort()} active box={box} />);
    await resolveNext(oldRuntime);
    await waitFor(() => expect(box.current?.snapshot).not.toBeNull());
    act(() => {
      box.current?.selectServer('knowledge-stream');
      expect(box.current?.requestCreateForSource(
        box.current.snapshot!.installedSources[0].id,
      )).toBe(true);
    });
    await act(async () => {
      expect(await box.current?.createServer({ ...stdioDraft('y'.repeat(18)), name: '' })).toBe(false);
    });
    expect(box.current?.createError).not.toBeNull();
    expect(box.current?.sourceIntent).not.toBeNull();

    let toolsPromise!: Promise<boolean>;
    act(() => {
      toolsPromise = box.current!.listTools('knowledge-stream');
    });
    await waitFor(() => expect(oldRuntime.pendingCount()).toBe(1));
    expect(box.current?.tools.loading).toBe(true);

    const replacement = new MockMcpServerService(
      immediateRuntime(),
      new MockMcpServerStore(undefined, createEmptyMcpServerFixture),
    );
    view.rerender(<Harness service={replacement} confirmPort={confirmPort()} active box={box} />);
    await waitFor(() => expect(box.current?.snapshot?.servers).toHaveLength(0));
    expect(box.current).toMatchObject({
      selectedServerId: null,
      createPending: false,
      createError: null,
      confirmingDeleteServerId: null,
      targetOperations: {},
      sourceIntent: null,
      draftResetVersion: 1,
    });
    expect(box.current?.tools).toEqual({ result: null, loading: false, error: null, stale: false });

    await act(async () => {
      oldRuntime.resolveNext();
      expect(await toolsPromise).toBe(false);
    });
    expect(box.current?.snapshot?.servers).toHaveLength(0);
  });
});

interface StateBox {
  current: McpServerState | null;
}

function stateBox(): StateBox {
  return { current: null };
}

function Harness({
  service,
  confirmPort: confirmation,
  active,
  box,
}: {
  service: McpServerService;
  confirmPort: ConfirmPort;
  active: boolean;
  box: StateBox;
}) {
  box.current = useMcpServerState(service, confirmation, active);
  return <span data-testid="server-count">{box.current.snapshot?.servers.length ?? 'none'}</span>;
}

function confirmPort(result = true): ConfirmPort {
  return { confirm: vi.fn().mockResolvedValue(result) };
}

function stdioDraft(transientValue: string): McpServerDraft {
  return {
    name: 'Updated Local Fixture Server',
    description: 'A locally authored update retained only by the component.',
    sourceEntryId: null,
    transport: {
      kind: 'stdio',
      command: 'nona-mcp-fixture',
      arguments: ['serve', '--profile', 'updated'],
      workingDirectory: '/mock/workspace',
      environment: [
        { name: 'NONA_PROFILE', action: 'set', value: transientValue },
        { name: 'NONA_CACHE_MODE', action: 'keep' },
      ],
    },
  };
}

function immediateRuntime(): ScenarioRuntime {
  const runtime = new ScenarioRuntime();
  vi.spyOn(runtime, 'delay').mockResolvedValue();
  return runtime;
}

async function resolveNext(runtime: DeferredRuntime): Promise<void> {
  await waitFor(() => expect(runtime.pendingCount()).toBeGreaterThan(0));
  await act(async () => runtime.resolveNext());
}

class DeferredRuntime implements ScenarioRuntimeLike {
  private readonly resolvers: Array<() => void> = [];
  private readonly events: string[] = [];
  private id = 0;

  now(): number { return new Date('2026-07-18T00:00:00.000Z').getTime(); }
  isoNow(): string { return '2026-07-18T00:00:00.000Z'; }
  nextId(prefix: string): string { this.id += 1; return `${prefix}-${this.id}`; }
  delay(_milliseconds: number): Promise<void> {
    return new Promise((resolve) => this.resolvers.push(resolve));
  }
  reset(): void {}
  step(): void {}
  injectError(): void {}
  clearError(): void {}
  maybeThrow(): void {}
  logEvent(event: string): void { this.events.push(event); }
  getEvents(): readonly string[] { return [...this.events]; }
  pendingCount(): number { return this.resolvers.length; }
  resolveNext(): void { this.resolvers.shift()?.(); }
  resolveAt(index: number): void { this.resolvers.splice(index, 1)[0]?.(); }
}
