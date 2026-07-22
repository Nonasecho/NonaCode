import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { MemoryBrowserService } from '../../contracts/MemoryBrowserService';
import type { MemoryMutationService } from '../../contracts/MemoryMutationService';
import type { ConfirmPort } from '../../contracts/PlatformPort';
import type { MemoryCreateDraft, MemoryDetail, MemoryEditableDraft } from '../../domain/memory';
import { cloneMemoryDetail, createMemoryCreateInput } from '../../domain/memory';
import { createEmptyMemoryFixtures, createMemoryFixtures } from '../../mocks/fixtures/memoryFixtures';
import { MockMemoryStore } from '../../mocks/MockMemoryStore';
import { ScenarioRuntime, type ScenarioRuntimeLike } from '../../mocks/scenarioRuntime';
import { MockMemoryBrowserService } from '../../services/MockMemoryBrowserService';
import { MockMemoryMutationService } from '../../services/MockMemoryMutationService';
import { AppError } from '../../shared/types';
import { useMemoryBrowserState } from './useMemoryBrowserState';

const WORKSPACE = '/mock/workspace';
const POSIX_WORKSPACE = '/home/user/projects/posix-project';
const DEFAULT_CONFIRM_PORT: ConfirmPort = { confirm: async () => true };
const UNUSED_MUTATION_SERVICE: MemoryMutationService = {
  create: async () => { throw AppError.unsupported('memory.create'); },
  update: async () => { throw AppError.unsupported('memory.update'); },
  delete: async () => { throw AppError.unsupported('memory.delete'); },
  accept: async () => { throw AppError.unsupported('memory.accept'); },
};

const CREATE_DRAFT: MemoryCreateDraft = {
  slug: 'hook-created-memory',
  scope: 'project',
  type: 'reference',
  description: 'Memory created through the hook mutation boundary.',
  body: 'The canonical store is refreshed through the independent browser contract.',
  confidence: 'medium',
  sourceQuote: 'Hook mutations reconcile through browse and read.',
  reasoning: 'Exercises create, selection, and revision projection.',
  aliases: ['hook mutation'],
  relations: [{ kind: 'conflicts-with', targetSlug: 'content-truth-source' }],
};

