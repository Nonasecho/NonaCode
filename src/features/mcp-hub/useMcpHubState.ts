import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRequestEpoch } from '../../shared/useRequestEpoch';
import type { McpHubService } from '../../contracts/McpHubService';
import type { McpHubBrowseResult } from '../../domain/mcpHub';
import {
  createMcpHubBrowseInput,
  createMcpHubInstallInput,
  mergeMcpHubInstallResult,
  projectMcpHubEntryInstallation,
} from '../../domain/mcpHub';
import { McpHubController } from './McpHubController';
import { useI18n } from '../../i18n';

export interface McpHubState {
  draftQuery: string;
  committedQuery: string;
  selectedCategoryId: string | null;
  result: McpHubBrowseResult | null;
  loading: boolean;
  error: string | null;
  showingRetainedData: boolean;
  installingEntryId: string | null;
  installError: string | null;
  installRetryEntryId: string | null;
  successMessage: string | null;
  setDraftQuery: (value: string) => void;
  submitSearch: () => Promise<boolean>;
  clearSearch: () => Promise<boolean>;
  selectCategory: (categoryId: string | null) => Promise<boolean>;
  refresh: () => Promise<boolean>;
  install: (entryId: string) => Promise<boolean>;
  retryInstall: () => Promise<boolean>;
}

