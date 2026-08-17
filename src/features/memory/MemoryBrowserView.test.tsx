import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { MemoryBrowsePage, MemoryDetail } from '../../domain/memory';
import { cloneMemorySummary } from '../../domain/memory';
import { createMemoryFixtures } from '../../mocks/fixtures/memoryFixtures';
import { I18nProvider } from '../../i18n';
import { MemoryBrowserView } from './MemoryBrowserView';
import type { MemoryBrowserState } from './useMemoryBrowserState';

const WORKSPACE = '/mock/workspace';

describe('MemoryBrowserView', () => {
  it('renders mutation controls, review state, evidence, aliases, and distinct relationships', () => {
    const state = createState();
    render(<MemoryBrowserView state={state} />);

    expect(screen.getByRole('heading', { name: 'Memory' })).toBeInTheDocument();
    expect(screen.queryByText('只读')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '新建' })).toBeEnabled();
    const listbox = screen.getByRole('listbox', { name: 'Memory 条目' });
    expect(listbox).toBeInTheDocument();
    expect(within(listbox).getAllByRole('option')).toHaveLength(2);
    expect(screen.getByRole('heading', { name: 'mock-first-memory-browser' })).toBeInTheDocument();
    expect(screen.getByText('Feature UI -> Feature Hook/Controller -> API Interface -> Mock/Tauri Adapter.')).toBeInTheDocument();
    expect(screen.getByText('y01 memory browser')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '打开关系 untyped-memory-draft' })).toBeInTheDocument();
    expect(screen.getByText('取代 · 1')).toBeInTheDocument();
    expect(screen.getByText('冲突 · 0')).toBeInTheDocument();
    expect(screen.getAllByText('已审核').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: '编辑' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '删除' })).toBeEnabled();
    expect(screen.getByTestId('memory-list-scroll-pane')).toHaveClass('min-h-0', 'overflow-y-auto');
    expect(screen.getByTestId('memory-detail-scroll-pane')).toHaveClass('min-w-0', 'overflow-y-auto');
    expect(screen.queryByRole('button', { name: '接受' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /解决冲突/ })).not.toBeInTheDocument();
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

  it('keeps a failed create draft, authors conflicts, closes with Escape, and restores focus', async () => {
    const state = createState({ createMemory: vi.fn(async () => false) });
    render(<MemoryBrowserView state={state} />);
    const opener = screen.getByRole('button', { name: '新建' });
    fireEvent.click(opener);

    const dialog = screen.getByRole('dialog', { name: '新建 Memory' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    const slug = within(dialog).getByRole('textbox', { name: '标识' });
    expect(slug).toHaveFocus();
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }));
    expect(state.createMemory).not.toHaveBeenCalled();
    expect(within(dialog).getByText('请输入有效标识。')).toBeInTheDocument();
    expect(within(dialog).getByText('请输入摘要。')).toBeInTheDocument();
    expect(within(dialog).getByText('请输入正文。')).toBeInTheDocument();
    fireEvent.change(slug, { target: { value: 'component-created-memory' } });
    fireEvent.change(within(dialog).getByRole('textbox', { name: '摘要' }), {
      target: { value: 'Created from the Memory dialog.' },
    });
    fireEvent.change(within(dialog).getByRole('textbox', { name: '正文' }), {
      target: { value: 'The authored draft stays local until accepted.' },
    });
    fireEvent.change(within(dialog).getByRole('textbox', { name: '别名' }), {
      target: { value: 'component draft\nmutation surface' },
    });
    const scope = within(dialog).getByRole('combobox', { name: '范围' });
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /chinese-search-notes/ }));
    fireEvent.change(scope, { target: { value: 'global' } });
    expect(within(dialog).queryByRole('checkbox', { name: /chinese-search-notes/ })).not.toBeInTheDocument();
    fireEvent.change(scope, { target: { value: 'project' } });
    const conflict = within(dialog).getByRole('checkbox', { name: /chinese-search-notes/ });
    expect(conflict).not.toBeChecked();
    fireEvent.click(conflict);
    expect(within(dialog).getByRole('combobox', { name: '类型' })).not.toHaveTextContent('每日记录');

    const close = within(dialog).getByRole('button', { name: '关闭 Memory 编辑器' });
    const save = within(dialog).getByRole('button', { name: '保存' });
    save.focus();
    fireEvent.keyDown(save, { key: 'Tab' });
    expect(close).toHaveFocus();
    fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
    expect(save).toHaveFocus();
    fireEvent.click(save);
    await waitFor(() => expect(state.createMemory).toHaveBeenCalledWith(expect.objectContaining({
      slug: 'component-created-memory',
      type: 'project',
      aliases: ['component draft', 'mutation surface'],
      relations: [{ kind: 'conflicts-with', targetSlug: 'chinese-search-notes' }],
    })));
    expect(screen.getByRole('dialog', { name: '新建 Memory' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '标识' })).toHaveValue('component-created-memory');

    fireEvent.keyDown(screen.getByRole('textbox', { name: '标识' }), { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: '新建 Memory' })).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
    expect(state.clearMutationFeedback).toHaveBeenCalled();
  });

  it('keeps edit identity fixed, preserves non-conflict relations, and resets drafts on service scope change', async () => {
    const updateMemory = vi.fn(async () => false);
    const state = createState({ updateMemory });
    const view = render(<MemoryBrowserView state={state} />);
    fireEvent.click(screen.getByRole('button', { name: '编辑' }));

    const dialog = screen.getByRole('dialog', { name: '编辑 Memory' });
    expect(within(dialog).getAllByText('mock-first-memory-browser')).toHaveLength(2);
    expect(within(dialog).queryByRole('textbox', { name: '标识' })).not.toBeInTheDocument();
    const description = within(dialog).getByRole('textbox', { name: '摘要' });
    expect(description).toHaveFocus();
    fireEvent.change(description, { target: { value: 'Edited Memory description.' } });
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /chinese-search-notes/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }));

    await waitFor(() => expect(updateMemory).toHaveBeenCalledWith(
      'memory:mock-first-memory-browser',
      expect.objectContaining({
        description: 'Edited Memory description.',
        relations: expect.arrayContaining([
          { kind: 'supersedes', targetSlug: 'untyped-memory-draft' },
          { kind: 'conflicts-with', targetSlug: 'chinese-search-notes' },
        ]),
      }),
    ));
    expect(screen.getByRole('dialog', { name: '编辑 Memory' })).toBeInTheDocument();

    view.rerender(<MemoryBrowserView state={createState({ draftResetVersion: 2 })} />);
    expect(screen.queryByRole('dialog', { name: '编辑 Memory' })).not.toBeInTheDocument();
  });

  it('exposes accept/delete states and exact mutation feedback without conflict-resolution semantics', () => {
    const unreviewed = fixture('memory:untyped-memory-draft');
    const state = createState({
      selectedMemoryId: unreviewed.id,
      detail: unreviewed,
    });
    const view = render(<MemoryBrowserView state={state} />);
    expect(screen.getAllByText('未审核').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: '接受' }));
    fireEvent.click(screen.getByRole('button', { name: '删除' }));
    expect(state.acceptMemory).toHaveBeenCalledWith(unreviewed.id);
    expect(state.deleteMemory).toHaveBeenCalledWith(unreviewed.id);

    const failed = createState({
      selectedMemoryId: unreviewed.id,
      detail: unreviewed,
      mutationError: 'temporary delete failure',
      mutationErrorAction: 'delete',
      mutationRetryAvailable: true,
    });
    view.rerender(<MemoryBrowserView state={failed} />);
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('temporary delete failure');
    fireEvent.click(within(alert).getByRole('button', { name: '重试删除' }));
    expect(failed.retryMutation).toHaveBeenCalledTimes(1);
    fireEvent.click(within(alert).getByRole('button', { name: '关闭 Memory 操作错误' }));
    expect(failed.clearMutationFeedback).toHaveBeenCalledTimes(1);

    view.rerender(<MemoryBrowserView state={createState({
      selectedMemoryId: unreviewed.id,
      detail: unreviewed,
      mutationPending: 'delete',
      mutationTargetId: unreviewed.id,
    })} />);
    expect(screen.getByRole('button', { name: '接受' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '编辑' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '删除' })).toBeDisabled();
    expect(screen.getByRole('searchbox', { name: '搜索 Memory' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: /解决冲突/ })).not.toBeInTheDocument();
  });

  it('renders the memory browser surface in en-US while preserving authored entries', () => {
    render(
      <I18nProvider initialLocale="en-US">
        <MemoryBrowserView state={createState()} />
      </I18nProvider>,
    );

    expect(screen.getByRole('heading', { name: 'Memory' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New' })).toBeEnabled();
    expect(screen.getByRole('searchbox', { name: 'Search Memory' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Memory scope' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Memory type' })).toBeInTheDocument();
    expect(screen.getByRole('listbox', { name: 'Memory entries' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Memory details' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeEnabled();
    expect(screen.getByRole('heading', { name: 'mock-first-memory-browser' })).toBeInTheDocument();
  });
});

function createState(overrides: Partial<MemoryBrowserState> = {}): MemoryBrowserState {
  const primary = fixture('memory:mock-first-memory-browser');
  const secondary = fixture('memory:chinese-search-notes');
  const page: MemoryBrowsePage = {
    catalogRevision: 1,
    workspacePath: WORKSPACE,
    normalizedQuery: '',
    scopeFilter: 'all',
    typeFilter: 'all',
    items: [
      { memory: cloneMemorySummary(primary), match: null },
      { memory: cloneMemorySummary(secondary), match: null },
    ],
    total: 9,
    nextCursor: '1:2',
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
    mutationPending: null,
    mutationTargetId: null,
    mutationError: null,
    mutationErrorAction: null,
    mutationRetryAvailable: false,
    successMessage: null,
    draftResetVersion: 1,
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
    createMemory: vi.fn(async () => true),
    updateMemory: vi.fn(async () => true),
    acceptMemory: vi.fn(async () => true),
    deleteMemory: vi.fn(async () => true),
    retryMutation: vi.fn(async () => true),
    clearMutationFeedback: vi.fn(),
    ...overrides,
  };
}

function emptyPage(): MemoryBrowsePage {
  return {
    catalogRevision: 1,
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
