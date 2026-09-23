import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ClawHubState } from '../../shared/clawHubState';
import {
  createClawHubTestBrowseResult,
  createClawHubTestStores,
  findClawHubTestEntry,
} from '../../test/clawHubTestUtils';
import { ClawHubView } from './ClawHubView';

const stores = createClawHubTestStores();
const browse = createClawHubTestBrowseResult(stores);

describe('ClawHubView', () => {
  it('renders typed catalog/detail fields and routes accessible controls', () => {
    const current = state();
    const view = render(<ClawHubView state={current} />);
    expect(screen.getByRole('heading', { name: 'ClawHub' })).toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: '搜索 ClawHub' })).toHaveAttribute('maxlength', '200');
    expect(screen.getByRole('combobox', { name: 'ClawHub 排序' })).toHaveValue('relevance');
    expect(screen.getByRole('listbox', { name: 'ClawHub 条目' })).toBeInTheDocument();
		expect(screen.getAllByText(/名称冲突/).length).toBeGreaterThan(0);
    expect(screen.getByTestId('clawhub-markdown-source')).toHaveTextContent('# Change Review');
    expect(screen.getByRole('button', { name: '记录并替换' })).toBeEnabled();
    expect(screen.getByTestId('clawhub-list-scroll-pane')).toHaveClass('overflow-x-hidden');
    expect(screen.getByTestId('clawhub-detail-scroll-pane')).toHaveClass('overflow-x-hidden');

    fireEvent.change(screen.getByRole('searchbox', { name: '搜索 ClawHub' }), { target: { value: 'context' } });
    expect(current.setDraftQuery).toHaveBeenCalledWith('context');
    fireEvent.submit(screen.getByRole('search'));
    expect(current.submitSearch).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByRole('combobox', { name: 'ClawHub 排序' }), { target: { value: 'downloads' } });
    expect(current.setSort).toHaveBeenCalledWith('downloads');
    fireEvent.change(screen.getByRole('combobox', { name: 'ClawHub 目标版本' }), { target: { value: '2.1.0' } });
    expect(current.setTargetVersion).toHaveBeenCalledWith('2.1.0');
    fireEvent.change(screen.getByRole('combobox', { name: 'ClawHub 冲突策略' }), { target: { value: 'overwrite' } });
    expect(current.setConflictPolicy).toHaveBeenCalledWith('overwrite');
    fireEvent.click(screen.getByRole('button', { name: '记录并替换' }));
    expect(current.mutateSelected).toHaveBeenCalledTimes(1);

    const first = document.querySelector<HTMLButtonElement>('[data-clawhub-entry-id="clawhub.change-review"]');
    first?.focus();
    fireEvent.keyDown(first as HTMLButtonElement, { key: 'ArrowDown' });
    expect(current.selectEntry).toHaveBeenCalledWith('clawhub.dependency-ledger');

    view.rerender(<ClawHubView state={state({ conflictPolicy: 'overwrite' })} />);
    expect(screen.getByRole('button', { name: '确认并替换' })).toBeEnabled();
  });

  it('distinguishes loading, unavailable, empty, no-match, and retained errors', () => {
    const view = render(<ClawHubView state={state({ result: null, selectedEntry: null, selectedEntryId: null, loading: true })} />);
    expect(screen.getByText('正在读取 ClawHub')).toBeInTheDocument();

    const unavailable = state({ result: null, selectedEntry: null, selectedEntryId: null, browseError: 'load failed' });
    view.rerender(<ClawHubView state={unavailable} />);
    expect(screen.getByText('ClawHub 暂不可用')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(unavailable.refresh).toHaveBeenCalled();

    view.rerender(<ClawHubView state={state({
      result: { ...browse, entries: [], total: 0 },
      selectedEntry: null,
      selectedEntryId: null,
      detail: { data: null, loading: false, error: null, showingRetainedData: false },
    })} />);
    expect(screen.getByText('ClawHub 目录为空')).toBeInTheDocument();

    const noMatch = state({
      result: { ...browse, normalizedQuery: 'missing', entries: [], total: 0 },
      committedQuery: 'missing',
      selectedEntry: null,
      selectedEntryId: null,
      detail: { data: null, loading: false, error: null, showingRetainedData: false },
    });
    view.rerender(<ClawHubView state={noMatch} />);
    expect(screen.getByText('没有匹配条目')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '清除搜索' }));
    expect(noMatch.clearSearch).toHaveBeenCalled();

    const retained = state({ browseError: 'refresh failed', showingRetainedData: true });
    view.rerender(<ClawHubView state={retained} />);
    expect(screen.getByRole('alert')).toHaveTextContent('正在显示上次结果');
  });

  it('shows a visible notice when the bounded catalog page is truncated', () => {
    const view = render(<ClawHubView state={state()} />);
    expect(screen.queryByTestId('clawhub-catalog-truncated')).toBeNull();

    view.rerender(<ClawHubView state={state({
      result: { ...browse, hasMore: true },
    })} />);
    const notice = screen.getByTestId('clawhub-catalog-truncated');
    expect(notice).toHaveAttribute('role', 'status');
    expect(notice).toHaveTextContent('目录已截断');
    expect(notice).toHaveTextContent('仅加载了前一部分条目');
  });

  it('renders pending/failure retry, protected conflict, and long contained content', () => {
    const failed = state({
      targetOperations: {
        'clawhub.change-review': {
          pendingAction: null,
          failedAction: 'install',
          error: 'replace failed',
          retryAvailable: true,
        },
      },
      successMessage: '已记录模拟备份结果',
      detail: {
        ...state().detail,
        error: 'detail failed',
        showingRetainedData: true,
      },
    });
    const view = render(<ClawHubView state={failed} />);
    const operationAlert = screen.getAllByRole('alert')
      .find((alert) => alert.textContent?.includes('replace failed'));
    expect(operationAlert).toBeDefined();
    expect(screen.getAllByRole('alert').some((alert) => alert.textContent?.includes('上次内容'))).toBe(true);
    fireEvent.click(within(operationAlert as HTMLElement).getByRole('button', { name: '重试' }));
    expect(failed.retryMutation).toHaveBeenCalledWith('clawhub.change-review');

    const protectedEntry = findClawHubTestEntry(browse, 'clawhub.long-context-atlas');
    const protectedDetail = stores.clawHub.loadDetail({
      entryId: protectedEntry.id,
      expectedCatalogRevision: browse.catalogRevision,
    });
    view.rerender(<ClawHubView state={state({
      selectedEntryId: protectedEntry.id,
      selectedEntry: protectedEntry,
      targetVersion: protectedEntry.latestVersion,
      detail: { data: protectedDetail, loading: false, error: null, showingRetainedData: false },
    })} />);
    expect(screen.getByRole('button', { name: '受保护' })).toBeDisabled();
    expect(screen.getByTestId('clawhub-markdown-source')).toHaveClass('overflow-auto', 'whitespace-pre-wrap');
    expect(screen.getByText(protectedDetail.description)).toHaveClass('break-words');
  });
});

