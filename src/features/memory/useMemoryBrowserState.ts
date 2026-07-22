import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MemoryBrowserService } from '../../contracts/MemoryBrowserService';
import type {
  MemoryBrowseInput,
  MemoryBrowsePage,
  MemoryDetail,
  MemoryRelation,
  MemoryScopeFilter,
  MemoryTypeFilter,
} from '../../domain/memory';
import {
  createMemoryBrowseInput,
  createMemoryReadInput,
  mergeMemoryBrowsePages,
  normalizeMemoryQuery,
} from '../../domain/memory';
import { MemoryBrowserController } from './MemoryBrowserController';

interface MemoryBrowseRetry {
  input: MemoryBrowseInput;
  append: boolean;
}

export interface MemoryBrowserState {
  draftQuery: string;
  committedQuery: string;
  scopeFilter: MemoryScopeFilter;
  typeFilter: MemoryTypeFilter;
  page: MemoryBrowsePage | null;
  loading: boolean;
  loadingMore: boolean;
  error: string | null;
  showingRetainedData: boolean;
  browseRetryAvailable: boolean;
  selectedMemoryId: string | null;
  detail: MemoryDetail | null;
  detailLoading: boolean;
  detailError: string | null;
  detailRetryMemoryId: string | null;
  setDraftQuery: (value: string) => void;
  submitSearch: () => Promise<boolean>;
  selectScopeFilter: (value: MemoryScopeFilter) => Promise<boolean>;
  selectTypeFilter: (value: MemoryTypeFilter) => Promise<boolean>;
  clearAll: () => Promise<boolean>;
  refresh: () => Promise<boolean>;
  loadMore: () => Promise<boolean>;
  retryBrowse: () => Promise<boolean>;
  selectMemory: (memoryId: string) => Promise<boolean>;
  openRelation: (relation: MemoryRelation) => Promise<boolean>;
  retryDetail: () => Promise<boolean>;
}

