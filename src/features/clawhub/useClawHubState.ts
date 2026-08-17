import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ClawHubService } from '../../contracts/ClawHubService';
import type { ConfirmPort } from '../../contracts/PlatformPort';
import type {
  ClawHubBrowseResult,
  ClawHubConflictPolicy,
  ClawHubDetail,
  ClawHubEntryProjection,
  ClawHubMutationAction,
  ClawHubMutationInput,
  ClawHubMutationResult,
  ClawHubSort,
} from '../../domain/clawHub';
import {
  clawHubMutationActionForStatus,
  createClawHubBrowseInput,
  createClawHubDetailInput,
  createClawHubMutationInput,
  mergeClawHubDetailMutationResult,
  mergeClawHubMutationResult,
} from '../../domain/clawHub';
import {
  createClawHubState,
  createClawHubRetryIntent,
  createClawHubTargetOperationState,
  createEmptyClawHubDetailState,
  type ClawHubDetailState,
  type ClawHubRetryIntent,
  type ClawHubState,
  type ClawHubTargetOperationState,
} from '../../shared/clawHubState';
import { ClawHubController } from './ClawHubController';
import { useI18n, type Translate } from '../../i18n';

export type {
  ClawHubDetailState,
  ClawHubState,
  ClawHubTargetOperationState,
} from '../../shared/clawHubState';

