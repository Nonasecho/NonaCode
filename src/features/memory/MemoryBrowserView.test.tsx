import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { MemoryBrowsePage, MemoryDetail } from '../../domain/memory';
import { cloneMemorySummary } from '../../domain/memory';
import { createMemoryFixtures } from '../../mocks/fixtures/memoryFixtures';
import { MemoryBrowserView } from './MemoryBrowserView';
import type { MemoryBrowserState } from './useMemoryBrowserState';

const WORKSPACE = '/mock/workspace';

describe('MemoryBrowserView', () => {
  it('renders the read-only list, evidence, aliases, and distinct relationships', () => {
    const state = createState();
    render(<MemoryBrowserView state={state} />);

    expect(screen.getByRole('heading', { name: 'Memory' })).toBeInTheDocument();
    expect(screen.getByText('只读')).toBeInTheDocument();
    const listbox = screen.getByRole('listbox', { name: 'Memory 条目' });
    expect(listbox).toBeInTheDocument();
    expect(within(listbox).getAllByRole('option')).toHaveLength(2);
    expect(screen.getByRole('heading', { name: 'mock-first-memory-browser' })).toBeInTheDocument();
    expect(screen.getByText('Feature UI -> Feature Hook/Controller -> API Interface -> Mock/Tauri Adapter.')).toBeInTheDocument();
    expect(screen.getByText('y01 memory browser')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '打开关系 untyped-memory-draft' })).toBeInTheDocument();
    expect(screen.getByText('取代 · 1')).toBeInTheDocument();
    expect(screen.getByText('冲突 · 0')).toBeInTheDocument();
    expect(screen.getByTestId('memory-list-scroll-pane')).toHaveClass('min-h-0', 'overflow-y-auto');
    expect(screen.getByTestId('memory-detail-scroll-pane')).toHaveClass('min-w-0', 'overflow-y-auto');
    expect(screen.queryByRole('button', { name: /删除|写入|接受|解决冲突/ })).not.toBeInTheDocument();
  });

  it('routes toolbar, roving selection, pagination, and relation actions through state', () => {
    const state = createState({ draftQuery: 'typed memory' });
    render(<MemoryBrowserView state={state} />);

    fireEvent.change(screen.getByRole('searchbox', { name: '搜索 Memory' }), {
      target: { value: 'source quote' },
    });
    expect(state.setDraftQuery).toHaveBeenCalledWith('source quote');
    fireEvent.submit(screen.getByRole('search'));
    expect(state.submitSearch).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByRole('combobox', { name: 'Memory 范围' }), {
      target: { value: 'project' },
    });
    expect(state.selectScopeFilter).toHaveBeenCalledWith('project');
    fireEvent.change(screen.getByRole('combobox', { name: 'Memory 类型' }), {
      target: { value: 'reference' },
    });
    expect(state.selectTypeFilter).toHaveBeenCalledWith('reference');

    fireEvent.click(screen.getByRole('button', { name: '清除' }));
    fireEvent.click(screen.getByRole('button', { name: '刷新 Memory' }));
    fireEvent.click(screen.getByRole('button', { name: '加载更多' }));
    expect(state.clearAll).toHaveBeenCalledTimes(1);
    expect(state.refresh).toHaveBeenCalledTimes(1);
    expect(state.loadMore).toHaveBeenCalledTimes(1);

    const options = within(screen.getByRole('listbox', { name: 'Memory 条目' })).getAllByRole('option');
    options[0]?.focus();
    fireEvent.keyDown(options[0]!, { key: 'ArrowDown' });
    expect(state.selectMemory).toHaveBeenCalledWith('memory:chinese-search-notes');
    expect(options[1]).toHaveFocus();
    fireEvent.keyDown(options[1]!, { key: 'Home' });
    expect(state.selectMemory).toHaveBeenLastCalledWith('memory:mock-first-memory-browser');
    expect(options[0]).toHaveFocus();
    fireEvent.keyDown(options[0]!, { key: 'End' });
    expect(state.selectMemory).toHaveBeenLastCalledWith('memory:chinese-search-notes');
    fireEvent.keyDown(options[1]!, { key: 'ArrowUp' });
    expect(state.selectMemory).toHaveBeenLastCalledWith('memory:mock-first-memory-browser');
    fireEvent.click(options[1]!);
    expect(state.selectMemory).toHaveBeenLastCalledWith('memory:chinese-search-notes');

    fireEvent.click(screen.getByRole('button', { name: '打开关系 untyped-memory-draft' }));
    expect(state.openRelation).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'supersedes',
      targetId: 'memory:untyped-memory-draft',
    }));
  });

  it('allows replacement intents during pagination while locking only conflicting actions', () => {
    const loadingMore = createState({
      draftQuery: 'new intent',
      loading: true,
      loadingMore: true,
    });
    const view = render(<MemoryBrowserView state={loadingMore} />);
    expect(screen.getByRole('button', { name: '刷新 Memory' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '搜索' })).toBeEnabled();
    expect(screen.getByRole('combobox', { name: 'Memory 范围' })).toBeEnabled();
    expect(screen.getByRole('combobox', { name: 'Memory 类型' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '清除' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '加载更多' })).toBeDisabled();

    view.rerender(<MemoryBrowserView state={createState({
      draftQuery: 'new intent',
      loading: true,
      loadingMore: false,
    })} />);
    expect(screen.getByRole('button', { name: '刷新 Memory' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '搜索' })).toBeEnabled();
    expect(screen.getByRole('combobox', { name: 'Memory 范围' })).toBeEnabled();
  });

  it('distinguishes initial loading, initial failure, empty store, and no matches', () => {
    const loading = createState({ page: null, detail: null, selectedMemoryId: null, loading: true });
    const view = render(<MemoryBrowserView state={loading} />);
    expect(screen.getByText('正在读取 Memory')).toBeInTheDocument();

    const failed = createState({
      page: null,
      detail: null,
      selectedMemoryId: null,
      loading: false,
      error: 'browse failed',
      browseRetryAvailable: true,
    });
    view.rerender(<MemoryBrowserView state={failed} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Memory 暂不可用');
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(failed.retryBrowse).toHaveBeenCalledTimes(1);

    const empty = createState({ page: emptyPage(), detail: null, selectedMemoryId: null });
    view.rerender(<MemoryBrowserView state={empty} />);
    expect(screen.getByText('当前没有 Memory')).toBeInTheDocument();

    const noMatches = createState({
      page: { ...emptyPage(), normalizedQuery: 'missing' },
      committedQuery: 'missing',
      draftQuery: 'missing',
      detail: null,
      selectedMemoryId: null,
    });
    view.rerender(<MemoryBrowserView state={noMatches} />);
    expect(screen.getByText('没有匹配的 Memory')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '清除条件' }));
    expect(noMatches.clearAll).toHaveBeenCalledTimes(1);
  });

  it('keeps retained browse data and isolates detail retry and missing relations', () => {
    const missingRelationDetail = fixture('memory:verify-boundaries-before-action');
    const retained = createState({
      error: 'refresh failed',
      showingRetainedData: true,
      browseRetryAvailable: true,
      detail: missingRelationDetail,
      selectedMemoryId: missingRelationDetail.id,
    });
    const view = render(<MemoryBrowserView state={retained} />);

    const browseAlert = screen.getByRole('alert');
    expect(browseAlert).toHaveTextContent('列表刷新失败，正在显示上次结果。refresh failed');
    fireEvent.click(within(browseAlert).getByRole('button', { name: '重试' }));
    expect(retained.retryBrowse).toHaveBeenCalledTimes(1);
    expect(screen.getByText('assume-external-actions')).toBeInTheDocument();
    expect(screen.getByText('不可用')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '打开关系 assume-external-actions' })).not.toBeInTheDocument();

    const retainedDetail = createState({
      detailError: 'detail refresh failed',
      detailRetryMemoryId: 'memory:mock-first-memory-browser',
      detailLoading: true,
    });
    view.rerender(<MemoryBrowserView state={retainedDetail} />);
    expect(screen.getByText('刷新详情')).toBeInTheDocument();
    const retainedDetailAlert = screen.getByRole('alert');
    expect(retainedDetailAlert).toHaveTextContent('详情刷新失败，正在显示上次内容。detail refresh failed');
    fireEvent.click(within(retainedDetailAlert).getByRole('button', { name: '重试' }));
    expect(retainedDetail.retryDetail).toHaveBeenCalledTimes(1);

    const detailFailed = createState({
      detail: null,
      detailError: 'detail failed',
      detailRetryMemoryId: 'memory:mock-first-memory-browser',
    });
    view.rerender(<MemoryBrowserView state={detailFailed} />);
    const detailAlert = screen.getByRole('alert');
    expect(detailAlert).toHaveTextContent('无法读取详情');
    fireEvent.click(within(detailAlert).getByRole('button', { name: '重试' }));
    expect(detailFailed.retryDetail).toHaveBeenCalledTimes(1);
  });
});

