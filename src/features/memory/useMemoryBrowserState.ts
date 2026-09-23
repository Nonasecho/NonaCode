import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRequestEpoch } from '../../shared/useRequestEpoch';
import type { MemoryBrowserService } from '../../contracts/MemoryBrowserService';
import type { MemoryMutationService } from '../../contracts/MemoryMutationService';
import type { ConfirmPort } from '../../contracts/PlatformPort';
import type {
  MemoryCreateDraft,
  MemoryBrowseInput,
  MemoryBrowsePage,
  MemoryDetail,
  MemoryEditableDraft,
  MemoryMutationAction,
  MemoryMutationInput,
  MemoryMutationResult,
  MemoryRelation,
  RetriableMemoryMutationInput,
  MemoryScopeFilter,
  MemoryTypeFilter,
} from '../../domain/memory';
import {
  cloneRetriableMemoryMutationInput,
  createMemoryAcceptInput,
  createMemoryBrowseInput,
  createMemoryCreateInput,
  createMemoryDeleteInput,
  createMemoryReadInput,
  createMemoryUpdateInput,
  mergeMemoryBrowsePages,
  normalizeMemoryQuery,
} from '../../domain/memory';
import { AppError } from '../../shared/types';
import { useI18n, type Translate } from '../../i18n';
import { MemoryBrowserController } from './MemoryBrowserController';
import { MemoryMutationController } from './MemoryMutationController';

interface MemoryBrowseRetry {
  input: MemoryBrowseInput;
  append: boolean;
}

interface MemoryMutationRetry {
  input: RetriableMemoryMutationInput;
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
  mutationPending: MemoryMutationAction | null;
  mutationTargetId: string | null;
  mutationError: string | null;
  mutationErrorAction: MemoryMutationAction | null;
  mutationRetryAvailable: boolean;
  successMessage: string | null;
  draftResetVersion: number;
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
  createMemory: (draft: MemoryCreateDraft) => Promise<boolean>;
  updateMemory: (memoryId: string, draft: MemoryEditableDraft) => Promise<boolean>;
  acceptMemory: (memoryId: string) => Promise<boolean>;
  deleteMemory: (memoryId: string) => Promise<boolean>;
  retryMutation: () => Promise<boolean>;
  clearMutationFeedback: () => void;
}