describe('useMemoryBrowserState', () => {
  it('loads list/detail, composes filters and search, clears, and opens relations', async () => {
    const service = new MockMemoryBrowserService(immediateRuntime());
    render(<Harness service={service} workspacePath={WORKSPACE} active />);
    expect(await screen.findByTestId('page-total')).toHaveTextContent('9');
    expect(await screen.findByTestId('detail-slug')).toHaveTextContent('mock-first-memory-browser');

    fireEvent.click(screen.getByTestId('scope-project'));
    await waitFor(() => expect(screen.getByTestId('page-total')).toHaveTextContent('6'));
    fireEvent.click(screen.getByTestId('type-reference'));
    await waitFor(() => expect(screen.getByTestId('page-total')).toHaveTextContent('2'));
    fireEvent.change(screen.getByTestId('query'), { target: { value: '  检索边界  ' } });
    fireEvent.click(screen.getByTestId('submit-search'));
    await waitFor(() => expect(screen.getByTestId('item-ids')).toHaveTextContent('memory:chinese-search-notes'));
    expect(screen.getByTestId('committed-query')).toHaveTextContent('检索边界');

    fireEvent.click(screen.getByTestId('clear-all'));
    await waitFor(() => expect(screen.getByTestId('page-total')).toHaveTextContent('9'));
    await waitFor(() => expect(screen.getByTestId('detail-slug')).toHaveTextContent('chinese-search-notes'));
    fireEvent.click(screen.getByTestId('select-mock-first-memory-browser'));
    await waitFor(() => expect(screen.getByTestId('detail-slug')).toHaveTextContent('mock-first-memory-browser'));
    fireEvent.click(screen.getByTestId('open-first-relation'));
    expect(await screen.findByTestId('detail-slug')).toHaveTextContent('untyped-memory-draft');
  });

  it('appends deterministic cursor pages without replacing the selected detail', async () => {
    const service = new MockMemoryBrowserService(
      immediateRuntime(),
      new MockMemoryStore(createLargeFixture),
    );
    render(<Harness service={service} workspacePath={WORKSPACE} active />);
    expect(await screen.findByTestId('item-count')).toHaveTextContent('20');
    const selected = screen.getByTestId('selected-id').textContent;
    fireEvent.click(screen.getByTestId('load-more'));
    await waitFor(() => expect(screen.getByTestId('item-count')).toHaveTextContent('25'));
    expect(screen.getByTestId('selected-id')).toHaveTextContent(selected ?? '');
    expect(screen.getByTestId('next-cursor')).toHaveTextContent('none');
  });

  it('retains successful browse data on failure and retries the exact intent', async () => {
    const runtime = immediateRuntime();
    const service = new MockMemoryBrowserService(runtime);
    render(<Harness service={service} workspacePath={WORKSPACE} active />);
    await screen.findByTestId('detail-slug');
    runtime.injectError('memory.browse', new Error('browse failed'));
    fireEvent.click(screen.getByTestId('refresh'));
    expect(await screen.findByTestId('browse-error')).toHaveTextContent('browse failed');
    expect(screen.getByTestId('retained')).toHaveTextContent('true');
    expect(screen.getByTestId('page-total')).toHaveTextContent('9');
    runtime.clearError('memory.browse');
    fireEvent.click(screen.getByTestId('retry-browse'));
    await waitFor(() => expect(screen.queryByTestId('browse-error')).not.toBeInTheDocument());
    expect(screen.getByTestId('page-total')).toHaveTextContent('9');
  });

  it('keeps the list during detail failure and retries only the selected target', async () => {
    const runtime = immediateRuntime();
    const service = new MockMemoryBrowserService(runtime);
    render(<Harness service={service} workspacePath={WORKSPACE} active />);
    await screen.findByTestId('detail-slug');
    runtime.injectError('memory.read', new Error('detail failed'));
    fireEvent.click(screen.getByTestId('select-content-truth-source'));
    expect(await screen.findByTestId('detail-error')).toHaveTextContent('detail failed');
    expect(screen.getByTestId('page-total')).toHaveTextContent('9');
    expect(screen.getByTestId('selected-id')).toHaveTextContent('memory:content-truth-source');
    runtime.clearError('memory.read');
    fireEvent.click(screen.getByTestId('retry-detail'));
    expect(await screen.findByTestId('detail-slug')).toHaveTextContent('content-truth-source');
  });

  it('preserves same-workspace state across navigation and resets on workspace change', async () => {
    const service = new MockMemoryBrowserService(immediateRuntime());
    const view = render(<Harness service={service} workspacePath={WORKSPACE} active />);
    await screen.findByTestId('detail-slug');
    fireEvent.change(screen.getByTestId('query'), { target: { value: 'typed memory' } });
    fireEvent.click(screen.getByTestId('submit-search'));
    await waitFor(() => expect(screen.getByTestId('committed-query')).toHaveTextContent('typed memory'));
    view.rerender(<Harness service={service} workspacePath={WORKSPACE} active={false} />);
    expect(screen.getByTestId('committed-query')).toHaveTextContent('typed memory');
    view.rerender(<Harness service={service} workspacePath={WORKSPACE} active />);
    await waitFor(() => expect(screen.getByTestId('committed-query')).toHaveTextContent('typed memory'));

    view.rerender(<Harness service={service} workspacePath={POSIX_WORKSPACE} active />);
    expect(screen.getByTestId('committed-query')).toHaveTextContent('none');
    expect(await screen.findByTestId('page-total')).toHaveTextContent('4');
    expect(screen.getByTestId('item-ids')).not.toHaveTextContent('memory:mock-first-memory-browser');
  });

  it('clears old projection and ignores delayed callbacks after service replacement', async () => {
    const oldRuntime = new DeferredRuntime();
    const oldService = new MockMemoryBrowserService(oldRuntime);
    const newService = new MockMemoryBrowserService(
      immediateRuntime(),
      new MockMemoryStore(createEmptyMemoryFixtures),
    );
    const view = render(<Harness service={oldService} workspacePath={WORKSPACE} active />);
    await waitFor(() => expect(oldRuntime.pendingCount()).toBe(1));
    view.rerender(<Harness service={newService} workspacePath={WORKSPACE} active />);
    expect(await screen.findByTestId('page-total')).toHaveTextContent('0');
    expect(screen.getByTestId('selected-id')).toHaveTextContent('none');
    oldRuntime.resolveNext();
    await waitFor(() => expect(screen.getByTestId('page-total')).toHaveTextContent('0'));
    expect(screen.queryByTestId('detail-slug')).not.toBeInTheDocument();
  });

  it('ignores delayed failures after service replacement', async () => {
    const oldRuntime = new DeferredRuntime();
    const oldService = new MockMemoryBrowserService(oldRuntime);
    const newService = new MockMemoryBrowserService(
      immediateRuntime(),
      new MockMemoryStore(createEmptyMemoryFixtures),
    );
    const view = render(<Harness service={oldService} workspacePath={WORKSPACE} active />);
    await waitFor(() => expect(oldRuntime.pendingCount()).toBe(1));

    view.rerender(<Harness service={newService} workspacePath={WORKSPACE} active />);
    expect(await screen.findByTestId('page-total')).toHaveTextContent('0');
    await act(async () => oldRuntime.rejectNext(new Error('stale service failure')));

    expect(screen.queryByTestId('browse-error')).not.toBeInTheDocument();
    expect(screen.getByTestId('browse-retry')).toHaveTextContent('false');
    expect(screen.getByTestId('page-total')).toHaveTextContent('0');
  });

  it('cancels a pending failure when the hook unmounts', async () => {
    const runtime = new DeferredRuntime();
    const view = render(
      <Harness
        service={new MockMemoryBrowserService(runtime)}
        workspacePath={WORKSPACE}
        active
      />,
    );
    await waitFor(() => expect(runtime.pendingCount()).toBe(1));
    view.unmount();

    await act(async () => runtime.rejectNext(new Error('unmounted service failure')));
    expect(runtime.pendingCount()).toBe(0);
  });

  it('clears intent, retained errors, and retry metadata on service replacement', async () => {
    const runtime = immediateRuntime();
    const oldService = new MockMemoryBrowserService(runtime);
    const newService = new MockMemoryBrowserService(
      immediateRuntime(),
      new MockMemoryStore(createEmptyMemoryFixtures),
    );
    const view = render(<Harness service={oldService} workspacePath={WORKSPACE} active />);
    await screen.findByTestId('detail-slug');
    fireEvent.change(screen.getByTestId('query'), { target: { value: 'typed memory' } });
    fireEvent.click(screen.getByTestId('submit-search'));
    await waitFor(() => expect(screen.getByTestId('committed-query')).toHaveTextContent('typed memory'));
    runtime.injectError('memory.browse', new Error('browse failed'));
    fireEvent.click(screen.getByTestId('refresh'));
    await screen.findByTestId('browse-error');
    expect(screen.getByTestId('browse-retry')).toHaveTextContent('true');

    view.rerender(<Harness service={newService} workspacePath={WORKSPACE} active />);
    expect(screen.getByTestId('query')).toHaveValue('');
    expect(screen.getByTestId('committed-query')).toHaveTextContent('none');
    expect(await screen.findByTestId('page-total')).toHaveTextContent('0');
    expect(screen.queryByTestId('browse-error')).not.toBeInTheDocument();
    expect(screen.getByTestId('browse-retry')).toHaveTextContent('false');
    expect(screen.getByTestId('detail-retry')).toHaveTextContent('none');
    expect(screen.getByTestId('loading-more')).toHaveTextContent('false');
  });

  it('creates and updates through the shared canonical store, then reconciles browse and detail', async () => {
    const runtime = immediateRuntime();
    const store = new MockMemoryStore();
    const browser = new MockMemoryBrowserService(runtime, store);
    const mutation = new MockMemoryMutationService(runtime, store);
    render(
      <Harness
        service={browser}
        mutationService={mutation}
        workspacePath={WORKSPACE}
        active
      />,
    );
    await screen.findByTestId('detail-slug');

    fireEvent.click(screen.getByTestId('create-memory'));
    await waitFor(() => expect(screen.getByTestId('mutation-success')).toHaveTextContent('已创建'));
    expect(screen.getByTestId('page-total')).toHaveTextContent('10');
    expect(screen.getByTestId('detail-slug')).toHaveTextContent(CREATE_DRAFT.slug);
    expect(screen.getByTestId('detail-review')).toHaveTextContent('reviewed');
    expect(screen.getByTestId('detail-revision')).toHaveTextContent('1');

    fireEvent.click(screen.getByTestId('update-selected'));
    await waitFor(() => expect(screen.getByTestId('mutation-success')).toHaveTextContent('已更新'));
    expect(screen.getByTestId('detail-description')).toHaveTextContent('Updated by hook.');
    expect(screen.getByTestId('detail-revision')).toHaveTextContent('2');
    expect(screen.getByTestId('mutation-pending')).toHaveTextContent('none');
  });

  it('keeps a committed mutation successful when canonical browse reconciliation fails', async () => {
    const runtime = immediateRuntime();
    const store = new MockMemoryStore();
    const browser = new MockMemoryBrowserService(runtime, store);
    const mutation = new MockMemoryMutationService(runtime, store);
    const invokeCreate = mutation.create.bind(mutation);
    const create = vi.spyOn(mutation, 'create').mockImplementation(async (input) => {
      const result = await invokeCreate(input);
      runtime.injectError('memory.browse', new Error('reconciliation browse failed'));
      return result;
    });
    render(
      <Harness
        service={browser}
        mutationService={mutation}
        workspacePath={WORKSPACE}
        active
      />,
    );
    await screen.findByTestId('detail-slug');

    fireEvent.click(screen.getByTestId('create-memory'));
    await waitFor(() => expect(screen.getByTestId('mutation-success')).toHaveTextContent('已创建'));
    expect(await screen.findByTestId('browse-error')).toHaveTextContent('reconciliation browse failed');
    expect(screen.queryByTestId('mutation-error')).not.toBeInTheDocument();
    expect(screen.getByTestId('mutation-retry')).toHaveTextContent('false');
    expect(screen.getByTestId('browse-retry')).toHaveTextContent('true');
    expect(create).toHaveBeenCalledOnce();

    runtime.clearError('memory.browse');
    fireEvent.click(screen.getByTestId('retry-browse'));
    await waitFor(() => expect(screen.getByTestId('page-total')).toHaveTextContent('10'));
    expect(create).toHaveBeenCalledOnce();
  });

  it('accepts unreviewed Memory and retries only a recoverable exact intent', async () => {
    const runtime = immediateRuntime();
    const store = new MockMemoryStore();
    const browser = new MockMemoryBrowserService(runtime, store);
    const mutation = new MockMemoryMutationService(runtime, store);
    const acceptSpy = vi.spyOn(mutation, 'accept');
    render(
      <Harness
        service={browser}
        mutationService={mutation}
        workspacePath={WORKSPACE}
        active
      />,
    );
    await screen.findByTestId('detail-slug');
    fireEvent.click(screen.getByTestId('open-first-relation'));
    await waitFor(() => expect(screen.getByTestId('detail-review')).toHaveTextContent('unreviewed'));

    runtime.injectError('memory.accept', new AppError('NETWORK_ERROR', 'temporary accept failure'));
    fireEvent.click(screen.getByTestId('accept-selected'));
    expect(await screen.findByTestId('mutation-error')).toHaveTextContent('temporary accept failure');
    expect(screen.getByTestId('mutation-retry')).toHaveTextContent('true');
    expect(screen.getByTestId('detail-review')).toHaveTextContent('unreviewed');
    const firstInput = acceptSpy.mock.calls[0]?.[0];

    runtime.clearError('memory.accept');
    fireEvent.click(screen.getByTestId('retry-mutation'));
    await waitFor(() => expect(screen.getByTestId('detail-review')).toHaveTextContent('reviewed'));
    expect(screen.getByTestId('detail-revision')).toHaveTextContent('2');
    expect(screen.getByTestId('mutation-retry')).toHaveTextContent('false');
    expect(acceptSpy).toHaveBeenCalledTimes(2);
    expect(acceptSpy.mock.calls[1]?.[0]).toEqual(firstInput);
  });

  it('cancels delete confirmation and retries a confirmed recoverable failure without reconfirming', async () => {
    const runtime = immediateRuntime();
    const store = new MockMemoryStore();
    const browser = new MockMemoryBrowserService(runtime, store);
    const mutation = new MockMemoryMutationService(runtime, store);
    const deleteSpy = vi.spyOn(mutation, 'delete');
    const confirm = vi.fn<ConfirmPort['confirm']>()
      .mockResolvedValueOnce(false)
      .mockResolvedValue(true);
    render(
      <Harness
        service={browser}
        mutationService={mutation}
        workspacePath={WORKSPACE}
        active
        confirmPort={{ confirm }}
      />,
    );
    await screen.findByTestId('detail-slug');
    fireEvent.click(screen.getByTestId('select-content-truth-source'));
    await waitFor(() => expect(screen.getByTestId('detail-slug')).toHaveTextContent('content-truth-source'));

    fireEvent.click(screen.getByTestId('delete-selected'));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(deleteSpy).not.toHaveBeenCalled();
    expect(screen.getByTestId('page-total')).toHaveTextContent('9');

    runtime.injectError('memory.delete', new AppError('NETWORK_ERROR', 'temporary delete failure'));
    fireEvent.click(screen.getByTestId('delete-selected'));
    expect(await screen.findByTestId('mutation-error')).toHaveTextContent('temporary delete failure');
    expect(screen.getByTestId('mutation-retry')).toHaveTextContent('true');
    const firstInput = deleteSpy.mock.calls[0]?.[0];

    runtime.clearError('memory.delete');
    fireEvent.click(screen.getByTestId('retry-mutation'));
    await waitFor(() => expect(screen.getByTestId('page-total')).toHaveTextContent('8'));
    expect(screen.getByTestId('item-ids')).not.toHaveTextContent('memory:content-truth-source');
    expect(deleteSpy).toHaveBeenCalledTimes(2);
    expect(deleteSpy.mock.calls[1]?.[0]).toEqual(firstInput);
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it('rechecks catalog and entry revisions after an asynchronous delete confirmation', async () => {
    const runtime = immediateRuntime();
    const store = new MockMemoryStore();
    const browser = new MockMemoryBrowserService(runtime, store);
    const mutation = new MockMemoryMutationService(runtime, store);
    const remove = vi.spyOn(mutation, 'delete');
    let resolveConfirm: ((value: boolean) => void) | null = null;
    const confirm = vi.fn<ConfirmPort['confirm']>(() => new Promise<boolean>((resolve) => {
      resolveConfirm = resolve;
    }));
    render(
      <Harness
        service={browser}
        mutationService={mutation}
        workspacePath={WORKSPACE}
        active
        confirmPort={{ confirm }}
      />,
    );
    await screen.findByTestId('detail-slug');
    fireEvent.click(screen.getByTestId('select-content-truth-source'));
    await waitFor(() => expect(screen.getByTestId('detail-slug')).toHaveTextContent('content-truth-source'));
    fireEvent.click(screen.getByTestId('delete-selected'));
    await waitFor(() => expect(confirm).toHaveBeenCalledOnce());

    await act(async () => {
      await mutation.create(createMemoryCreateInput(WORKSPACE, 1, CREATE_DRAFT));
    });
    fireEvent.click(screen.getByTestId('refresh'));
    await waitFor(() => expect(screen.getByTestId('page-total')).toHaveTextContent('10'));
    await act(async () => resolveConfirm?.(true));

    expect(await screen.findByTestId('mutation-error')).toHaveTextContent('状态已变化');
    expect(remove).not.toHaveBeenCalled();
    expect(screen.getByTestId('mutation-retry')).toHaveTextContent('false');
  });

  it('does not retain retry metadata for validation and not-found failures', async () => {
    const runtime = immediateRuntime();
    const store = new MockMemoryStore();
    const browser = new MockMemoryBrowserService(runtime, store);
    const mutation = new MockMemoryMutationService(runtime, store);
    render(
      <Harness
        service={browser}
        mutationService={mutation}
        workspacePath={WORKSPACE}
        active
      />,
    );
    await screen.findByTestId('detail-slug');
    fireEvent.click(screen.getByTestId('open-first-relation'));
    await waitFor(() => expect(screen.getByTestId('detail-review')).toHaveTextContent('unreviewed'));

    runtime.injectError('memory.accept', new AppError('NOT_FOUND', 'accept target disappeared'));
    fireEvent.click(screen.getByTestId('accept-selected'));
    expect(await screen.findByTestId('mutation-error')).toHaveTextContent('accept target disappeared');
    expect(screen.getByTestId('mutation-retry')).toHaveTextContent('false');
    expect(screen.getByTestId('mutation-action')).toHaveTextContent('accept');
    fireEvent.click(screen.getByTestId('clear-mutation'));
    expect(screen.queryByTestId('mutation-error')).not.toBeInTheDocument();
    expect(screen.getByTestId('mutation-action')).toHaveTextContent('none');
  });

  it('clears a pending mutation and ignores its late completion after service replacement', async () => {
    const oldStore = new MockMemoryStore();
    const oldBrowser = new MockMemoryBrowserService(immediateRuntime(), oldStore);
    const oldMutationRuntime = new DeferredRuntime();
    const oldMutation = new MockMemoryMutationService(oldMutationRuntime, oldStore);
    const nextStore = new MockMemoryStore(createEmptyMemoryFixtures);
    const nextRuntime = immediateRuntime();
    const nextBrowser = new MockMemoryBrowserService(nextRuntime, nextStore);
    const nextMutation = new MockMemoryMutationService(nextRuntime, nextStore);
    const view = render(
      <Harness
        service={oldBrowser}
        mutationService={oldMutation}
        workspacePath={WORKSPACE}
        active
      />,
    );
    await screen.findByTestId('detail-slug');
    const initialDraftResetVersion = Number(screen.getByTestId('draft-reset-version').textContent);
    fireEvent.click(screen.getByTestId('create-memory'));
    await waitFor(() => expect(oldMutationRuntime.pendingCount()).toBe(1));
    expect(screen.getByTestId('mutation-pending')).toHaveTextContent('create');

    view.rerender(
      <Harness
        service={nextBrowser}
        mutationService={nextMutation}
        workspacePath={WORKSPACE}
        active
      />,
    );
    expect(await screen.findByTestId('page-total')).toHaveTextContent('0');
    expect(screen.getByTestId('mutation-pending')).toHaveTextContent('none');
    expect(Number(screen.getByTestId('draft-reset-version').textContent)).toBeGreaterThan(
      initialDraftResetVersion,
    );

    await act(async () => oldMutationRuntime.resolveNext());
    expect(screen.queryByTestId('mutation-success')).not.toBeInTheDocument();
    expect(screen.queryByTestId('mutation-error')).not.toBeInTheDocument();
    expect(screen.getByTestId('page-total')).toHaveTextContent('0');
  });
});

function Harness({
  service,
  mutationService = UNUSED_MUTATION_SERVICE,
  workspacePath,
  active,
  confirmPort = DEFAULT_CONFIRM_PORT,
}: {
  service: MemoryBrowserService;
  mutationService?: MemoryMutationService;
  workspacePath: string | null;
  active: boolean;
  confirmPort?: ConfirmPort;
}) {
  const state = useMemoryBrowserState(
    service,
    mutationService,
    workspacePath,
    active,
    confirmPort,
  );
  return (
    <div>
      <input
        data-testid="query"
        value={state.draftQuery}
        onChange={(event) => state.setDraftQuery(event.target.value)}
      />
      <button type="button" data-testid="submit-search" onClick={() => void state.submitSearch()} />
      <button type="button" data-testid="scope-project" onClick={() => void state.selectScopeFilter('project')} />
      <button type="button" data-testid="type-reference" onClick={() => void state.selectTypeFilter('reference')} />
      <button type="button" data-testid="clear-all" onClick={() => void state.clearAll()} />
      <button type="button" data-testid="refresh" onClick={() => void state.refresh()} />
      <button type="button" data-testid="load-more" onClick={() => void state.loadMore()} />
      <button type="button" data-testid="retry-browse" onClick={() => void state.retryBrowse()} />
      <button type="button" data-testid="retry-detail" onClick={() => void state.retryDetail()} />
      <button type="button" data-testid="create-memory" onClick={() => void state.createMemory(CREATE_DRAFT)} />
      <button
        type="button"
        data-testid="update-selected"
        onClick={() => {
          if (state.detail) void state.updateMemory(state.detail.id, editableDraftFor(state.detail));
        }}
      />
      <button
        type="button"
        data-testid="accept-selected"
        onClick={() => {
          if (state.detail) void state.acceptMemory(state.detail.id);
        }}
      />
      <button
        type="button"
        data-testid="delete-selected"
        onClick={() => {
          if (state.detail) void state.deleteMemory(state.detail.id);
        }}
      />
      <button type="button" data-testid="retry-mutation" onClick={() => void state.retryMutation()} />
      <button type="button" data-testid="clear-mutation" onClick={state.clearMutationFeedback} />
      <button
        type="button"
        data-testid="select-mock-first-memory-browser"
        onClick={() => void state.selectMemory('memory:mock-first-memory-browser')}
      />
      <button
        type="button"
        data-testid="select-content-truth-source"
        onClick={() => void state.selectMemory('memory:content-truth-source')}
      />
      <button
        type="button"
        data-testid="open-first-relation"
        onClick={() => {
          if (state.detail?.relations[0]) void state.openRelation(state.detail.relations[0]);
        }}
      />
      <span data-testid="committed-query">{state.committedQuery || 'none'}</span>
      <span data-testid="page-total">{state.page?.total ?? 'none'}</span>
      <span data-testid="item-count">{state.page?.items.length ?? 0}</span>
      <span data-testid="item-ids">{state.page?.items.map((item) => item.memory.id).join(',') ?? 'none'}</span>
      <span data-testid="next-cursor">{state.page?.nextCursor ?? 'none'}</span>
      <span data-testid="selected-id">{state.selectedMemoryId ?? 'none'}</span>
      <span data-testid="loading-more">{String(state.loadingMore)}</span>
      <span data-testid="browse-retry">{String(state.browseRetryAvailable)}</span>
      <span data-testid="detail-retry">{state.detailRetryMemoryId ?? 'none'}</span>
      <span data-testid="mutation-pending">{state.mutationPending ?? 'none'}</span>
      <span data-testid="mutation-target">{state.mutationTargetId ?? 'none'}</span>
      <span data-testid="mutation-action">{state.mutationErrorAction ?? 'none'}</span>
      <span data-testid="mutation-retry">{String(state.mutationRetryAvailable)}</span>
      <span data-testid="draft-reset-version">{state.draftResetVersion}</span>
      {state.detail ? <span data-testid="detail-slug">{state.detail.slug}</span> : null}
      {state.detail ? <span data-testid="detail-description">{state.detail.description}</span> : null}
      {state.detail ? <span data-testid="detail-revision">{state.detail.revision}</span> : null}
      {state.detail ? <span data-testid="detail-review">{state.detail.reviewStatus}</span> : null}
      {state.error ? <span data-testid="browse-error">{state.error}</span> : null}
      {state.showingRetainedData ? <span data-testid="retained">true</span> : null}
      {state.detailError ? <span data-testid="detail-error">{state.detailError}</span> : null}
      {state.mutationError ? <span data-testid="mutation-error">{state.mutationError}</span> : null}
      {state.successMessage ? <span data-testid="mutation-success">{state.successMessage}</span> : null}
    </div>
  );
}

function editableDraftFor(memory: MemoryDetail): MemoryEditableDraft {
  return {
    description: `${memory.description} Updated by hook.`,
    body: `${memory.body}\nUpdated by hook.`,
    confidence: memory.confidence,
    sourceQuote: memory.sourceQuote,
    reasoning: memory.reasoning,
    aliases: [...memory.aliases, 'hook updated'],
    relations: memory.relations.map((relation) => ({
      kind: relation.kind,
      targetSlug: relation.targetSlug,
    })),
  };
}

function immediateRuntime(): ScenarioRuntime {
  const runtime = new ScenarioRuntime();
  vi.spyOn(runtime, 'delay').mockResolvedValue();
  return runtime;
}

function createLargeFixture(): MemoryDetail[] {
  const template = createMemoryFixtures().find((memory) => memory.id === 'memory:content-truth-source')!;
  return Array.from({ length: 25 }, (_, index) => {
    const position = index + 1;
    return cloneMemoryDetail({
      ...template,
      id: `memory:item-${String(position).padStart(2, '0')}`,
      slug: `item-${String(position).padStart(2, '0')}`,
      description: `Deterministic paginated Memory fixture ${position}.`,
      aliases: [`fixture ${position}`],
      relations: [],
      relationCounts: { supersedes: 0, conflictsWith: 0 },
      createdAt: new Date(Date.UTC(2026, 6, 20, position)).toISOString(),
      updatedAt: new Date(Date.UTC(2026, 6, 21, position)).toISOString(),
    });
  });
}

class DeferredRuntime implements ScenarioRuntimeLike {
  private readonly pending: Array<{
    resolve: () => void;
    reject: (reason: unknown) => void;
  }> = [];
  private readonly events: string[] = [];
  private id = 0;

  now(): number { return new Date('2026-07-22T00:00:00.000Z').getTime(); }
  isoNow(): string { return '2026-07-22T00:00:00.000Z'; }
  nextId(prefix: string): string { this.id += 1; return `${prefix}-${this.id}`; }
  delay(): Promise<void> {
    return new Promise((resolve, reject) => this.pending.push({ resolve, reject }));
  }
  reset(): void {}
  step(): void {}
  injectError(): void {}
  clearError(): void {}
  maybeThrow(): void {}
  logEvent(event: string): void { this.events.push(event); }
  getEvents(): readonly string[] { return [...this.events]; }
  pendingCount(): number { return this.pending.length; }
  resolveNext(): void { this.pending.shift()?.resolve(); }
  rejectNext(reason: unknown): void { this.pending.shift()?.reject(reason); }
}
