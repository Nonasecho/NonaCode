import { useCallback, useMemo, useRef, useState } from 'react';
import type { ComponentProps } from 'react';
import { cloneRetriableProviderModelMutation, type ModelProtocolSuggestion, type ProviderModelDiscoveryInput, type ProviderModelDiscoveryResult, type ProviderModelImportPending, type ProviderModelImportPreview, type ProviderModelMutationInput, type ProviderModelSettingsSnapshot, type RetriableProviderModelMutationInput } from '../../domain/providerModelSettings';
import { ProviderModelSettingsController } from '../../features/provider-settings/ProviderModelSettingsController';
import { ProviderModelSettingsView } from '../../features/provider-settings/ProviderModelSettingsView';
import { safeErrorMessage } from '../../shared/safeErrorMessage';
import type { Translate } from '../../i18n';
import type { AppServices } from '../createAppServices';

/**
 * State for the provider/model settings panel.
 *
 * Provider settings own a controller, three in-flight tokens and ten state slots, and
 * nothing else in the shell reads them - the only outward edge is the composer, which
 * re-renders when a snapshot lands, so the shell passes that setter in.
 *
 * The shell keeps two handoffs: `cancelWork` (settings-section change, navigating away,
 * jumping to a history segment) and `error` / `dismissErrors` for the single
 * notification banner that aggregates every screen's failures.
 */
export interface ProviderSettingsStateInput {
  services: AppServices;
  t: Translate;
  /** The shell re-renders the composer when a provider snapshot lands. */
  applyComposerConfigurationVersion: (revision: number) => void;
}

export interface ProviderSettingsState {
  viewProps: ComponentProps<typeof ProviderModelSettingsView>;
  /** Read, mutation and import failures, for the shell's aggregated notification. */
  error: string | null;
  dismissErrors: () => void;
  /** Drops in-flight work; called on settings-section change, navigation and history jumps. */
  cancelWork: () => void;
  /** Canonical provider read; the shell calls it when the providers section becomes active. */
  refresh: () => Promise<boolean>;
}