function createState(overrides: Partial<MemoryBrowserState> = {}): MemoryBrowserState {
  const primary = fixture('memory:mock-first-memory-browser');
  const secondary = fixture('memory:chinese-search-notes');
  const page: MemoryBrowsePage = {
    workspacePath: WORKSPACE,
    normalizedQuery: '',
    scopeFilter: 'all',
    typeFilter: 'all',
    items: [
      { memory: cloneMemorySummary(primary), match: null },
      { memory: cloneMemorySummary(secondary), match: null },
    ],
    total: 9,
    nextCursor: '2',
  };
  return {
    draftQuery: '',
    committedQuery: '',
    scopeFilter: 'all',
    typeFilter: 'all',
    page,
    loading: false,
    loadingMore: false,
    error: null,
    showingRetainedData: false,
    browseRetryAvailable: false,
    selectedMemoryId: primary.id,
    detail: primary,
    detailLoading: false,
    detailError: null,
    detailRetryMemoryId: null,
    setDraftQuery: vi.fn(),
    submitSearch: vi.fn(async () => true),
    selectScopeFilter: vi.fn(async () => true),
    selectTypeFilter: vi.fn(async () => true),
    clearAll: vi.fn(async () => true),
    refresh: vi.fn(async () => true),
    loadMore: vi.fn(async () => true),
    retryBrowse: vi.fn(async () => true),
    selectMemory: vi.fn(async () => true),
    openRelation: vi.fn(async () => true),
    retryDetail: vi.fn(async () => true),
    ...overrides,
  };
}

function emptyPage(): MemoryBrowsePage {
  return {
    workspacePath: WORKSPACE,
    normalizedQuery: '',
    scopeFilter: 'all',
    typeFilter: 'all',
    items: [],
    total: 0,
    nextCursor: null,
  };
}

function fixture(id: string): MemoryDetail {
  return createMemoryFixtures().find((memory) => memory.id === id)!;
}
