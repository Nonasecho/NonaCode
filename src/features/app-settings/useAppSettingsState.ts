import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRequestEpoch } from '../../shared/useRequestEpoch';

import type { AppSettingsService } from '../../contracts/AppSettingsService';
import type { AppUpdateService } from '../../contracts/AppUpdateService';
import {
  cloneAppSettingsSnapshot,
  cloneRetriableAppSettingsMutation,
  createAppGeneralMutation,
  createAppLanguageMutation,
  createAppNetworkMutation,
  createAppThemeMutation,
  type AppGeneralSettings,
  type AppLanguage,
  type AppNetworkProxyMode,
  type AppSettingsMutationInput,
  type AppSettingsSnapshot,
  type AppTheme,
  type RetriableAppSettingsMutationInput,
} from '../../domain/appSettings';
import type { AppSettingsState } from '../../shared/appSettingsState';
import { AppSettingsController } from './AppSettingsController';
import { isRetryableFailure, useAppUpdateState } from './useAppUpdateState';
import { useI18n, type Translate } from '../../i18n';

export function useAppSettingsState(
  settingsService: AppSettingsService,
  updateService: AppUpdateService,
  active: boolean,
): AppSettingsState {
  const { t } = useI18n();
  const controller = useMemo(
    () => new AppSettingsController(settingsService, updateService),
    [settingsService, updateService],
  );
  const activeRef = useRef(active);
  activeRef.current = active;
  const servicesRef = useRef({ settingsService, updateService });
  const requestEpoch = useRequestEpoch();
  const settingsSnapshotRef = useRef<AppSettingsSnapshot | null>(null);
  const settingsLoadTokenRef = useRef<symbol | null>(null);
  const settingsMutationTokenRef = useRef<symbol | null>(null);
  const settingsRetryRef = useRef<RetriableAppSettingsMutationInput | null>(null);

  const [settingsSnapshot, setSettingsSnapshot] = useState<AppSettingsSnapshot | null>(null);
  const [settingsLoading, setSettingsLoading] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [showingRetainedSettings, setShowingRetainedSettings] = useState(false);
  const [settingsMutationPending, setSettingsMutationPending] = useState(false);
  const [settingsMutationError, setSettingsMutationError] = useState<string | null>(null);
  const [settingsMutationRetryAvailable, setSettingsMutationRetryAvailable] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  // The update half owns its own state, refs and callbacks; the parent injects only the
  // infrastructure the two halves share, and keeps the activation effect and the resets
  // that span both (see `useAppUpdateState` for why the seam falls exactly here).
  const {
    updateSnapshot,
    updateLoading,
    updateError,
    showingRetainedUpdate,
    updatePendingAction,
    updateActionError,
    updateRetryAvailable,
    refreshUpdate,
    checkForUpdates,
    downloadUpdate,
    retryUpdateAction,
    cancelUpdateWork,
    clearUpdateSnapshot,
  } = useAppUpdateState({ controller, activeRef, requestEpoch, t, setFeedback });

  const commitSettingsSnapshot = useCallback((next: AppSettingsSnapshot) => {
    const detached = cloneAppSettingsSnapshot(next);
    settingsSnapshotRef.current = detached;
    setSettingsSnapshot(detached);
    setSettingsError(null);
    setShowingRetainedSettings(false);
    const retry = settingsRetryRef.current;
    if (retry && retry.expectedRevision !== detached.revision) {
      settingsRetryRef.current = null;
      setSettingsMutationRetryAvailable(false);
    }
  }, []);

  const refreshSettings = useCallback(async (): Promise<boolean> => {
    if (!activeRef.current || settingsMutationTokenRef.current || settingsLoadTokenRef.current) return false;
    const token = Symbol('app-settings-load');
    const epoch = requestEpoch.current();
    settingsLoadTokenRef.current = token;
    setSettingsLoading(true);
    setSettingsError(null);
    try {
      const next = await controller.loadSettings();
      if (!next || settingsLoadTokenRef.current !== token
        || !requestEpoch.isCurrent(epoch) || !activeRef.current) {
        return false;
      }
      commitSettingsSnapshot(next);
      return true;
    } catch {
      if (settingsLoadTokenRef.current === token
        && requestEpoch.isCurrent(epoch) && activeRef.current) {
        setSettingsError(t('appSettings.error.settingsLoad'));
        setShowingRetainedSettings(settingsSnapshotRef.current !== null);
      }
      return false;
    } finally {
      if (settingsLoadTokenRef.current === token) {
        settingsLoadTokenRef.current = null;
        setSettingsLoading(false);
      }
    }
  }, [commitSettingsSnapshot, controller, t]);

  const mutateSettings = useCallback(async (
    input: AppSettingsMutationInput,
  ): Promise<boolean> => {
    const current = settingsSnapshotRef.current;
    if (!activeRef.current || !current || settingsLoadTokenRef.current || settingsMutationTokenRef.current
      || input.expectedRevision !== current.revision) {
      return false;
    }
    const token = Symbol('app-settings-mutation');
    const epoch = requestEpoch.current();
    settingsMutationTokenRef.current = token;
    settingsRetryRef.current = null;
    setSettingsMutationPending(true);
    setSettingsMutationError(null);
    setSettingsMutationRetryAvailable(false);
    setFeedback(null);
    try {
      const next = await controller.mutateSettings(input);
      if (!next || settingsMutationTokenRef.current !== token
        || !requestEpoch.isCurrent(epoch) || !activeRef.current) {
        return false;
      }
      commitSettingsSnapshot(next);
      setFeedback(settingsFeedback(input, t));
      return true;
    } catch (cause) {
      if (settingsMutationTokenRef.current === token
        && requestEpoch.isCurrent(epoch) && activeRef.current) {
        const retry = isRetryableFailure(cause)
          ? cloneRetriableAppSettingsMutation(input)
          : null;
        settingsRetryRef.current = retry;
        setSettingsMutationRetryAvailable(retry !== null);
        setSettingsMutationError(t('appSettings.error.settingsSave'));
      }
      return false;
    } finally {
      if (settingsMutationTokenRef.current === token) {
        settingsMutationTokenRef.current = null;
        setSettingsMutationPending(false);
      }
    }
  }, [commitSettingsSnapshot, controller, t]);

  const setTheme = useCallback((theme: AppTheme) => {
    const current = settingsSnapshotRef.current;
    return current
      ? mutateSettings(createAppThemeMutation(current.revision, theme))
      : Promise.resolve(false);
  }, [mutateSettings]);

  const setLanguage = useCallback((language: AppLanguage) => {
    const current = settingsSnapshotRef.current;
    return current
      ? mutateSettings(createAppLanguageMutation(current.revision, language))
      : Promise.resolve(false);
  }, [mutateSettings]);

  const setGeneralPreference = useCallback((
    key: keyof AppGeneralSettings,
    enabled: boolean,
  ) => {
    const current = settingsSnapshotRef.current;
    if (!current) return Promise.resolve(false);
    return mutateSettings(createAppGeneralMutation(current.revision, key, enabled));
  }, [mutateSettings]);

  const setNetworkProxy = useCallback((
    mode: AppNetworkProxyMode,
    url: string,
    password?: string | null,
  ) => {
    const current = settingsSnapshotRef.current;
    if (!current) return Promise.resolve(false);
    return mutateSettings(createAppNetworkMutation(current.revision, mode, url, password));
  }, [mutateSettings]);

  const retrySettingsMutation = useCallback(() => {
    const retry = settingsRetryRef.current;
    const current = settingsSnapshotRef.current;
    if (!retry || !current || retry.expectedRevision !== current.revision) {
      settingsRetryRef.current = null;
      setSettingsMutationRetryAvailable(false);
      return;
    }
    void mutateSettings(retry);
  }, [mutateSettings]);

  const clearFeedback = useCallback(() => setFeedback(null), []);

  const cancelVisibleWork = useCallback(() => {
    requestEpoch.invalidate();
    controller.cancelAll();
    settingsLoadTokenRef.current = null;
    settingsMutationTokenRef.current = null;
    settingsRetryRef.current = null;
    setSettingsLoading(false);
    setSettingsError(null);
    setShowingRetainedSettings(false);
    setSettingsMutationPending(false);
    setSettingsMutationError(null);
    setSettingsMutationRetryAvailable(false);
    // The update half resets its own tokens and slots, in the same order as before, so the
    // parent never has to know which of them exist.
    cancelUpdateWork();
    setFeedback(null);
  }, [cancelUpdateWork, controller]);

  useEffect(() => {
    const replaced = servicesRef.current.settingsService !== settingsService
      || servicesRef.current.updateService !== updateService;
    servicesRef.current = { settingsService, updateService };
    if (replaced) {
      cancelVisibleWork();
      settingsSnapshotRef.current = null;
      setSettingsSnapshot(null);
      // Cleared through the owning hook; the relative order of the two `setState` calls is
      // unchanged, so no render observes a half-cleared pair.
      clearUpdateSnapshot();
    }
    if (!active) {
      cancelVisibleWork();
      return;
    }
    void refreshSettings();
    void refreshUpdate();
    return () => controller.cancelAll();
  }, [
    active,
    cancelVisibleWork,
    controller,
    refreshSettings,
    refreshUpdate,
    settingsService,
    updateService,
  ]);

  return {
    settingsSnapshot,
    updateSnapshot,
    settingsLoading,
    settingsError,
    showingRetainedSettings,
    settingsMutationPending,
    settingsMutationError,
    settingsMutationRetryAvailable,
    updateLoading,
    updateError,
    showingRetainedUpdate,
    updatePendingAction,
    updateActionError,
    updateRetryAvailable,
    feedback,
    refreshSettings,
    refreshUpdate,
    mutateSettings,
    setTheme,
    setLanguage,
    setGeneralPreference,
    setNetworkProxy,
    retrySettingsMutation,
    checkForUpdates,
    downloadUpdate,
    retryUpdateAction,
    clearFeedback,
    cancelVisibleWork,
  };
}

function settingsFeedback(input: AppSettingsMutationInput, t: Translate): string {
  switch (input.action) {
    case 'set-theme':
      return t('appSettings.feedback.theme');
    case 'set-language':
      return t('appSettings.feedback.language');
    case 'set-restore-last-session':
    case 'set-desktop-notifications':
    case 'set-confirm-before-quit':
      return t('appSettings.feedback.general');
    case 'set-network':
      return t('appSettings.feedback.network');
  }
}