function state(overrides: Partial<ClawHubState> = {}): ClawHubState {
  const selectedEntry = findClawHubTestEntry(browse, 'clawhub.change-review');
  const detail = stores.clawHub.loadDetail({
    entryId: selectedEntry.id,
    expectedCatalogRevision: browse.catalogRevision,
  });
  return {
    result: browse,
    draftQuery: '',
    committedQuery: '',
    sort: 'relevance',
    selectedEntryId: selectedEntry.id,
    selectedEntry,
    detail: { data: detail, loading: false, error: null, showingRetainedData: false },
    targetVersion: selectedEntry.latestVersion,
    conflictPolicy: 'backup',
    loading: false,
    browseError: null,
    showingRetainedData: false,
    targetOperations: {},
    successMessage: null,
    libraryMutationVersion: 0,
    setDraftQuery: vi.fn(),
    submitSearch: vi.fn().mockResolvedValue(true),
    clearSearch: vi.fn().mockResolvedValue(true),
    setSort: vi.fn().mockResolvedValue(true),
    selectEntry: vi.fn(),
    setTargetVersion: vi.fn(),
    setConflictPolicy: vi.fn(),
    refresh: vi.fn().mockResolvedValue(true),
    retryDetail: vi.fn().mockResolvedValue(true),
    mutateSelected: vi.fn().mockResolvedValue(true),
    retryMutation: vi.fn().mockResolvedValue(true),
    ...overrides,
  };
}