export function useMcpHubState(service: McpHubService, active: boolean): McpHubState {
  const { t } = useI18n();
  const controller = useMemo(() => new McpHubController(service), [service]);
  const [draftQuery, setDraftQueryState] = useState('');
  const [committedQuery, setCommittedQuery] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);
  const [result, setResult] = useState<McpHubBrowseResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showingRetainedData, setShowingRetainedData] = useState(false);
  const [installingEntryId, setInstallingEntryId] = useState<string | null>(null);
  const [installError, setInstallError] = useState<string | null>(null);
  const [installRetryEntryId, setInstallRetryEntryId] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const draftQueryRef = useRef('');
  const committedQueryRef = useRef('');
  const categoryRef = useRef<string | null>(null);
  const resultRef = useRef<McpHubBrowseResult | null>(null);
  const activeRef = useRef(active);
  const requestEpoch = useRequestEpoch();
  const readTokenRef = useRef<symbol | null>(null);
  const installTokenRef = useRef<symbol | null>(null);
  const installRetryEntryIdRef = useRef<string | null>(null);

  activeRef.current = active;

  const applyResult = useCallback((next: McpHubBrowseResult | null) => {
    resultRef.current = next;
    setResult(next);
  }, []);

  const setDraftQuery = useCallback((value: string) => {
    draftQueryRef.current = value;
    setDraftQueryState(value);
  }, []);

  const runBrowse = useCallback(async (query: string, categoryId: string | null): Promise<boolean> => {
    if (!activeRef.current) return false;
    const input = createMcpHubBrowseInput(query, categoryId);
    const serviceEpoch = requestEpoch.current();
    const token = Symbol('mcp-hub-browse');
    readTokenRef.current = token;
    setLoading(true);
    setError(null);
    setShowingRetainedData(false);
    try {
      const next = await controller.browse(input);
      if (!next
        || readTokenRef.current !== token
        || !requestEpoch.isCurrent(serviceEpoch)
        || !activeRef.current) return false;
      applyResult(next);
      return true;
    } catch {
      if (readTokenRef.current === token
        && requestEpoch.isCurrent(serviceEpoch)
        && activeRef.current) {
        setError(t('mcp.error.hubBrowse'));
        setShowingRetainedData(resultRef.current !== null);
      }
      return false;
    } finally {
      if (readTokenRef.current === token) {
        readTokenRef.current = null;
        setLoading(false);
      }
    }
  }, [applyResult, controller, t]);

  const refresh = useCallback(() => runBrowse(
    committedQueryRef.current,
    categoryRef.current,
  ), [runBrowse]);

  const submitSearch = useCallback(() => {
    const query = draftQueryRef.current.trim();
    committedQueryRef.current = query;
    setCommittedQuery(query);
    return runBrowse(query, categoryRef.current);
  }, [runBrowse]);

  const clearSearch = useCallback(() => {
    draftQueryRef.current = '';
    committedQueryRef.current = '';
    setDraftQueryState('');
    setCommittedQuery('');
    return runBrowse('', categoryRef.current);
  }, [runBrowse]);

  const selectCategory = useCallback((categoryId: string | null) => {
    categoryRef.current = categoryId;
    setSelectedCategoryId(categoryId);
    return runBrowse(committedQueryRef.current, categoryId);
  }, [runBrowse]);

  const install = useCallback(async (entryId: string): Promise<boolean> => {
    const current = resultRef.current;
    const entry = current?.entries.find((candidate) => candidate.id === entryId);
    if (!current || !entry || entry.installationStatus !== 'available' || installTokenRef.current) {
      return false;
    }
    const input = createMcpHubInstallInput(entryId, current.revision);
    const serviceEpoch = requestEpoch.current();
    const token = Symbol('mcp-hub-install');
    installTokenRef.current = token;
    installRetryEntryIdRef.current = null;
    setInstallingEntryId(entryId);
    setInstallError(null);
    setInstallRetryEntryId(null);
    setSuccessMessage(null);
    applyResult(projectMcpHubEntryInstallation(current, entryId, 'installing', null));
    try {
      const installed = await controller.install(input);
      if (!installed
        || installTokenRef.current !== token
        || !requestEpoch.isCurrent(serviceEpoch)) return false;
      if (resultRef.current) applyResult(mergeMcpHubInstallResult(resultRef.current, installed));
      setSuccessMessage(t('mcp.feedback.installed', { name: installed.entry.name }));
      return true;
    } catch {
      if (installTokenRef.current === token && requestEpoch.isCurrent(serviceEpoch)) {
        const visible = resultRef.current?.entries.some((candidate) => candidate.id === entryId);
        if (visible && resultRef.current) {
          applyResult(projectMcpHubEntryInstallation(resultRef.current, entryId, 'available', null));
        }
        installRetryEntryIdRef.current = entryId;
        setInstallRetryEntryId(entryId);
        setInstallError(t('mcp.error.hubInstall'));
      }
      return false;
    } finally {
      if (installTokenRef.current === token) {
        installTokenRef.current = null;
        setInstallingEntryId(null);
      }
    }
  }, [applyResult, controller, t]);

  const retryInstall = useCallback(() => {
    const entryId = installRetryEntryIdRef.current;
    return entryId ? install(entryId) : Promise.resolve(false);
  }, [install]);

  useEffect(() => {
    requestEpoch.invalidate();
    controller.cancelAll();
    readTokenRef.current = null;
    installTokenRef.current = null;
    draftQueryRef.current = '';
    committedQueryRef.current = '';
    categoryRef.current = null;
    resultRef.current = null;
    installRetryEntryIdRef.current = null;
    setDraftQueryState('');
    setCommittedQuery('');
    setSelectedCategoryId(null);
    setResult(null);
    setLoading(false);
    setError(null);
    setShowingRetainedData(false);
    setInstallingEntryId(null);
    setInstallError(null);
    setInstallRetryEntryId(null);
    setSuccessMessage(null);
    return () => controller.cancelAll();
  }, [controller]);

  useEffect(() => {
    if (!active) {
      controller.cancelBrowse();
      readTokenRef.current = null;
      setLoading(false);
      return;
    }
    void refresh();
    return () => {
      controller.cancelBrowse();
      readTokenRef.current = null;
    };
  }, [active, controller, refresh]);

  return {
    draftQuery,
    committedQuery,
    selectedCategoryId,
    result,
    loading,
    error,
    showingRetainedData,
    installingEntryId,
    installError,
    installRetryEntryId,
    successMessage,
    setDraftQuery,
    submitSearch,
    clearSearch,
    selectCategory,
    refresh,
    install,
    retryInstall,
  };
}