export function useMemoryBrowserState(
  service: MemoryBrowserService,
  mutationService: MemoryMutationService,
  workspacePath: string | null,
  active: boolean,
  confirmPort: ConfirmPort,
): MemoryBrowserState {
  const { t } = useI18n();
  const controller = useMemo(() => new MemoryBrowserController(service), [service]);
  const mutationController = useMemo(
    () => new MemoryMutationController(mutationService),
    [mutationService],
  );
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
  const [mutationPending, setMutationPending] = useState<MemoryMutationAction | null>(null);
  const [mutationTargetId, setMutationTargetId] = useState<string | null>(null);
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [mutationErrorAction, setMutationErrorAction] = useState<MemoryMutationAction | null>(null);
  const [mutationRetryAvailable, setMutationRetryAvailable] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [draftResetVersion, setDraftResetVersion] = useState(0);

  const activeRef = useRef(active);
  const workspacePathRef = useRef(workspacePath);
  const requestEpoch = useRequestEpoch();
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
  const mutationTokenRef = useRef<symbol | null>(null);
  const mutationPendingRef = useRef<MemoryMutationAction | null>(null);
  const mutationRetryRef = useRef<MemoryMutationRetry | null>(null);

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

  const clearMutationRetry = useCallback(() => {
    mutationRetryRef.current = null;
    setMutationRetryAvailable(false);
  }, []);

  const clearMutationFeedback = useCallback(() => {
    setMutationError(null);
    setMutationErrorAction(null);
    setSuccessMessage(null);
    clearMutationRetry();
  }, [clearMutationRetry]);

  const acquireMutation = useCallback((
    action: MemoryMutationAction,
    targetId: string | null,
  ): symbol | null => {
    if (mutationPendingRef.current !== null) return null;
    const token = Symbol(`memory-${action}`);
    mutationTokenRef.current = token;
    mutationPendingRef.current = action;
    setMutationPending(action);
    setMutationTargetId(targetId);
    setMutationError(null);
    setMutationErrorAction(null);
    setSuccessMessage(null);
    clearMutationRetry();
    return token;
  }, [clearMutationRetry]);

  const releaseMutation = useCallback((token: symbol) => {
    if (mutationTokenRef.current !== token) return;
    mutationTokenRef.current = null;
    mutationPendingRef.current = null;
    setMutationPending(null);
    setMutationTargetId(null);
  }, []);

  const projectedMemory = useCallback((memoryId: string) => {
    const currentDetail = detailRef.current;
    if (currentDetail?.id === memoryId) return currentDetail;
    return pageRef.current?.items.find((item) => item.memory.id === memoryId)?.memory ?? null;
  }, []);

  const reportMutationError = useCallback((
    action: MemoryMutationAction,
    _cause: unknown,
  ) => {
    clearMutationRetry();
    setMutationError(memoryMutationErrorMessage(action, t));
    setMutationErrorAction(action);
    setSuccessMessage(null);
  }, [clearMutationRetry, t]);

  const runRead = useCallback(async (memoryId: string): Promise<boolean> => {
    const currentWorkspace = workspacePathRef.current;
    if (!activeRef.current || !currentWorkspace) return false;
    const input = createMemoryReadInput(currentWorkspace, memoryId);
    const serviceEpoch = requestEpoch.current();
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
        || !requestEpoch.isCurrent(serviceEpoch)
        || workspacePathRef.current !== currentWorkspace
        || !activeRef.current
        || selectedMemoryIdRef.current !== memoryId) return false;
      applyDetail(next);
      return true;
    } catch {
      if (readTokenRef.current === token
        && requestEpoch.isCurrent(serviceEpoch)
        && workspacePathRef.current === currentWorkspace
        && activeRef.current
        && selectedMemoryIdRef.current === memoryId) {
        detailRetryMemoryIdRef.current = memoryId;
        setDetailRetryMemoryId(memoryId);
        setDetailError(t('memory.error.detail'));
      }
      return false;
    } finally {
      if (readTokenRef.current === token) {
        readTokenRef.current = null;
        setDetailLoading(false);
      }
    }
  }, [applyDetail, applySelection, controller, t]);

  const runBrowse = useCallback(async (
    input: MemoryBrowseInput,
    append: boolean,
  ): Promise<boolean> => {
    const currentWorkspace = workspacePathRef.current;
    if (!activeRef.current || !currentWorkspace || input.workspacePath !== currentWorkspace) return false;
    const serviceEpoch = requestEpoch.current();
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
        || !requestEpoch.isCurrent(serviceEpoch)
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
    } catch {
      if (browseTokenRef.current === token
        && requestEpoch.isCurrent(serviceEpoch)
        && workspacePathRef.current === currentWorkspace
        && activeRef.current) {
        browseRetryRef.current = { input: { ...input }, append };
        setBrowseRetryAvailable(true);
        setError(t('memory.error.browse'));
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
  }, [applyDetail, applyPage, applySelection, controller, runRead, t]);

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

  const executeMutation = useCallback(async (
    input: MemoryMutationInput,
    token: symbol,
    serviceEpoch: number,
  ): Promise<boolean> => {
    try {
      let result: MemoryMutationResult | null;
      switch (input.action) {
        case 'create':
          result = await mutationController.create(input);
          break;
        case 'update':
          result = await mutationController.update(input);
          break;
        case 'delete':
          result = await mutationController.delete(input);
          break;
        case 'accept':
          result = await mutationController.accept(input);
          break;
        default:
          return assertNever(input);
      }
      if (!result
        || mutationTokenRef.current !== token
        || !requestEpoch.isCurrent(serviceEpoch)
        || workspacePathRef.current !== input.workspacePath
        || !activeRef.current) return false;

      if (result.action === 'delete') {
        if (selectedMemoryIdRef.current === result.deletedMemoryId) {
          applySelection(null);
          applyDetail(null);
        }
      } else {
        applySelection(result.memory.id);
        applyDetail(result.memory);
      }
      setMutationError(null);
      setMutationErrorAction(null);
      clearMutationRetry();
      setSuccessMessage(memoryMutationSuccessMessage(result, t));

      await runFirstPage(
        committedQueryRef.current,
        scopeFilterRef.current,
        typeFilterRef.current,
      );
      return true;
    } catch (cause) {
      if (mutationTokenRef.current === token
        && requestEpoch.isCurrent(serviceEpoch)
        && workspacePathRef.current === input.workspacePath
        && activeRef.current) {
        const retryInput = cloneRetriableMemoryMutationInput(input);
        if (retryInput && isRecoverableMemoryMutationError(cause)) {
          mutationRetryRef.current = { input: retryInput };
          setMutationRetryAvailable(true);
        } else {
          clearMutationRetry();
        }
        setMutationError(memoryMutationErrorMessage(input.action, t));
        setMutationErrorAction(input.action);
      }
      return false;
    } finally {
      releaseMutation(token);
    }
  }, [
    applyDetail,
    applySelection,
    clearMutationRetry,
    mutationController,
    releaseMutation,
    runFirstPage,
    t,
  ]);

  const createMemory = useCallback((draft: MemoryCreateDraft): Promise<boolean> => {
    const currentWorkspace = workspacePathRef.current;
    const currentPage = pageRef.current;
    if (!activeRef.current || !currentWorkspace) return Promise.resolve(false);
    if (!currentPage) {
      reportMutationError('create', new AppError('VALIDATION_ERROR', t('memory.error.listRequired')));
      return Promise.resolve(false);
    }
    let input;
    try {
      input = createMemoryCreateInput(currentWorkspace, currentPage.catalogRevision, draft);
    } catch (cause) {
      reportMutationError('create', cause);
      return Promise.resolve(false);
    }
    const token = acquireMutation('create', null);
    if (!token) return Promise.resolve(false);
    return executeMutation(input, token, requestEpoch.current());
  }, [acquireMutation, executeMutation, reportMutationError, t]);

  const updateMemory = useCallback((
    memoryId: string,
    draft: MemoryEditableDraft,
  ): Promise<boolean> => {
    const currentWorkspace = workspacePathRef.current;
    const memory = projectedMemory(memoryId);
    if (!activeRef.current || !currentWorkspace) return Promise.resolve(false);
    if (!memory) {
      reportMutationError('update', new AppError('NOT_FOUND', t('memory.error.unavailable')));
      return Promise.resolve(false);
    }
    let input;
    try {
      input = createMemoryUpdateInput(currentWorkspace, memory.id, memory.revision, draft);
    } catch (cause) {
      reportMutationError('update', cause);
      return Promise.resolve(false);
    }
    const token = acquireMutation('update', memory.id);
    if (!token) return Promise.resolve(false);
    return executeMutation(input, token, requestEpoch.current());
  }, [acquireMutation, executeMutation, projectedMemory, reportMutationError, t]);

  const acceptMemory = useCallback((memoryId: string): Promise<boolean> => {
    const currentWorkspace = workspacePathRef.current;
    const memory = projectedMemory(memoryId);
    if (!activeRef.current || !currentWorkspace) return Promise.resolve(false);
    if (!memory) {
      reportMutationError('accept', new AppError('NOT_FOUND', t('memory.error.unavailable')));
      return Promise.resolve(false);
    }
    if (memory.reviewStatus !== 'unreviewed') {
      reportMutationError('accept', new AppError('VALIDATION_ERROR', t('memory.error.acceptReviewed')));
      return Promise.resolve(false);
    }
    let input;
    try {
      input = createMemoryAcceptInput(currentWorkspace, memory.id, memory.revision);
    } catch (cause) {
      reportMutationError('accept', cause);
      return Promise.resolve(false);
    }
    const token = acquireMutation('accept', memory.id);
    if (!token) return Promise.resolve(false);
    return executeMutation(input, token, requestEpoch.current());
  }, [acquireMutation, executeMutation, projectedMemory, reportMutationError, t]);

  const deleteMemory = useCallback(async (memoryId: string): Promise<boolean> => {
    const currentWorkspace = workspacePathRef.current;
    const currentPage = pageRef.current;
    const memory = projectedMemory(memoryId);
    if (!activeRef.current || !currentWorkspace) return false;
    if (!currentPage || !memory) {
      reportMutationError('delete', new AppError('NOT_FOUND', t('memory.error.unavailable')));
      return false;
    }
    let input;
    try {
      input = createMemoryDeleteInput(
        currentWorkspace,
        memory.id,
        currentPage.catalogRevision,
        memory.revision,
      );
    } catch (cause) {
      reportMutationError('delete', cause);
      return false;
    }
    const token = acquireMutation('delete', memory.id);
    if (!token) return false;
    const serviceEpoch = requestEpoch.current();
    let confirmed: boolean;
    try {
      confirmed = await confirmPort.confirm(t('memory.confirm.delete', { slug: memory.slug }));
    } catch (cause) {
      if (mutationTokenRef.current === token
        && requestEpoch.isCurrent(serviceEpoch)
        && workspacePathRef.current === currentWorkspace
        && activeRef.current) reportMutationError('delete', cause);
      releaseMutation(token);
      return false;
    }
    if (mutationTokenRef.current !== token
      || !requestEpoch.isCurrent(serviceEpoch)
      || workspacePathRef.current !== currentWorkspace
      || !activeRef.current) {
      releaseMutation(token);
      return false;
    }
    if (!confirmed) {
      releaseMutation(token);
      return false;
    }
    const latestPage = pageRef.current;
    const latestMemory = projectedMemory(memory.id);
    if (!latestPage
      || latestPage.catalogRevision !== input.expectedCatalogRevision
      || latestMemory?.revision !== input.expectedMemoryRevision) {
      reportMutationError(
        'delete',
        new AppError('VALIDATION_ERROR', t('memory.error.deleteChanged')),
      );
      releaseMutation(token);
      return false;
    }
    return executeMutation(input, token, serviceEpoch);
  }, [
    acquireMutation,
    confirmPort,
    executeMutation,
    projectedMemory,
    releaseMutation,
    reportMutationError,
    t,
  ]);

  const retryMutation = useCallback((): Promise<boolean> => {
    const retained = mutationRetryRef.current;
    const currentWorkspace = workspacePathRef.current;
    if (!retained || !activeRef.current || !currentWorkspace) return Promise.resolve(false);
    const input = cloneRetriableMemoryMutationInput(retained.input);
    if (!input || input.workspacePath !== currentWorkspace) {
      clearMutationRetry();
      return Promise.resolve(false);
    }
    const memory = projectedMemory(input.memoryId);
    const corresponds = memory?.revision === input.expectedMemoryRevision
      && (input.action !== 'delete'
        || pageRef.current?.catalogRevision === input.expectedCatalogRevision)
      && (input.action !== 'accept' || memory.reviewStatus === 'unreviewed');
    if (!corresponds) {
      clearMutationRetry();
      setMutationError(t('memory.error.operationChanged'));
      setMutationErrorAction(input.action);
      return Promise.resolve(false);
    }
    const token = acquireMutation(input.action, input.memoryId);
    if (!token) return Promise.resolve(false);
    return executeMutation(input, token, requestEpoch.current());
  }, [acquireMutation, clearMutationRetry, executeMutation, projectedMemory, t]);

  useEffect(() => {
    requestEpoch.invalidate();
    controller.cancelAll();
    controller.setActiveWorkspacePath(workspacePath);
    mutationController.cancelAll();
    mutationController.setActiveWorkspacePath(workspacePath);
    browseTokenRef.current = null;
    readTokenRef.current = null;
    mutationTokenRef.current = null;
    mutationPendingRef.current = null;
    draftQueryRef.current = '';
    committedQueryRef.current = '';
    scopeFilterRef.current = 'all';
    typeFilterRef.current = 'all';
    pageRef.current = null;
    selectedMemoryIdRef.current = null;
    detailRef.current = null;
    browseRetryRef.current = null;
    detailRetryMemoryIdRef.current = null;
    mutationRetryRef.current = null;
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
    setMutationPending(null);
    setMutationTargetId(null);
    setMutationError(null);
    setMutationErrorAction(null);
    setMutationRetryAvailable(false);
    setSuccessMessage(null);
    setDraftResetVersion((version) => version + 1);
    return () => {
      controller.cancelAll();
      mutationController.cancelAll();
    };
  }, [controller, mutationController, workspacePath]);

  useEffect(() => {
    if (!active || !workspacePath) {
      controller.cancelAll();
      mutationController.cancelAll();
      browseTokenRef.current = null;
      readTokenRef.current = null;
      mutationTokenRef.current = null;
      mutationPendingRef.current = null;
      setLoading(false);
      setLoadingMore(false);
      setDetailLoading(false);
      setMutationPending(null);
      setMutationTargetId(null);
      clearMutationFeedback();
      return;
    }
    controller.setActiveWorkspacePath(workspacePath);
    mutationController.setActiveWorkspacePath(workspacePath);
    void refresh();
    return () => {
      controller.cancelAll();
      mutationController.cancelAll();
      browseTokenRef.current = null;
      readTokenRef.current = null;
      mutationTokenRef.current = null;
      mutationPendingRef.current = null;
    };
  }, [active, clearMutationFeedback, controller, mutationController, refresh, workspacePath]);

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
    mutationPending,
    mutationTargetId,
    mutationError,
    mutationErrorAction,
    mutationRetryAvailable,
    successMessage,
    draftResetVersion,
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
    createMemory,
    updateMemory,
    acceptMemory,
    deleteMemory,
    retryMutation,
    clearMutationFeedback,
  };
}

function isRecoverableMemoryMutationError(cause: unknown): boolean {
  if (!(cause instanceof AppError)) return true;
  return cause.code === 'NETWORK_ERROR'
    || cause.code === 'IPC_ERROR'
    || cause.code === 'UNKNOWN_ERROR';
}

function memoryMutationSuccessMessage(result: MemoryMutationResult, t: Translate): string {
  switch (result.action) {
    case 'create': return t('memory.feedback.created');
    case 'update': return t('memory.feedback.updated');
    case 'delete': return t('memory.feedback.deleted');
    case 'accept': return t('memory.feedback.accepted');
    default: return assertNever(result);
  }
}

function memoryMutationErrorMessage(action: MemoryMutationAction, t: Translate): string {
  return t(`memory.error.mutation.${action}`);
}

function assertNever(value: never): never {
  throw new Error(`Unhandled Memory mutation value: ${String(value)}`);
}
