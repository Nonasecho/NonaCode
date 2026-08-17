import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ClawHubService } from '../../contracts/ClawHubService';
import type { ConfirmPort } from '../../contracts/PlatformPort';
import { MockClawHubStore } from '../../mocks/MockClawHubStore';
import { ScenarioRuntime, type ScenarioRuntimeLike } from '../../mocks/scenarioRuntime';
import { MockClawHubService } from '../../services/MockClawHubService';
import {
  completeClawHubTestStoreMutation,
  createClawHubTestMutationInput,
  createClawHubTestStores,
} from '../../test/clawHubTestUtils';
import { useClawHubState } from './useClawHubState';

describe('useClawHubState', () => {
  it('loads while active, retains failed refresh data, and replaces stale detail revisions', async () => {
    const runtime = immediateRuntime();
    const stores = createClawHubTestStores();
    const service = new MockClawHubService(runtime, stores.skillLibrary);
    render(<Harness service={service} confirm={confirmation(true)} active />);
    expect(await screen.findByTestId('selected-id')).toHaveTextContent('clawhub.change-review');
    await waitFor(() => expect(screen.getByTestId('detail-library-revision')).toHaveTextContent('1'));

    runtime.injectError('clawHub.browse', new Error('refresh failed'));
    fireEvent.click(screen.getByTestId('refresh'));
    expect(await screen.findByTestId('browse-error')).toHaveTextContent('ClawHub 目录暂时无法读取');
    expect(screen.getByTestId('retained-browse')).toHaveTextContent('true');
    expect(screen.getByTestId('entry-ids')).toHaveTextContent('clawhub.context-lens');
    runtime.clearError('clawHub.browse');

    completeClawHubTestStoreMutation(
      stores,
      createClawHubTestMutationInput(stores, 'clawhub.context-lens'),
      'external-install',
    );
    fireEvent.click(screen.getByTestId('refresh'));
    await waitFor(() => expect(screen.getByTestId('result-library-revision')).toHaveTextContent('2'));
    await waitFor(() => expect(screen.getByTestId('detail-library-revision')).toHaveTextContent('2'));
    expect(screen.getByTestId('status-clawhub.context-lens')).toHaveTextContent('installed');
  });

  it('cancels overwrite confirmation before the service boundary', async () => {
    const service = new MockClawHubService(immediateRuntime());
    const mutate = vi.spyOn(service, 'mutate');
    const confirm = confirmation(false);
    render(<Harness service={service} confirm={confirm} active />);
    await screen.findByTestId('detail-library-revision');
    fireEvent.click(screen.getByTestId('policy-overwrite'));
    expect(screen.getByTestId('policy')).toHaveTextContent('overwrite');
    fireEvent.click(screen.getByTestId('mutate'));
    await waitFor(() => expect(confirm.confirm).toHaveBeenCalledTimes(1));
    expect(confirm.confirm).toHaveBeenCalledWith(expect.stringContaining('Change Review'));
    expect(mutate).not.toHaveBeenCalled();
    expect(screen.getByTestId('mutation-version')).toHaveTextContent('0');
  });

  it('retains safe mutation intent after failure and increments the library signal on retry', async () => {
    const runtime = immediateRuntime();
    runtime.injectError('clawHub.install', new Error('install failed'));
    const service = new MockClawHubService(runtime);
    render(<Harness service={service} confirm={confirmation(true)} active />);
    await screen.findByTestId('detail-library-revision');
    fireEvent.click(screen.getByTestId('select-context'));
    await waitFor(() => expect(screen.getByTestId('selected-id')).toHaveTextContent('clawhub.context-lens'));
    await waitFor(() => expect(screen.getByTestId('detail-entry')).toHaveTextContent('clawhub.context-lens'));
    fireEvent.click(screen.getByTestId('mutate'));
    expect(await screen.findByTestId('operation-error')).toHaveTextContent('ClawHub 操作未完成');
    expect(screen.getByTestId('selected-status')).toHaveTextContent('not-installed');
    runtime.clearError('clawHub.install');
    fireEvent.click(screen.getByTestId('retry-mutation'));
    await waitFor(() => expect(screen.getByTestId('selected-status')).toHaveTextContent('installed'));
    expect(screen.getByTestId('mutation-version')).toHaveTextContent('1');
    expect(screen.getByTestId('success')).toHaveTextContent('Context Lens');
  });

  it('finishes an accepted mutation after navigation and projects it on return', async () => {
    const runtime = new DeferredRuntime();
    const service = new MockClawHubService(runtime);
    const view = render(<Harness service={service} confirm={confirmation(true)} active />);
    await resolveNext(runtime);
    expect(await screen.findByTestId('selected-id')).toHaveTextContent('clawhub.change-review');
    await resolveNext(runtime);
    fireEvent.click(screen.getByTestId('select-context'));
    await resolveNext(runtime);
    expect(screen.getByTestId('detail-entry')).toHaveTextContent('clawhub.context-lens');

    fireEvent.click(screen.getByTestId('mutate'));
    await waitFor(() => expect(runtime.pendingCount()).toBe(1));
    view.rerender(<Harness service={service} confirm={confirmation(true)} active={false} />);
    await act(async () => runtime.resolveNext());
    await waitFor(() => expect(screen.getByTestId('mutation-version')).toHaveTextContent('1'));
    expect(screen.getByTestId('selected-status')).toHaveTextContent('not-installed');

    view.rerender(<Harness service={service} confirm={confirmation(true)} active />);
    await resolveNext(runtime);
    await waitFor(() => expect(screen.getByTestId('status-clawhub.context-lens')).toHaveTextContent('installed'));
    await resolveNext(runtime);
  });

  it('clears old query and ignores a late browse after service replacement', async () => {
    const oldRuntime = new DeferredRuntime();
    const oldService = new MockClawHubService(oldRuntime);
    const newStores = createClawHubTestStores();
    completeClawHubTestStoreMutation(
      newStores,
      createClawHubTestMutationInput(newStores, 'clawhub.context-lens'),
      'replacement-install',
    );
    const newService = new MockClawHubService(immediateRuntime(), newStores.skillLibrary);
    const view = render(<Harness service={oldService} confirm={confirmation(true)} active />);
    await waitFor(() => expect(oldRuntime.pendingCount()).toBe(1));
    fireEvent.change(screen.getByTestId('query'), { target: { value: 'old query' } });
    view.rerender(<Harness service={newService} confirm={confirmation(true)} active />);
    await waitFor(() => expect(screen.getByTestId('query')).toHaveValue(''));
    await waitFor(() => expect(screen.getByTestId('status-clawhub.context-lens')).toHaveTextContent('installed'));
    await act(async () => oldRuntime.resolveNext());
    expect(screen.getByTestId('status-clawhub.context-lens')).toHaveTextContent('installed');
    expect(screen.getByTestId('mutation-version')).toHaveTextContent('0');
  });
});

