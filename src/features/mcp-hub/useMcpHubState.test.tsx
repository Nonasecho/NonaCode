import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { McpHubService } from '../../contracts/McpHubService';
import type { McpHubCatalogState } from '../../domain/mcpHub';
import { MockMcpHubStore } from '../../mocks/MockMcpHubStore';
import { ScenarioRuntime, type ScenarioRuntimeLike } from '../../mocks/scenarioRuntime';
import { MockMcpHubService } from '../../services/MockMcpHubService';
import { useMcpHubState } from './useMcpHubState';

describe('useMcpHubState', () => {
  it('loads only while active and restores session state after navigation', async () => {
    const runtime = immediateRuntime();
    const service = new MockMcpHubService(runtime);
    const view = render(<Harness service={service} active />);
    expect(await screen.findByTestId('entry-repo-navigator-available')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('install-repo-navigator'));
    expect(await screen.findByTestId('entry-repo-navigator-installed')).toBeInTheDocument();

    view.rerender(<Harness service={service} active={false} />);
    expect(screen.getByTestId('entry-repo-navigator-installed')).toBeInTheDocument();
    view.rerender(<Harness service={service} active />);
    expect(await screen.findByTestId('entry-repo-navigator-installed')).toBeInTheDocument();
  });

  it('composes submitted search and category intent and clears back to category browsing', async () => {
    const service = new MockMcpHubService(immediateRuntime());
    render(<Harness service={service} active />);
    await screen.findByTestId('entry-repo-navigator-available');
    fireEvent.click(screen.getByTestId('category-observability'));
    await waitFor(() => expect(screen.getByTestId('entry-ids')).toHaveTextContent('incident-compass,release-observer'));
    fireEvent.change(screen.getByTestId('query'), { target: { value: 'status' } });
    fireEvent.click(screen.getByTestId('submit-search'));
    await waitFor(() => expect(screen.getByTestId('entry-ids')).toHaveTextContent('release-observer'));
    fireEvent.click(screen.getByTestId('clear-search'));
    await waitFor(() => expect(screen.getByTestId('entry-ids')).toHaveTextContent('incident-compass,release-observer'));
  });

  it('shows the optimistic installing state and completes deterministically', async () => {
    const runtime = new DeferredRuntime();
    const service = new MockMcpHubService(runtime);
    render(<Harness service={service} active />);
    await waitFor(() => expect(runtime.pendingCount()).toBe(1));
    runtime.resolveNext();
    expect(await screen.findByTestId('entry-repo-navigator-available')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('install-repo-navigator'));
    expect(screen.getByTestId('entry-repo-navigator-installing')).toBeInTheDocument();
    expect(screen.getByTestId('installing-id')).toHaveTextContent('repo-navigator');
    await waitFor(() => expect(runtime.pendingCount()).toBe(1));
    runtime.resolveNext();
    expect(await screen.findByTestId('entry-repo-navigator-installed')).toBeInTheDocument();
    expect(screen.getByTestId('success')).toHaveTextContent('Repo Navigator');
  });

  it('rolls installation failures back and retries the same entry', async () => {
    const runtime = immediateRuntime();
    runtime.injectError('mcpHub.install', new Error('install failed'));
    const service = new MockMcpHubService(runtime);
    render(<Harness service={service} active />);
    await screen.findByTestId('entry-repo-navigator-available');
    fireEvent.click(screen.getByTestId('install-repo-navigator'));
    expect(await screen.findByTestId('install-error')).toHaveTextContent('MCP 连接器安装失败，请重试。');
    expect(screen.getByTestId('entry-repo-navigator-available')).toBeInTheDocument();
    runtime.clearError('mcpHub.install');
    fireEvent.click(screen.getByTestId('retry-install'));
    expect(await screen.findByTestId('entry-repo-navigator-installed')).toBeInTheDocument();
  });

  it('retains the last successful result on a current refresh failure', async () => {
    const runtime = immediateRuntime();
    const service = new MockMcpHubService(runtime);
    render(<Harness service={service} active />);
    await screen.findByTestId('entry-repo-navigator-available');
    runtime.injectError('mcpHub.browse', new Error('refresh failed'));
    fireEvent.click(screen.getByTestId('refresh'));
    expect(await screen.findByTestId('browse-error')).toHaveTextContent('MCP Hub 目录暂时无法读取，请重试。');
    expect(screen.getByTestId('retained')).toHaveTextContent('true');
    expect(screen.getByTestId('entry-repo-navigator-available')).toBeInTheDocument();
  });

  it('clears old projection and ignores late work after service replacement', async () => {
    const oldRuntime = new DeferredRuntime();
    const oldService = new MockMcpHubService(oldRuntime);
    const emptyState = (): McpHubCatalogState => ({ revision: 1, categories: [], entries: [] });
    const newService = new MockMcpHubService(immediateRuntime(), new MockMcpHubStore(emptyState));
    const view = render(<Harness service={oldService} active />);
    await waitFor(() => expect(oldRuntime.pendingCount()).toBe(1));
    view.rerender(<Harness service={newService} active />);
    expect(await screen.findByTestId('entry-ids')).toHaveTextContent('');
    oldRuntime.resolveNext();
    await waitFor(() => expect(screen.getByTestId('entry-ids')).toHaveTextContent(''));
    expect(screen.queryByTestId('entry-repo-navigator-available')).not.toBeInTheDocument();
  });
});

function Harness({ service, active }: { service: McpHubService; active: boolean }) {
  const state = useMcpHubState(service, active);
  return (
    <div>
      <input
        data-testid="query"
        value={state.draftQuery}
        onChange={(event) => state.setDraftQuery(event.target.value)}
      />
      <button type="button" data-testid="submit-search" onClick={() => void state.submitSearch()} />
      <button type="button" data-testid="clear-search" onClick={() => void state.clearSearch()} />
      <button
        type="button"
        data-testid="category-observability"
        onClick={() => void state.selectCategory('observability')}
      />
      <button type="button" data-testid="refresh" onClick={() => void state.refresh()} />
      <span data-testid="entry-ids">{state.result?.entries.map((entry) => entry.id).join(',') ?? 'none'}</span>
      {state.result?.entries.map((entry) => (
        <span key={entry.id} data-testid={`entry-${entry.id}-${entry.installationStatus}`}>
          {entry.name}
        </span>
      ))}
      <button
        type="button"
        data-testid="install-repo-navigator"
        onClick={() => void state.install('repo-navigator')}
      />
      <button type="button" data-testid="retry-install" onClick={() => void state.retryInstall()} />
      {state.error ? <span data-testid="browse-error">{state.error}</span> : null}
      {state.showingRetainedData ? <span data-testid="retained">true</span> : null}
      {state.installingEntryId ? <span data-testid="installing-id">{state.installingEntryId}</span> : null}
      {state.installError ? <span data-testid="install-error">{state.installError}</span> : null}
      {state.successMessage ? <span data-testid="success">{state.successMessage}</span> : null}
    </div>
  );
}

function immediateRuntime(): ScenarioRuntime {
  const runtime = new ScenarioRuntime();
  vi.spyOn(runtime, 'delay').mockResolvedValue();
  return runtime;
}

class DeferredRuntime implements ScenarioRuntimeLike {
  private readonly resolvers: Array<() => void> = [];
  private readonly events: string[] = [];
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
  logEvent(event: string): void { this.events.push(event); }
  getEvents(): readonly string[] { return [...this.events]; }
  pendingCount(): number { return this.resolvers.length; }
  resolveNext(): void { this.resolvers.shift()?.(); }
}