export function useMemoryBrowserState(
  service: MemoryBrowserService,
  workspacePath: string | null,
  active: boolean,
): MemoryBrowserState {
  const controller = useMemo(() => new MemoryBrowserController(service), [service]);
  const [draftQuery, setDraftQueryState] = useState('');
  const [committedQuery, setCommittedQuery] = useState('');
  const [scopeFilter, setScopeFilter] = useState<MemoryScopeFilter>('all');
  const [typeFilter, setTypeFilter] = useState<MemoryTypeFilter>('all');
  const [page, setPage] = useState<MemoryBrowsePage | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showingRetainedData, setShowingRetainedData] = useState(false);
  const [browseRetryAvailable, setBrowseRetryAvailable] = useState(false);
  const [selectedMemoryId, setSelectedMemoryId] = useState<string | null>(null);
  const [detail, setDetail] = useState<MemoryDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailRetryMemoryId, setDetailRetryMemoryId] = useState<string | null>(null);

  const activeRef = useRef(active);
  const workspacePathRef = useRef(workspacePath);
  const serviceEpochRef = useRef(0);
  const browseTokenRef = useRef<symbol | null>(null);
  const readTokenRef = useRef<symbol | null>(null);
  const draftQueryRef = useRef('');
  const committedQueryRef = useRef('');
  const scopeFilterRef = useRef<MemoryScopeFilter>('all');
  const typeFilterRef = useRef<MemoryTypeFilter>('all');
  const pageRef = useRef<MemoryBrowsePage | null>(null);
  const selectedMemoryIdRef = useRef<string | null>(null);
  const detailRef = useRef<MemoryDetail | null>(null);
  const browseRetryRef = useRef<MemoryBrowseRetry | null>(null);
  const detailRetryMemoryIdRef = useRef<string | null>(null);

  activeRef.current = active;
  workspacePathRef.current = workspacePath;

  const applyPage = useCallback((next: MemoryBrowsePage | null) => {
    pageRef.current = next;
    setPage(next);
  }, []);

  const applyDetail = useCallback((next: MemoryDetail | null) => {
    detailRef.current = next;
    setDetail(next);
  }, []);

  const applySelection = useCallback((memoryId: string | null) => {
    selectedMemoryIdRef.current = memoryId;
    setSelectedMemoryId(memoryId);
  }, []);

  const setDraftQuery = useCallback((value: string) => {
    draftQueryRef.current = value;
    setDraftQueryState(value);
  }, []);

  const runRead = useCallback(async (memoryId: string): Promise<boolean> => {
    const currentWorkspace = workspacePathRef.current;
    if (!activeRef.current || !currentWorkspace) return false;
    const input = createMemoryReadInput(currentWorkspace, memoryId);
    const serviceEpoch = serviceEpochRef.current;
    const token = Symbol('memory-read');
    readTokenRef.current = token;
    applySelection(memoryId);
    if (detailRef.current?.id !== memoryId) applyDetail(null);
    detailRetryMemoryIdRef.current = null;
    setDetailRetryMemoryId(null);
    setDetailError(null);
    setDetailLoading(true);
    try {
      const next = await controller.read(input);
      if (!next
        || readTokenRef.current !== token
        || serviceEpochRef.current !== serviceEpoch
        || workspacePathRef.current !== currentWorkspace
        || !activeRef.current
        || selectedMemoryIdRef.current !== memoryId) return false;
      applyDetail(next);
      return true;
    } catch (cause) {
      if (readTokenRef.current === token
        && serviceEpochRef.current === serviceEpoch
        && workspacePathRef.current === currentWorkspace
        && activeRef.current
        && selectedMemoryIdRef.current === memoryId) {
        detailRetryMemoryIdRef.current = memoryId;
        setDetailRetryMemoryId(memoryId);
        setDetailError(String(cause));
      }
      return false;
    } finally {
      if (readTokenRef.current === token) {
        readTokenRef.current = null;
        setDetailLoading(false);
      }
    }
  }, [applyDetail, applySelection, controller]);

  const runBrowse = useCallback(async (
    input: MemoryBrowseInput,
    append: boolean,
  ): Promise<boolean> => {
    const currentWorkspace = workspacePathRef.current;
    if (!activeRef.current || !currentWorkspace || input.workspacePath !== currentWorkspace) return false;
    const serviceEpoch = serviceEpochRef.current;
    const token = Symbol('memory-browse');
    browseTokenRef.current = token;
    readTokenRef.current = null;
    setDetailLoading(false);
    setLoading(true);
    setLoadingMore(append);
    setError(null);
    setShowingRetainedData(false);
    browseRetryRef.current = null;
    setBrowseRetryAvailable(false);
    try {
      const result = await controller.browse(input);
      if (!result
        || browseTokenRef.current !== token
        || serviceEpochRef.current !== serviceEpoch
        || workspacePathRef.current !== currentWorkspace
        || !activeRef.current) return false;
      const next = append && pageRef.current
        ? mergeMemoryBrowsePages(pageRef.current, result)
        : result;
      applyPage(next);
      const currentSelection = selectedMemoryIdRef.current;
      const nextSelection = currentSelection
        && next.items.some((item) => item.memory.id === currentSelection)
        ? currentSelection
        : (next.items[0]?.memory.id ?? null);
      applySelection(nextSelection);
      if (nextSelection === null) {
        applyDetail(null);
        setDetailError(null);
        detailRetryMemoryIdRef.current = null;
        setDetailRetryMemoryId(null);
      } else if (!append || detailRef.current?.id !== nextSelection) {
        void runRead(nextSelection);
      }
      return true;
    } catch (cause) {
      if (browseTokenRef.current === token
        && serviceEpochRef.current === serviceEpoch
        && workspacePathRef.current === currentWorkspace
        && activeRef.current) {
        browseRetryRef.current = { input: { ...input }, append };
        setBrowseRetryAvailable(true);
        setError(String(cause));
        setShowingRetainedData(pageRef.current !== null);
      }
      return false;
    } finally {
      if (browseTokenRef.current === token) {
        browseTokenRef.current = null;
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, [applyDetail, applyPage, applySelection, controller, runRead]);

  const runFirstPage = useCallback((
    query: string,
    nextScopeFilter: MemoryScopeFilter,
    nextTypeFilter: MemoryTypeFilter,
  ) => {
    const currentWorkspace = workspacePathRef.current;
    return currentWorkspace
      ? runBrowse(createMemoryBrowseInput(
        currentWorkspace,
        query,
        nextScopeFilter,
        nextTypeFilter,
      ), false)
      : Promise.resolve(false);
  }, [runBrowse]);

  const refresh = useCallback(() => runFirstPage(
    committedQueryRef.current,
    scopeFilterRef.current,
    typeFilterRef.current,
  ), [runFirstPage]);

  const submitSearch = useCallback(() => {
    const query = normalizeMemoryQuery(draftQueryRef.current);
    committedQueryRef.current = query;
    setCommittedQuery(query);
    return runFirstPage(query, scopeFilterRef.current, typeFilterRef.current);
  }, [runFirstPage]);

  const selectScopeFilter = useCallback((value: MemoryScopeFilter) => {
    scopeFilterRef.current = value;
    setScopeFilter(value);
    return runFirstPage(committedQueryRef.current, value, typeFilterRef.current);
  }, [runFirstPage]);

  const selectTypeFilter = useCallback((value: MemoryTypeFilter) => {
    typeFilterRef.current = value;
    setTypeFilter(value);
    return runFirstPage(committedQueryRef.current, scopeFilterRef.current, value);
  }, [runFirstPage]);

  const clearAll = useCallback(() => {
    draftQueryRef.current = '';
    committedQueryRef.current = '';
    scopeFilterRef.current = 'all';
    typeFilterRef.current = 'all';
    setDraftQueryState('');
    setCommittedQuery('');
    setScopeFilter('all');
    setTypeFilter('all');
    return runFirstPage('', 'all', 'all');
  }, [runFirstPage]);

  const loadMore = useCallback(() => {
    const currentWorkspace = workspacePathRef.current;
    const currentPage = pageRef.current;
    if (!currentWorkspace || !currentPage?.nextCursor || browseTokenRef.current) {
      return Promise.resolve(false);
    }
    return runBrowse(createMemoryBrowseInput(
      currentWorkspace,
      committedQueryRef.current,
      scopeFilterRef.current,
      typeFilterRef.current,
      currentPage.nextCursor,
    ), true);
  }, [runBrowse]);

  const retryBrowse = useCallback(() => {
    const retry = browseRetryRef.current;
    return retry ? runBrowse({ ...retry.input }, retry.append) : Promise.resolve(false);
  }, [runBrowse]);

  const selectMemory = useCallback((memoryId: string) => runRead(memoryId), [runRead]);

  const openRelation = useCallback((relation: MemoryRelation) => (
    relation.availability === 'available' && relation.targetId
      ? runRead(relation.targetId)
      : Promise.resolve(false)
  ), [runRead]);

  const retryDetail = useCallback(() => {
    const memoryId = detailRetryMemoryIdRef.current;
    return memoryId ? runRead(memoryId) : Promise.resolve(false);
  }, [runRead]);

  useEffect(() => {
    serviceEpochRef.current += 1;
    controller.cancelAll();
    controller.setActiveWorkspacePath(workspacePath);
    browseTokenRef.current = null;
    readTokenRef.current = null;
    draftQueryRef.current = '';
    committedQueryRef.current = '';
    scopeFilterRef.current = 'all';
    typeFilterRef.current = 'all';
    pageRef.current = null;
    selectedMemoryIdRef.current = null;
    detailRef.current = null;
    browseRetryRef.current = null;
    detailRetryMemoryIdRef.current = null;
    setDraftQueryState('');
    setCommittedQuery('');
    setScopeFilter('all');
    setTypeFilter('all');
    setPage(null);
    setLoading(false);
    setLoadingMore(false);
    setError(null);
    setShowingRetainedData(false);
    setBrowseRetryAvailable(false);
    setSelectedMemoryId(null);
    setDetail(null);
    setDetailLoading(false);
    setDetailError(null);
    setDetailRetryMemoryId(null);
    return () => controller.cancelAll();
  }, [controller, workspacePath]);

  useEffect(() => {
    if (!active || !workspacePath) {
      controller.cancelAll();
      browseTokenRef.current = null;
      readTokenRef.current = null;
      setLoading(false);
      setLoadingMore(false);
      setDetailLoading(false);
      return;
    }
    controller.setActiveWorkspacePath(workspacePath);
    void refresh();
    return () => {
      controller.cancelAll();
      browseTokenRef.current = null;
      readTokenRef.current = null;
    };
  }, [active, controller, refresh, workspacePath]);

  return {
    draftQuery,
    committedQuery,
    scopeFilter,
    typeFilter,
    page,
    loading,
    loadingMore,
    error,
    showingRetainedData,
    browseRetryAvailable,
    selectedMemoryId,
    detail,
    detailLoading,
    detailError,
    detailRetryMemoryId,
    setDraftQuery,
    submitSearch,
    selectScopeFilter,
    selectTypeFilter,
    clearAll,
    refresh,
    loadMore,
    retryBrowse,
    selectMemory,
    openRelation,
    retryDetail,
  };
}
