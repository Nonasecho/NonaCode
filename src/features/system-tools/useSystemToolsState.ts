import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRequestEpoch } from '../../shared/useRequestEpoch';

import type { HookService } from '../../contracts/HookService';
import type { ConfirmPort } from '../../contracts/PlatformPort';
import type { SystemToolSettingsService } from '../../contracts/SystemToolSettingsService';
import {
  cloneSystemToolSettingsMutation,
  cloneSystemToolSettingsSnapshot,
  createSystemToolPermissionInput,
  createSystemToolResetInput,
  type SystemToolId,
  type SystemToolPermission,
  type SystemToolSettingsMutationInput,
  type SystemToolSettingsSnapshot,
} from '../../domain/systemTools';
import type { SystemToolsState } from '../../shared/systemToolsState';
import { SystemToolsController } from './SystemToolsController';
import { isRetryableFailure, useHookSettingsState } from './useHookSettingsState';
import { useI18n } from '../../i18n';

export function useSystemToolsState(
  systemToolSettingsService: SystemToolSettingsService,
  hookService: HookService,
  confirmPort: ConfirmPort,
  active: boolean,
): SystemToolsState {
  const { t } = useI18n();
  const controller = useMemo(
    () => new SystemToolsController(systemToolSettingsService, hookService),
    [hookService, systemToolSettingsService],
  );
  const activeRef = useRef(active);
  activeRef.current = active;
  const confirmPortRef = useRef(confirmPort);
  confirmPortRef.current = confirmPort;
  const servicesRef = useRef({ systemToolSettingsService, hookService });
  const requestEpoch = useRequestEpoch();
  const systemToolsSnapshotRef = useRef<SystemToolSettingsSnapshot | null>(null);
  const systemToolsLoadTokenRef = useRef<symbol | null>(null);
  const systemToolsMutationTokenRef = useRef<symbol | null>(null);
  const systemToolsRetryRef = useRef<SystemToolSettingsMutationInput | null>(null);

  const [systemToolsSnapshot, setSystemToolsSnapshot] = useState<SystemToolSettingsSnapshot | null>(null);
  const [systemToolsLoading, setSystemToolsLoading] = useState(false);
  const [systemToolsError, setSystemToolsError] = useState<string | null>(null);
  const [showingRetainedSystemTools, setShowingRetainedSystemTools] = useState(false);
  const [systemToolsMutationPending, setSystemToolsMutationPending] = useState(false);
  const [systemToolsMutationError, setSystemToolsMutationError] = useState<string | null>(null);
  const [systemToolsMutationRetryAvailable, setSystemToolsMutationRetryAvailable] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [viewResetVersion, setViewResetVersion] = useState(0);

  // The hooks half owns its own state, refs and callbacks; the parent injects only the
  // infrastructure the two halves share, and keeps the activation effect and the resets that
  // span both (see `useHookSettingsState` for why the seam falls exactly here).
  const {
    hooksSnapshot,
    hooksLoading,
    hooksError,
    showingRetainedHooks,
    hooksMutationPending,
    hooksMutationError,
    hooksMutationRetryAvailable,
    refreshHooks,
    setHookEnabled,
    resetHooks,
    retryHooksMutation,
    cancelHooksWork,
    dropHooksTokens,
    clearHooksSnapshot,
  } = useHookSettingsState({ controller, activeRef, confirmPortRef, requestEpoch, t, setFeedback });

  const commitSystemToolsSnapshot = useCallback((next: SystemToolSettingsSnapshot) => {
    const detached = cloneSystemToolSettingsSnapshot(next);
    systemToolsSnapshotRef.current = detached;
    setSystemToolsSnapshot(detached);
    setSystemToolsError(null);
    setShowingRetainedSystemTools(false);
    const retry = systemToolsRetryRef.current;
    if (retry && retry.expectedRevision !== detached.revision) {
      systemToolsRetryRef.current = null;
      setSystemToolsMutationRetryAvailable(false);
    }
  }, []);

  const refreshSystemTools = useCallback(async (): Promise<boolean> => {
    if (!activeRef.current || systemToolsMutationTokenRef.current || systemToolsLoadTokenRef.current) {
      return false;
    }
    const token = Symbol('system-tools-load');
    const epoch = requestEpoch.current();
    systemToolsLoadTokenRef.current = token;
    setSystemToolsLoading(true);
    setSystemToolsError(null);
    try {
      const next = await controller.loadSystemTools();
      if (!next || systemToolsLoadTokenRef.current !== token
        || !requestEpoch.isCurrent(epoch) || !activeRef.current) {
        return false;
      }
      commitSystemToolsSnapshot(next);
      return true;
    } catch (cause) {
      if (systemToolsLoadTokenRef.current === token
        && requestEpoch.isCurrent(epoch) && activeRef.current) {
        setSystemToolsError(t('systemTools.error.permissionsLoad'));
        setShowingRetainedSystemTools(systemToolsSnapshotRef.current !== null);
      }
      return false;
    } finally {
      if (systemToolsLoadTokenRef.current === token) {
        systemToolsLoadTokenRef.current = null;
        setSystemToolsLoading(false);
      }
    }
  }, [commitSystemToolsSnapshot, controller, t]);

  const runSystemToolsMutation = useCallback(async (
    input: SystemToolSettingsMutationInput,
    requireConfirmation: boolean,
  ): Promise<boolean> => {
    const current = systemToolsSnapshotRef.current;
    if (!activeRef.current || !current || systemToolsLoadTokenRef.current
      || systemToolsMutationTokenRef.current || input.expectedRevision !== current.revision) {
      return false;
    }
    const token = Symbol(input.action);
    const epoch = requestEpoch.current();
    systemToolsMutationTokenRef.current = token;
    systemToolsRetryRef.current = null;
    setSystemToolsMutationPending(true);
    setSystemToolsMutationError(null);
    setSystemToolsMutationRetryAvailable(false);
    setFeedback(null);
    try {
      if (requireConfirmation) {
        const persisted = systemToolsSnapshotRef.current?.capabilities.adapter === 'tauri';
        const confirmed = await confirmPortRef.current.confirm(
          t(persisted
            ? 'systemTools.confirm.permissionsReset.persisted'
            : 'systemTools.confirm.permissionsReset.mock'),
        );
        if (!confirmed || systemToolsMutationTokenRef.current !== token
          || !requestEpoch.isCurrent(epoch) || !activeRef.current
          || systemToolsSnapshotRef.current?.revision !== input.expectedRevision) {
          return false;
        }
      }
      const next = input.action === 'set-permission'
        ? await controller.setSystemToolPermission(input)
        : await controller.resetSystemTools(input);
      if (!next || systemToolsMutationTokenRef.current !== token
        || !requestEpoch.isCurrent(epoch) || !activeRef.current) {
        return false;
      }
      commitSystemToolsSnapshot(next);
      setFeedback(t(input.action === 'reset'
        ? 'systemTools.feedback.permissionsReset'
        : 'systemTools.feedback.permissionsUpdated'));
      return true;
    } catch (cause) {
      if (systemToolsMutationTokenRef.current === token
        && requestEpoch.isCurrent(epoch) && activeRef.current) {
        const retry = isRetryableFailure(cause)
          ? cloneSystemToolSettingsMutation(input)
          : null;
        systemToolsRetryRef.current = retry;
        setSystemToolsMutationRetryAvailable(retry !== null);
        setSystemToolsMutationError(t('systemTools.error.permissionsSave'));
      }
      return false;
    } finally {
      if (systemToolsMutationTokenRef.current === token) {
        systemToolsMutationTokenRef.current = null;
        setSystemToolsMutationPending(false);
      }
    }
  }, [commitSystemToolsSnapshot, controller, t]);

  const setPermission = useCallback((toolId: SystemToolId, permission: SystemToolPermission) => {
    const current = systemToolsSnapshotRef.current;
    return current
      ? runSystemToolsMutation(
        createSystemToolPermissionInput(current.revision, toolId, permission),
        false,
      )
      : Promise.resolve(false);
  }, [runSystemToolsMutation]);

  const resetSystemTools = useCallback(() => {
    const current = systemToolsSnapshotRef.current;
    return current
      ? runSystemToolsMutation(createSystemToolResetInput(current.revision), true)
      : Promise.resolve(false);
  }, [runSystemToolsMutation]);

  const retrySystemToolsMutation = useCallback(() => {
    const retry = systemToolsRetryRef.current;
    const current = systemToolsSnapshotRef.current;
    if (!retry || !current || retry.expectedRevision !== current.revision) {
      systemToolsRetryRef.current = null;
      setSystemToolsMutationRetryAvailable(false);
      return;
    }
    void runSystemToolsMutation(retry, retry.action === 'reset');
  }, [runSystemToolsMutation]);

  const clearFeedback = useCallback(() => setFeedback(null), []);

  const invalidatePendingWork = useCallback(() => {
    requestEpoch.invalidate();
    controller.cancelAll();
    systemToolsLoadTokenRef.current = null;
    systemToolsMutationTokenRef.current = null;
    // The hooks half drops its own tokens here rather than resetting its slots: this path is
    // also the activation effect's cleanup, which runs while the component is still mounted.
    dropHooksTokens();
  }, [controller, dropHooksTokens]);

  const cancelVisibleWork = useCallback(() => {
    invalidatePendingWork();
    systemToolsRetryRef.current = null;
    setSystemToolsLoading(false);
    setSystemToolsError(null);
    setShowingRetainedSystemTools(false);
    setSystemToolsMutationPending(false);
    setSystemToolsMutationError(null);
    setSystemToolsMutationRetryAvailable(false);
    // The hooks half resets its own retry intent and slots, in the same order as before, so the
    // parent never has to know which of them exist.
    cancelHooksWork();
    setFeedback(null);
  }, [cancelHooksWork, invalidatePendingWork]);

  useEffect(() => {
    const replaced = servicesRef.current.systemToolSettingsService !== systemToolSettingsService
      || servicesRef.current.hookService !== hookService;
    servicesRef.current = { systemToolSettingsService, hookService };
    if (replaced) {
      cancelVisibleWork();
      systemToolsSnapshotRef.current = null;
      setSystemToolsSnapshot(null);
      // Cleared through the owning hook; the relative order of the three `setState` calls is
      // unchanged, so no render observes a half-cleared pair.
      clearHooksSnapshot();
      setViewResetVersion((version) => version + 1);
    }
    if (!active) {
      cancelVisibleWork();
      return;
    }
    void refreshSystemTools();
    void refreshHooks();
    return invalidatePendingWork;
  }, [
    active,
    cancelVisibleWork,
    clearHooksSnapshot,
    controller,
    hookService,
    invalidatePendingWork,
    refreshHooks,
    refreshSystemTools,
    systemToolSettingsService,
  ]);

  return {
    viewResetVersion,
    systemToolsSnapshot,
    hooksSnapshot,
    systemToolsLoading,
    systemToolsError,
    showingRetainedSystemTools,
    systemToolsMutationPending,
    systemToolsMutationError,
    systemToolsMutationRetryAvailable,
    hooksLoading,
    hooksError,
    showingRetainedHooks,
    hooksMutationPending,
    hooksMutationError,
    hooksMutationRetryAvailable,
    feedback,
    refreshSystemTools,
    refreshHooks,
    setPermission,
    setHookEnabled,
    resetSystemTools,
    resetHooks,
    retrySystemToolsMutation,
    retryHooksMutation,
    clearFeedback,
    cancelVisibleWork,
  };
}
