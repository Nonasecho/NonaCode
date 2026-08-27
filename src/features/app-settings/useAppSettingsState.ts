import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { AppSettingsService } from '../../contracts/AppSettingsService';
import type { AppUpdateService } from '../../contracts/AppUpdateService';
import {
  cloneAppSettingsSnapshot,
  cloneAppUpdateSnapshot,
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
  type AppUpdateSnapshot,
  type RetriableAppSettingsMutationInput,
} from '../../domain/appSettings';
import type {
  AppSettingsState,
  AppUpdatePendingAction,
} from '../../shared/appSettingsState';
import { AppError } from '../../shared/types';
import { AppSettingsController } from './AppSettingsController';
import { useI18n, type Translate } from '../../i18n';

interface AppUpdateRetryDescriptor {
  action: AppUpdatePendingAction;
  expectedRevision: number;
}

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
  const projectionEpochRef = useRef(0);
  const settingsSnapshotRef = useRef<AppSettingsSnapshot | null>(null);
  const updateSnapshotRef = useRef<AppUpdateSnapshot | null>(null);
  const settingsLoadTokenRef = useRef<symbol | null>(null);
  const settingsMutationTokenRef = useRef<symbol | null>(null);
  const updateLoadTokenRef = useRef<symbol | null>(null);
  const updateActionTokenRef = useRef<symbol | null>(null);
  const settingsRetryRef = useRef<RetriableAppSettingsMutationInput | null>(null);
  const updateRetryRef = useRef<AppUpdateRetryDescriptor | null>(null);

  const [settingsSnapshot, setSettingsSnapshot] = useState<AppSettingsSnapshot | null>(null);
  const [updateSnapshot, setUpdateSnapshot] = useState<AppUpdateSnapshot | null>(null);
  const [settingsLoading, setSettingsLoading] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [showingRetainedSettings, setShowingRetainedSettings] = useState(false);
  const [settingsMutationPending, setSettingsMutationPending] = useState(false);
  const [settingsMutationError, setSettingsMutationError] = useState<string | null>(null);
  const [settingsMutationRetryAvailable, setSettingsMutationRetryAvailable] = useState(false);
  const [updateLoading, setUpdateLoading] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [showingRetainedUpdate, setShowingRetainedUpdate] = useState(false);
  const [updatePendingAction, setUpdatePendingAction] = useState<AppUpdatePendingAction | null>(null);
  const [updateActionError, setUpdateActionError] = useState<string | null>(null);
  const [updateRetryAvailable, setUpdateRetryAvailable] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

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

  const commitUpdateSnapshot = useCallback((next: AppUpdateSnapshot) => {
    const detached = cloneAppUpdateSnapshot(next);
    updateSnapshotRef.current = detached;
    setUpdateSnapshot(detached);
    setUpdateError(null);
    setShowingRetainedUpdate(false);
    const retry = updateRetryRef.current;
    if (retry && retry.expectedRevision !== detached.revision) {
      updateRetryRef.current = null;
      setUpdateRetryAvailable(false);
    }
  }, []);

  const refreshSettings = useCallback(async (): Promise<boolean> => {
    if (!activeRef.current || settingsMutationTokenRef.current || settingsLoadTokenRef.current) return false;
    const token = Symbol('app-settings-load');
    const epoch = projectionEpochRef.current;
    settingsLoadTokenRef.current = token;
    setSettingsLoading(true);
    setSettingsError(null);
    try {
      const next = await controller.loadSettings();
      if (!next || settingsLoadTokenRef.current !== token
        || projectionEpochRef.current !== epoch || !activeRef.current) {
        return false;
      }
      commitSettingsSnapshot(next);
      return true;
    } catch {
      if (settingsLoadTokenRef.current === token
        && projectionEpochRef.current === epoch && activeRef.current) {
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

  const refreshUpdate = useCallback(async (): Promise<boolean> => {
    if (!activeRef.current || updateActionTokenRef.current || updateLoadTokenRef.current) return false;
    const token = Symbol('app-update-load');
    const epoch = projectionEpochRef.current;
    updateLoadTokenRef.current = token;
    setUpdateLoading(true);
    setUpdateError(null);
    try {
      const next = await controller.loadUpdate();
      if (!next || updateLoadTokenRef.current !== token
        || projectionEpochRef.current !== epoch || !activeRef.current) {
        return false;
      }
      commitUpdateSnapshot(next);
      return true;
    } catch {
      if (updateLoadTokenRef.current === token
        && projectionEpochRef.current === epoch && activeRef.current) {
        setUpdateError(t('appSettings.error.updateLoad'));
        setShowingRetainedUpdate(updateSnapshotRef.current !== null);
      }
      return false;
    } finally {
      if (updateLoadTokenRef.current === token) {
        updateLoadTokenRef.current = null;
        setUpdateLoading(false);
      }
    }
  }, [commitUpdateSnapshot, controller, t]);

  const mutateSettings = useCallback(async (
    input: AppSettingsMutationInput,
  ): Promise<boolean> => {
    const current = settingsSnapshotRef.current;
    if (!activeRef.current || !current || settingsLoadTokenRef.current || settingsMutationTokenRef.current
      || input.expectedRevision !== current.revision) {
      return false;
    }
    const token = Symbol('app-settings-mutation');
    const epoch = projectionEpochRef.current;
    settingsMutationTokenRef.current = token;
    settingsRetryRef.current = null;
    setSettingsMutationPending(true);
    setSettingsMutationError(null);
    setSettingsMutationRetryAvailable(false);
    setFeedback(null);
    try {
      const next = await controller.mutateSettings(input);
      if (!next || settingsMutationTokenRef.current !== token
        || projectionEpochRef.current !== epoch || !activeRef.current) {
        return false;
      }
      commitSettingsSnapshot(next);
      setFeedback(settingsFeedback(input, t));
      return true;
    } catch (cause) {
      if (settingsMutationTokenRef.current === token
        && projectionEpochRef.current === epoch && activeRef.current) {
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

  const runUpdateAction = useCallback(async (
    action: AppUpdatePendingAction,
    descriptor?: AppUpdateRetryDescriptor,
  ): Promise<boolean> => {
    const current = updateSnapshotRef.current;
    if (!activeRef.current || !current || updateLoadTokenRef.current || updateActionTokenRef.current) return false;
    const input = {
      expectedRevision: descriptor?.expectedRevision ?? current.revision,
    };
    if (input.expectedRevision !== current.revision) return false;
    const token = Symbol('app-update-action');
    const epoch = projectionEpochRef.current;
    updateActionTokenRef.current = token;
    updateRetryRef.current = null;
    setUpdatePendingAction(action);
    setUpdateActionError(null);
    setUpdateRetryAvailable(false);
    setFeedback(null);
    try {
      const next = action === 'check'
        ? await controller.checkForUpdates(input)
        : await controller.downloadUpdate(input);
      if (!next || updateActionTokenRef.current !== token
        || projectionEpochRef.current !== epoch || !activeRef.current) {
        return false;
      }
      commitUpdateSnapshot(next);
      setFeedback(action === 'check' ? t('appSettings.feedback.updateChecked') : t('appSettings.feedback.updateDownloaded'));
      return true;
    } catch (cause) {
      if (updateActionTokenRef.current === token
        && projectionEpochRef.current === epoch && activeRef.current) {
        const retry = isRetryableFailure(cause)
          ? { action, expectedRevision: input.expectedRevision }
          : null;
        updateRetryRef.current = retry;
        setUpdateRetryAvailable(retry !== null);
        setUpdateActionError(
          action === 'check' ? t('appSettings.error.updateCheck') : t('appSettings.error.updateDownload'),
        );
      }
      return false;
    } finally {
      if (updateActionTokenRef.current === token) {
        updateActionTokenRef.current = null;
        setUpdatePendingAction(null);
      }
    }
  }, [commitUpdateSnapshot, controller, t]);

  const checkForUpdates = useCallback(
    () => runUpdateAction('check'),
    [runUpdateAction],
  );
  const downloadUpdate = useCallback(
    () => runUpdateAction('download'),
    [runUpdateAction],
  );

  const retryUpdateAction = useCallback(() => {
    const retry = updateRetryRef.current;
    const current = updateSnapshotRef.current;
    if (!retry || !current || retry.expectedRevision !== current.revision) {
      updateRetryRef.current = null;
      setUpdateRetryAvailable(false);
      return;
    }
    void runUpdateAction(retry.action, retry);
  }, [runUpdateAction]);

  const clearFeedback = useCallback(() => setFeedback(null), []);

  const cancelVisibleWork = useCallback(() => {
    projectionEpochRef.current += 1;
    controller.cancelAll();
    settingsLoadTokenRef.current = null;
    settingsMutationTokenRef.current = null;
    updateLoadTokenRef.current = null;
    updateActionTokenRef.current = null;
    settingsRetryRef.current = null;
    updateRetryRef.current = null;
    setSettingsLoading(false);
    setSettingsError(null);
    setShowingRetainedSettings(false);
    setSettingsMutationPending(false);
    setSettingsMutationError(null);
    setSettingsMutationRetryAvailable(false);
    setUpdateLoading(false);
    setUpdateError(null);
    setShowingRetainedUpdate(false);
    setUpdatePendingAction(null);
    setUpdateActionError(null);
    setUpdateRetryAvailable(false);
    setFeedback(null);
  }, [controller]);

  useEffect(() => {
    const replaced = servicesRef.current.settingsService !== settingsService
      || servicesRef.current.updateService !== updateService;
    servicesRef.current = { settingsService, updateService };
    if (replaced) {
      cancelVisibleWork();
      settingsSnapshotRef.current = null;
      updateSnapshotRef.current = null;
      setSettingsSnapshot(null);
      setUpdateSnapshot(null);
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

function isRetryableFailure(cause: unknown): boolean {
  return !(cause instanceof AppError
    && (cause.code === 'VALIDATION_ERROR'
      || cause.code === 'NOT_FOUND'
      || cause.code === 'PERMISSION_DENIED'
      || cause.code === 'UNSUPPORTED_OPERATION'));
}