export function useClawHubState(
  service: ClawHubService,
  confirmPort: ConfirmPort,
  active: boolean,
): ClawHubState {
  const { t } = useI18n();
  const controller = useMemo(() => new ClawHubController(service), [service]);
  const [result, setResult] = useState<ClawHubBrowseResult | null>(null);
  const [draftQuery, setDraftQuery] = useState('');
  const [committedQuery, setCommittedQuery] = useState('');
  const [sort, setSortState] = useState<ClawHubSort>('relevance');
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ClawHubDetailState>(createEmptyClawHubDetailState);
  const [versionIntents, setVersionIntents] = useState<Record<string, string>>({});
  const [policyIntents, setPolicyIntents] = useState<Record<string, ClawHubConflictPolicy>>({});
  const [loading, setLoading] = useState(false);
  const [browseError, setBrowseError] = useState<string | null>(null);
  const [showingRetainedData, setShowingRetainedData] = useState(false);
  const [targetOperations, setTargetOperations] = useState<
    Record<string, ClawHubTargetOperationState>
  >({});
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [libraryMutationVersion, setLibraryMutationVersion] = useState(0);

  const resultRef = useRef<ClawHubBrowseResult | null>(null);
  const detailDataRef = useRef<ClawHubDetail | null>(null);
  const selectedEntryIdRef = useRef<string | null>(null);
  const committedQueryRef = useRef('');
  const sortRef = useRef<ClawHubSort>('relevance');
  const versionIntentsRef = useRef(new Map<string, string>());
  const policyIntentsRef = useRef(new Map<string, ClawHubConflictPolicy>());
  const retryIntentsRef = useRef(new Map<string, ClawHubRetryIntent>());
  const activeRef = useRef(active);
  const serviceEpochRef = useRef(0);
  const browseTokenRef = useRef<symbol | null>(null);
  const detailTokenRef = useRef<symbol | null>(null);
  const targetTokensRef = useRef(new Map<string, symbol>());

  activeRef.current = active;

  const updateTargetOperation = useCallback((
    entryId: string,
    next: ClawHubTargetOperationState | null,
  ) => {
    setTargetOperations((current) => {
      const copy = { ...current };
      if (next) copy[entryId] = next;
      else delete copy[entryId];
      return copy;
    });
  }, []);

  const applyResult = useCallback((next: ClawHubBrowseResult, preferredEntryId?: string) => {
    const previousSelection = selectedEntryIdRef.current;
    resultRef.current = next;
    setResult(next);
    const preferred = preferredEntryId ?? previousSelection;
    const nextSelection = preferred && next.entries.some((entry) => entry.id === preferred)
      ? preferred
      : next.entries[0]?.id ?? null;
    const nextSelected = next.entries.find((entry) => entry.id === nextSelection) ?? null;
    if (nextSelection !== previousSelection
      || (detailDataRef.current && (
        detailDataRef.current.entry.id !== nextSelection
        || detailDataRef.current.libraryCatalogRevision !== next.libraryCatalogRevision
        || detailDataRef.current.entry.installedSkillRevision !== nextSelected?.installedSkillRevision
      ))) {
      controller.cancelDetail();
      detailTokenRef.current = null;
      detailDataRef.current = null;
      setDetail(createEmptyClawHubDetailState());
    }
    selectedEntryIdRef.current = nextSelection;
    setSelectedEntryId(nextSelection);

    const visibleIds = new Set(next.entries.map((entry) => entry.id));
    for (const entry of next.entries) {
      const version = versionIntentsRef.current.get(entry.id);
      if (!version || !entry.versions.includes(version)) {
        versionIntentsRef.current.set(entry.id, entry.latestVersion);
      }
      if (!policyIntentsRef.current.has(entry.id)) policyIntentsRef.current.set(entry.id, 'backup');
    }
    setVersionIntents(Object.fromEntries(
      [...versionIntentsRef.current].filter(([entryId]) => visibleIds.has(entryId)),
    ));
    setPolicyIntents(Object.fromEntries(
      [...policyIntentsRef.current].filter(([entryId]) => visibleIds.has(entryId)),
    ));
  }, [controller]);

  const runBrowse = useCallback(async (query: string, nextSort: ClawHubSort): Promise<boolean> => {
    if (!activeRef.current) return false;
    const input = createClawHubBrowseInput(query, nextSort);
    const token = Symbol('clawhub-browse');
    const serviceEpoch = serviceEpochRef.current;
    browseTokenRef.current = token;
    setLoading(true);
    setBrowseError(null);
    setShowingRetainedData(false);
    try {
      const next = await controller.browse(input);
      if (!next
        || browseTokenRef.current !== token
        || serviceEpochRef.current !== serviceEpoch
        || !activeRef.current) return false;
      applyResult(next);
      return true;
    } catch {
      if (browseTokenRef.current === token
        && serviceEpochRef.current === serviceEpoch
        && activeRef.current) {
        setBrowseError(t('clawhub.error.browse'));
        setShowingRetainedData(resultRef.current !== null);
      }
      return false;
    } finally {
      if (browseTokenRef.current === token) {
        browseTokenRef.current = null;
        setLoading(false);
      }
    }
  }, [applyResult, controller, t]);

  const refresh = useCallback(
    (): Promise<boolean> => runBrowse(committedQueryRef.current, sortRef.current),
    [runBrowse],
  );

  const submitSearch = useCallback((): Promise<boolean> => {
    const nextQuery = draftQuery.trim();
    committedQueryRef.current = nextQuery;
    setCommittedQuery(nextQuery);
    return runBrowse(nextQuery, sortRef.current);
  }, [draftQuery, runBrowse]);

  const clearSearch = useCallback((): Promise<boolean> => {
    setDraftQuery('');
    committedQueryRef.current = '';
    setCommittedQuery('');
    return runBrowse('', sortRef.current);
  }, [runBrowse]);

  const setSort = useCallback((nextSort: ClawHubSort): Promise<boolean> => {
    sortRef.current = nextSort;
    setSortState(nextSort);
    return runBrowse(committedQueryRef.current, nextSort);
  }, [runBrowse]);

  const loadDetail = useCallback(async (entry: ClawHubEntryProjection): Promise<boolean> => {
    if (!activeRef.current || selectedEntryIdRef.current !== entry.id) return false;
    const retained = detailDataRef.current?.entry.id === entry.id
      ? detailDataRef.current
      : null;
    const input = createClawHubDetailInput(entry.id, resultRef.current?.catalogRevision ?? 0);
    const token = Symbol('clawhub-detail');
    const serviceEpoch = serviceEpochRef.current;
    detailTokenRef.current = token;
    setDetail({ data: retained, loading: true, error: null, showingRetainedData: false });
    try {
      const next = await controller.loadDetail(input);
      if (!next
        || detailTokenRef.current !== token
        || serviceEpochRef.current !== serviceEpoch
        || !activeRef.current
        || selectedEntryIdRef.current !== entry.id) return false;
      detailDataRef.current = next;
      setDetail({ data: next, loading: false, error: null, showingRetainedData: false });
      return true;
    } catch {
      if (detailTokenRef.current === token
        && serviceEpochRef.current === serviceEpoch
        && activeRef.current
        && selectedEntryIdRef.current === entry.id) {
        detailDataRef.current = retained;
        setDetail({
          data: retained,
          loading: false,
          error: t('clawhub.error.detail'),
          showingRetainedData: retained !== null,
        });
      }
      return false;
    } finally {
      if (detailTokenRef.current === token) detailTokenRef.current = null;
    }
  }, [controller, t]);

  const buildMutationInput = useCallback((intent: ClawHubRetryIntent): ClawHubMutationInput | null => {
    const currentResult = resultRef.current;
    if (!currentResult) return null;
    const browseEntry = currentResult.entries.find((entry) => entry.id === intent.entryId);
    const currentDetail = detailDataRef.current?.entry.id === intent.entryId
      && detailDataRef.current.catalogRevision === currentResult.catalogRevision
      && detailDataRef.current.libraryCatalogRevision === currentResult.libraryCatalogRevision
      ? detailDataRef.current
      : null;
    const entry = currentDetail?.entry ?? browseEntry;
    if (!entry || !entry.versions.includes(intent.targetVersion)) return null;
    const action = clawHubMutationActionForStatus(entry.installStatus);
    if (action !== intent.action) return null;
    return createClawHubMutationInput(
      intent.action,
      intent.entryId,
      intent.targetVersion,
      intent.conflictPolicy,
      currentResult.catalogRevision,
      currentDetail?.libraryCatalogRevision ?? currentResult.libraryCatalogRevision,
      entry.installedSkillId,
      entry.installedSkillRevision,
    );
  }, []);

  const runMutation = useCallback(async (intent: ClawHubRetryIntent): Promise<boolean> => {
    if (!activeRef.current || targetTokensRef.current.has(intent.entryId)) return false;
    const initialInput = buildMutationInput(intent);
    if (!initialInput) return false;
    const initialEntry = detailDataRef.current?.entry.id === intent.entryId
      ? detailDataRef.current.entry
      : resultRef.current?.entries.find((entry) => entry.id === intent.entryId) ?? null;
    const token = Symbol(`clawhub-${intent.action}`);
    const serviceEpoch = serviceEpochRef.current;
    targetTokensRef.current.set(intent.entryId, token);
    retryIntentsRef.current.delete(intent.entryId);
    updateTargetOperation(
      intent.entryId,
      createClawHubTargetOperationState(intent.action, null, null, false),
    );
    setSuccessMessage(null);

    try {
      if (initialEntry?.installStatus === 'conflict' && intent.conflictPolicy === 'overwrite') {
        const confirmed = await confirmPort.confirm(
          t('clawhub.confirm.overwrite', { version: intent.targetVersion, name: initialEntry.name }),
        );
        if (!confirmed
          || targetTokensRef.current.get(intent.entryId) !== token
          || serviceEpochRef.current !== serviceEpoch
          || !activeRef.current) {
          updateTargetOperation(intent.entryId, null);
          return false;
        }
      }
      const input = buildMutationInput(intent);
      if (!input) {
        updateTargetOperation(intent.entryId, null);
        return false;
      }
      const mutation = await controller.mutate(input);
      if (!mutation
        || targetTokensRef.current.get(intent.entryId) !== token
        || serviceEpochRef.current !== serviceEpoch) return false;
      const canonicalChanged = mutation.outcome !== 'blocked';
      if (canonicalChanged) setLibraryMutationVersion((version) => version + 1);
      retryIntentsRef.current.delete(intent.entryId);
      updateTargetOperation(intent.entryId, null);

      if (activeRef.current) {
        const currentResult = resultRef.current;
        if (currentResult?.catalogRevision === mutation.catalogRevision) {
          applyResult(mergeClawHubMutationResult(currentResult, mutation), intent.entryId);
        }
        const currentDetail = detailDataRef.current;
        if (currentDetail?.entry.id === intent.entryId
          && currentDetail.catalogRevision === mutation.catalogRevision) {
          const nextDetail = mergeClawHubDetailMutationResult(currentDetail, mutation);
          detailDataRef.current = nextDetail;
          setDetail({ data: nextDetail, loading: false, error: null, showingRetainedData: false });
        }
        setSuccessMessage(mutationMessage(mutation, t));
      }
      return true;
    } catch {
      if (targetTokensRef.current.get(intent.entryId) === token
        && serviceEpochRef.current === serviceEpoch
        && activeRef.current) {
        retryIntentsRef.current.set(intent.entryId, { ...intent });
        updateTargetOperation(
          intent.entryId,
          createClawHubTargetOperationState(null, intent.action, t('clawhub.error.mutation'), true),
        );
      }
      return false;
    } finally {
      if (targetTokensRef.current.get(intent.entryId) === token) {
        targetTokensRef.current.delete(intent.entryId);
        setTargetOperations((current) => {
          const operation = current[intent.entryId];
          if (!operation?.pendingAction) return current;
          const copy = { ...current };
          delete copy[intent.entryId];
          return copy;
        });
      }
    }
  }, [applyResult, buildMutationInput, confirmPort, controller, t, updateTargetOperation]);

  const mutateSelected = useCallback((): Promise<boolean> => {
    const currentResult = resultRef.current;
    const entryId = selectedEntryIdRef.current;
    const entry = currentResult?.entries.find((candidate) => candidate.id === entryId);
    if (!entry) return Promise.resolve(false);
    const action = clawHubMutationActionForStatus(entry.installStatus);
    if (!action) return Promise.resolve(false);
    return runMutation(createClawHubRetryIntent(
      entry.id,
      action,
      versionIntentsRef.current.get(entry.id) ?? entry.latestVersion,
      policyIntentsRef.current.get(entry.id) ?? 'backup',
    ));
  }, [runMutation]);

  const retryMutation = useCallback((entryId: string): Promise<boolean> => {
    const intent = retryIntentsRef.current.get(entryId);
    return intent ? runMutation(intent) : Promise.resolve(false);
  }, [runMutation]);

  const selectEntry = useCallback((entryId: string) => {
    if (!resultRef.current?.entries.some((entry) => entry.id === entryId)
      || selectedEntryIdRef.current === entryId) return;
    controller.cancelDetail();
    detailTokenRef.current = null;
    detailDataRef.current = null;
    setDetail(createEmptyClawHubDetailState());
    selectedEntryIdRef.current = entryId;
    setSelectedEntryId(entryId);
  }, [controller]);

  const setTargetVersion = useCallback((version: string) => {
    const entryId = selectedEntryIdRef.current;
    const entry = resultRef.current?.entries.find((candidate) => candidate.id === entryId);
    if (!entry || !entry.versions.includes(version)) return;
    versionIntentsRef.current.set(entry.id, version);
    setVersionIntents((current) => ({ ...current, [entry.id]: version }));
  }, []);

  const setConflictPolicy = useCallback((policy: ClawHubConflictPolicy) => {
    const entryId = selectedEntryIdRef.current;
    if (!entryId) return;
    policyIntentsRef.current.set(entryId, policy);
    setPolicyIntents((current) => ({ ...current, [entryId]: policy }));
  }, []);

  useEffect(() => {
    serviceEpochRef.current += 1;
    controller.cancelAll();
    browseTokenRef.current = null;
    detailTokenRef.current = null;
    targetTokensRef.current.clear();
    retryIntentsRef.current.clear();
    versionIntentsRef.current.clear();
    policyIntentsRef.current.clear();
    resultRef.current = null;
    detailDataRef.current = null;
    selectedEntryIdRef.current = null;
    committedQueryRef.current = '';
    sortRef.current = 'relevance';
    setResult(null);
    setDraftQuery('');
    setCommittedQuery('');
    setSortState('relevance');
    setSelectedEntryId(null);
    setDetail(createEmptyClawHubDetailState());
    setVersionIntents({});
    setPolicyIntents({});
    setLoading(false);
    setBrowseError(null);
    setShowingRetainedData(false);
    setTargetOperations({});
    setSuccessMessage(null);
    setLibraryMutationVersion(0);
    return () => controller.cancelAll();
  }, [controller, service]);

  useEffect(() => {
    if (!active) {
      controller.cancelReads();
      browseTokenRef.current = null;
      detailTokenRef.current = null;
      setLoading(false);
      setDetail((current) => ({ ...current, loading: false }));
      return;
    }
    void refresh();
    return () => {
      controller.cancelReads();
      browseTokenRef.current = null;
      detailTokenRef.current = null;
    };
  }, [active, controller, refresh]);

  const selectedEntry = useMemo(
    () => result?.entries.find((entry) => entry.id === selectedEntryId) ?? null,
    [result, selectedEntryId],
  );
  const selectedRevision = selectedEntry?.installedSkillRevision ?? null;
  const selectedCatalogRevision = result?.catalogRevision ?? null;
  const selectedLibraryCatalogRevision = result?.libraryCatalogRevision ?? null;

  useEffect(() => {
    if (!active || !selectedEntry || selectedCatalogRevision === null) return;
    void loadDetail(selectedEntry);
  }, [
    active,
    loadDetail,
    selectedCatalogRevision,
    selectedEntry?.id,
    selectedLibraryCatalogRevision,
    selectedRevision,
  ]);

  const retryDetail = useCallback(
    (): Promise<boolean> => selectedEntry ? loadDetail(selectedEntry) : Promise.resolve(false),
    [loadDetail, selectedEntry],
  );

  return createClawHubState(
    result,
    draftQuery,
    committedQuery,
    sort,
    selectedEntryId,
    selectedEntry,
    detail,
    selectedEntry
      ? versionIntents[selectedEntry.id] ?? selectedEntry.latestVersion
      : '',
    selectedEntry
      ? policyIntents[selectedEntry.id] ?? 'backup'
      : 'backup',
    loading,
    browseError,
    showingRetainedData,
    targetOperations,
    successMessage,
    libraryMutationVersion,
    setDraftQuery,
    submitSearch,
    clearSearch,
    setSort,
    selectEntry,
    setTargetVersion,
    setConflictPolicy,
    refresh,
    retryDetail,
    mutateSelected,
    retryMutation,
  );
}

function mutationMessage(result: ClawHubMutationResult, t: Translate): string {
  if (result.outcome === 'installed') return t('clawhub.feedback.installed', { name: result.entry.name });
  if (result.outcome === 'updated') return t('clawhub.feedback.updated', { name: result.entry.name, version: result.targetVersion });
  if (result.outcome === 'replaced' && result.conflictResolution === 'backup-recorded') {
    return t('clawhub.feedback.backupReplaced', { name: result.entry.name });
  }
  if (result.outcome === 'replaced') return t('clawhub.feedback.replaced', { name: result.entry.name });
  return result.conflictResolution === 'protected-blocked'
    ? t('clawhub.feedback.protectedBlocked')
    : t('clawhub.feedback.conflictBlocked');
}