function Harness({
  service,
  confirm,
  active,
}: {
  service: ClawHubService;
  confirm: ConfirmPort;
  active: boolean;
}) {
  const state = useClawHubState(service, confirm, active);
  return (
    <div>
      <input
        data-testid="query"
        value={state.draftQuery}
        onChange={(event) => state.setDraftQuery(event.target.value)}
      />
      <button type="button" data-testid="submit-search" onClick={() => void state.submitSearch()} />
      <button type="button" data-testid="refresh" onClick={() => void state.refresh()} />
      <button type="button" data-testid="select-context" onClick={() => state.selectEntry('clawhub.context-lens')} />
      <button type="button" data-testid="policy-overwrite" onClick={() => state.setConflictPolicy('overwrite')} />
      <button type="button" data-testid="mutate" onClick={() => void state.mutateSelected()} />
      <button
        type="button"
        data-testid="retry-mutation"
        onClick={() => state.selectedEntryId && void state.retryMutation(state.selectedEntryId)}
      />
      <span data-testid="entry-ids">{state.result?.entries.map((entry) => entry.id).join(',') ?? 'none'}</span>
      {state.result?.entries.map((entry) => (
        <span key={entry.id} data-testid={`status-${entry.id}`}>{entry.installStatus}</span>
      ))}
      <span data-testid="selected-id">{state.selectedEntryId ?? 'none'}</span>
      <span data-testid="selected-status">{state.selectedEntry?.installStatus ?? 'none'}</span>
      <span data-testid="detail-entry">{state.detail.data?.entry.id ?? 'none'}</span>
      <span data-testid="result-library-revision">{state.result?.libraryCatalogRevision ?? 'none'}</span>
      <span data-testid="detail-library-revision">{state.detail.data?.libraryCatalogRevision ?? 'none'}</span>
      <span data-testid="policy">{state.conflictPolicy}</span>
      <span data-testid="mutation-version">{state.libraryMutationVersion}</span>
      {state.browseError ? <span data-testid="browse-error">{state.browseError}</span> : null}
      {state.showingRetainedData ? <span data-testid="retained-browse">true</span> : null}
      {state.selectedEntryId && state.targetOperations[state.selectedEntryId]?.error ? (
        <span data-testid="operation-error">{state.targetOperations[state.selectedEntryId]?.error}</span>
      ) : null}
      {state.successMessage ? <span data-testid="success">{state.successMessage}</span> : null}
    </div>
  );
}

function confirmation(result: boolean): ConfirmPort {
  return { confirm: vi.fn().mockResolvedValue(result) };
}

function immediateRuntime(): ScenarioRuntime {
  const runtime = new ScenarioRuntime({ epoch: Date.parse('2026-07-21T08:00:00.000Z') });
  vi.spyOn(runtime, 'delay').mockResolvedValue(undefined);
  return runtime;
}

class DeferredRuntime implements ScenarioRuntimeLike {
  private readonly resolvers: Array<() => void> = [];
  private readonly events: string[] = [];
  private id = 0;

  now(): number { return Date.parse('2026-07-21T08:00:00.000Z'); }
  isoNow(): string { return '2026-07-21T08:00:00.000Z'; }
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

async function resolveNext(runtime: DeferredRuntime): Promise<void> {
  await waitFor(() => expect(runtime.pendingCount()).toBeGreaterThan(0));
  await act(async () => runtime.resolveNext());
}