export function useProviderSettingsState({
  services,
  t,
  applyComposerConfigurationVersion,
}: ProviderSettingsStateInput): ProviderSettingsState {
  const [providerSettingsSnapshot, setProviderSettingsSnapshot] = useState<ProviderModelSettingsSnapshot | null>(null);
  const [providerSettingsLoading, setProviderSettingsLoading] = useState(false);
  const [providerSettingsError, setProviderSettingsError] = useState<string | null>(null);
  const [providerSettingsMutationPending, setProviderSettingsMutationPending] = useState(false);
  const [providerSettingsMutationError, setProviderSettingsMutationError] = useState<string | null>(null);
  const [providerSettingsMutationRetryInput, setProviderSettingsMutationRetryInput] = useState<RetriableProviderModelMutationInput | null>(null);
  const [providerSettingsImportPreview, setProviderSettingsImportPreview] = useState<ProviderModelImportPreview | null>(null);
  const [providerSettingsImportPending, setProviderSettingsImportPending] = useState<ProviderModelImportPending | null>(null);
  const [providerSettingsImportError, setProviderSettingsImportError] = useState<string | null>(null);
  const [providerSettingsImportNotice, setProviderSettingsImportNotice] = useState<string | null>(null);
  const providerSettingsReadTokenRef = useRef<symbol | null>(null);
  const providerSettingsMutationTokenRef = useRef<symbol | null>(null);
  const providerSettingsImportTokenRef = useRef<symbol | null>(null);
  const providerModelSettingsController = useMemo(
    () => new ProviderModelSettingsController(services.providerModelSettings),
    [services.providerModelSettings],
  );
  const applyProviderSettingsSnapshot = useCallback((snapshot: ProviderModelSettingsSnapshot) => {
    setProviderSettingsSnapshot(snapshot);
    setProviderSettingsError(null);
    applyComposerConfigurationVersion(snapshot.revision);
  }, [applyComposerConfigurationVersion]);

  const refreshProviderSettings = useCallback(async (): Promise<boolean> => {
    const token = Symbol('provider-settings-read');
    providerSettingsReadTokenRef.current = token;
    setProviderSettingsLoading(true);
    setProviderSettingsError(null);
    try {
      const snapshot = await providerModelSettingsController.refresh();
      if (snapshot === null || providerSettingsReadTokenRef.current !== token) return false;
      applyProviderSettingsSnapshot(snapshot);
      return true;
    } catch (cause) {
      if (providerSettingsReadTokenRef.current === token) {
        setProviderSettingsError(safeErrorMessage(cause, t('shell.error.providerSettingsLoad'), []));
      }
      return false;
    } finally {
      if (providerSettingsReadTokenRef.current === token) {
        providerSettingsReadTokenRef.current = null;
        setProviderSettingsLoading(false);
      }
    }
  }, [applyProviderSettingsSnapshot, providerModelSettingsController, t]);

  const mutateProviderSettings = useCallback(async (
    input: ProviderModelMutationInput,
  ): Promise<boolean> => {
    if (providerSettingsMutationTokenRef.current || providerSettingsImportTokenRef.current) return false;
    const token = Symbol(input.action);
    providerSettingsMutationTokenRef.current = token;
    setProviderSettingsMutationPending(true);
    setProviderSettingsMutationError(null);
    setProviderSettingsMutationRetryInput(null);
    setProviderSettingsImportError(null);
    try {
      const snapshot = await providerModelSettingsController.mutate(input);
      if (snapshot === null || providerSettingsMutationTokenRef.current !== token) return false;
      applyProviderSettingsSnapshot(snapshot);
      if (snapshot.revision !== input.expectedRevision) {
        setProviderSettingsImportPreview(null);
      }
      return true;
    } catch (cause) {
      if (providerSettingsMutationTokenRef.current === token) {
        setProviderSettingsMutationError(safeErrorMessage(cause, t('shell.error.providerSettingsSave'), []));
        setProviderSettingsMutationRetryInput(cloneRetriableProviderModelMutation(input));
      }
      return false;
    } finally {
      if (providerSettingsMutationTokenRef.current === token) {
        providerSettingsMutationTokenRef.current = null;
        setProviderSettingsMutationPending(false);
      }
    }
  }, [applyProviderSettingsSnapshot, providerModelSettingsController, t]);

  const retryProviderSettingsMutation = useCallback(() => {
    if (providerSettingsMutationRetryInput) {
      void mutateProviderSettings(providerSettingsMutationRetryInput);
    }
  }, [mutateProviderSettings, providerSettingsMutationRetryInput]);

  const previewProviderSettingsImport = useCallback(async (sourceText: string): Promise<boolean> => {
    if (
      !providerSettingsSnapshot
      || providerSettingsMutationTokenRef.current
      || providerSettingsImportTokenRef.current
    ) return false;
    const token = Symbol('provider-settings-import-preview');
    const expectedRevision = providerSettingsSnapshot.revision;
    providerSettingsImportTokenRef.current = token;
    setProviderSettingsImportPending('preview');
    setProviderSettingsImportError(null);
    setProviderSettingsImportNotice(null);
    setProviderSettingsImportPreview(null);
    try {
      const preview = await providerModelSettingsController.previewImport({ sourceText }, expectedRevision);
      if (preview === null || providerSettingsImportTokenRef.current !== token) return false;
      setProviderSettingsImportPreview(preview);
      return true;
    } catch (cause) {
      if (providerSettingsImportTokenRef.current === token) {
        setProviderSettingsImportError(safeErrorMessage(cause, t('shell.error.providerImportPreview'), []));
      }
      return false;
    } finally {
      if (providerSettingsImportTokenRef.current === token) {
        providerSettingsImportTokenRef.current = null;
        setProviderSettingsImportPending(null);
      }
    }
  }, [providerModelSettingsController, providerSettingsSnapshot, t]);

  const applyProviderSettingsImport = useCallback(async (previewId: string): Promise<boolean> => {
    if (
      !providerSettingsSnapshot
      || providerSettingsMutationTokenRef.current
      || providerSettingsImportTokenRef.current
    ) return false;
    const token = Symbol('provider-settings-import-apply');
    providerSettingsImportTokenRef.current = token;
    setProviderSettingsImportPending('apply');
    setProviderSettingsImportError(null);
    setProviderSettingsImportNotice(null);
    try {
      const result = await providerModelSettingsController.applyImport({
        previewId,
        expectedRevision: providerSettingsSnapshot.revision,
      });
      if (result === null || providerSettingsImportTokenRef.current !== token) return false;
      applyProviderSettingsSnapshot(result.snapshot);
      setProviderSettingsImportPreview(null);
      setProviderSettingsImportNotice(result.clearedRoles.length > 0
        ? t('settings.providers.import.clearedRolesApplied', { roles: result.clearedRoles.join(', ') })
        : null);
      setProviderSettingsMutationError(null);
      setProviderSettingsMutationRetryInput(null);
      return true;
    } catch (cause) {
      if (providerSettingsImportTokenRef.current === token) {
        setProviderSettingsImportError(safeErrorMessage(cause, t('shell.error.providerImportApply'), []));
      }
      return false;
    } finally {
      if (providerSettingsImportTokenRef.current === token) {
        providerSettingsImportTokenRef.current = null;
        setProviderSettingsImportPending(null);
      }
    }
  }, [applyProviderSettingsSnapshot, providerModelSettingsController, providerSettingsSnapshot, t]);

  const clearProviderSettingsImport = useCallback(() => {
    setProviderSettingsImportPreview(null);
    setProviderSettingsImportError(null);
    setProviderSettingsImportNotice(null);
  }, []);

  const discoverProviderModels = useCallback(async (
    input: ProviderModelDiscoveryInput,
  ): Promise<ProviderModelDiscoveryResult> => {
    const result = await providerModelSettingsController.discoverModels(input);
    return result ?? { models: [] };
  }, [providerModelSettingsController]);

  const suggestModelProtocol = useCallback(async (
    providerId: string,
    modelId: string,
  ): Promise<ModelProtocolSuggestion | null> => (
    providerModelSettingsController.suggestModelProtocol(providerId, modelId)
  ), [providerModelSettingsController]);

  const cancelProviderSettingsWork = useCallback(() => {
    providerModelSettingsController.cancelAll();
    providerSettingsReadTokenRef.current = null;
    providerSettingsMutationTokenRef.current = null;
    providerSettingsImportTokenRef.current = null;
    setProviderSettingsLoading(false);
    setProviderSettingsError(null);
    setProviderSettingsMutationPending(false);
    setProviderSettingsMutationError(null);
    setProviderSettingsMutationRetryInput(null);
    setProviderSettingsImportPreview(null);
    setProviderSettingsImportPending(null);
    setProviderSettingsImportError(null);
    setProviderSettingsImportNotice(null);
  }, [providerModelSettingsController]);

  const error = providerSettingsError
    ?? providerSettingsMutationError
    ?? providerSettingsImportError;

  const dismissErrors = useCallback(() => {
    if (providerSettingsError) setProviderSettingsError(null);
    if (providerSettingsMutationError) setProviderSettingsMutationError(null);
    if (providerSettingsImportError) setProviderSettingsImportError(null);
  }, [providerSettingsError, providerSettingsMutationError, providerSettingsImportError]);

  const viewProps: ComponentProps<typeof ProviderModelSettingsView> = {
    state: {
      snapshot: providerSettingsSnapshot,
      loading: providerSettingsLoading,
      error: providerSettingsError,
      mutationPending: providerSettingsMutationPending,
      mutationError: providerSettingsMutationError,
      mutationRetryAvailable: providerSettingsMutationRetryInput !== null,
      importPreview: providerSettingsImportPreview,
      importPending: providerSettingsImportPending,
      importError: providerSettingsImportError,
      importNotice: providerSettingsImportNotice,
    },
    actions: {
      onRefresh: () => void refreshProviderSettings(),
      onMutate: mutateProviderSettings,
      onRetryMutation: retryProviderSettingsMutation,
      onPreviewImport: previewProviderSettingsImport,
      onApplyImport: applyProviderSettingsImport,
      onClearImport: clearProviderSettingsImport,
      onDiscoverModels: discoverProviderModels,
      onSuggestModelProtocol: suggestModelProtocol,
    },
  };

  return {
    viewProps,
    error,
    dismissErrors,
    cancelWork: cancelProviderSettingsWork,
    refresh: refreshProviderSettings,
  };
}
