import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { HookService } from '../../contracts/HookService';
import type { ConfirmPort } from '../../contracts/PlatformPort';
import type { SystemToolSettingsService } from '../../contracts/SystemToolSettingsService';
import {
  cloneHookMutation,
  cloneHookSnapshot,
  cloneSystemToolSettingsMutation,
  cloneSystemToolSettingsSnapshot,
  createHookEnabledInput,
  createHookResetInput,
  createSystemToolPermissionInput,
  createSystemToolResetInput,
  type HookId,
  type HookSettingsMutationInput,
  type HookSnapshot,
  type SystemToolId,
  type SystemToolPermission,
  type SystemToolSettingsMutationInput,
  type SystemToolSettingsSnapshot,
} from '../../domain/systemTools';
import type { SystemToolsState } from '../../shared/systemToolsState';
import { isAppErrorInstance } from '../../shared/safeErrorMessage';
import { SystemToolsController } from './SystemToolsController';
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
  const projectionEpochRef = useRef(0);
  const systemToolsSnapshotRef = useRef<SystemToolSettingsSnapshot | null>(null);
  const hooksSnapshotRef = useRef<HookSnapshot | null>(null);
  const systemToolsLoadTokenRef = useRef<symbol | null>(null);
  const systemToolsMutationTokenRef = useRef<symbol | null>(null);
  const hooksLoadTokenRef = useRef<symbol | null>(null);
  const hooksMutationTokenRef = useRef<symbol | null>(null);
  const systemToolsRetryRef = useRef<SystemToolSettingsMutationInput | null>(null);
  const hooksRetryRef = useRef<HookSettingsMutationInput | null>(null);

  const [systemToolsSnapshot, setSystemToolsSnapshot] = useState<SystemToolSettingsSnapshot | null>(null);
  const [hooksSnapshot, setHooksSnapshot] = useState<HookSnapshot | null>(null);
  const [systemToolsLoading, setSystemToolsLoading] = useState(false);
  const [systemToolsError, setSystemToolsError] = useState<string | null>(null);
  const [showingRetainedSystemTools, setShowingRetainedSystemTools] = useState(false);
  const [systemToolsMutationPending, setSystemToolsMutationPending] = useState(false);
  const [systemToolsMutationError, setSystemToolsMutationError] = useState<string | null>(null);
  const [systemToolsMutationRetryAvailable, setSystemToolsMutationRetryAvailable] = useState(false);
  const [hooksLoading, setHooksLoading] = useState(false);
  const [hooksError, setHooksError] = useState<string | null>(null);
  const [showingRetainedHooks, setShowingRetainedHooks] = useState(false);
  const [hooksMutationPending, setHooksMutationPending] = useState(false);
  const [hooksMutationError, setHooksMutationError] = useState<string | null>(null);
  const [hooksMutationRetryAvailable, setHooksMutationRetryAvailable] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [viewResetVersion, setViewResetVersion] = useState(0);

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

  const commitHooksSnapshot = useCallback((next: HookSnapshot) => {
    const detached = cloneHookSnapshot(next);
    hooksSnapshotRef.current = detached;
    setHooksSnapshot(detached);
    setHooksError(null);
    setShowingRetainedHooks(false);
    const retry = hooksRetryRef.current;
    if (retry && retry.expectedRevision !== detached.revision) {
      hooksRetryRef.current = null;
      setHooksMutationRetryAvailable(false);
    }
  }, []);

  const refreshSystemTools = useCallback(async (): Promise<boolean> => {
    if (!activeRef.current || systemToolsMutationTokenRef.current || systemToolsLoadTokenRef.current) {
      return false;
    }
    const token = Symbol('system-tools-load');
    const epoch = projectionEpochRef.current;
    systemToolsLoadTokenRef.current = token;
    setSystemToolsLoading(true);
    setSystemToolsError(null);
    try {
      const next = await controller.loadSystemTools();
      if (!next || systemToolsLoadTokenRef.current !== token
        || projectionEpochRef.current !== epoch || !activeRef.current) {
        return false;
      }
      commitSystemToolsSnapshot(next);
      return true;
    } catch (cause) {
      if (systemToolsLoadTokenRef.current === token
        && projectionEpochRef.current === epoch && activeRef.current) {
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

  const refreshHooks = useCallback(async (): Promise<boolean> => {
    if (!activeRef.current || hooksMutationTokenRef.current || hooksLoadTokenRef.current) return false;
    const token = Symbol('hooks-load');
    const epoch = projectionEpochRef.current;
    hooksLoadTokenRef.current = token;
    setHooksLoading(true);
    setHooksError(null);
    try {
      const next = await controller.loadHooks();
      if (!next || hooksLoadTokenRef.current !== token
        || projectionEpochRef.current !== epoch || !activeRef.current) {
        return false;
      }
      commitHooksSnapshot(next);
      return true;
    } catch (cause) {
      if (hooksLoadTokenRef.current === token
        && projectionEpochRef.current === epoch && activeRef.current) {
        setHooksError(t('systemTools.error.hooksLoad'));
        setShowingRetainedHooks(hooksSnapshotRef.current !== null);
      }
      return false;
    } finally {
      if (hooksLoadTokenRef.current === token) {
        hooksLoadTokenRef.current = null;
        setHooksLoading(false);
      }
    }
  }, [commitHooksSnapshot, controller, t]);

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
    const epoch = projectionEpochRef.current;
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
          || projectionEpochRef.current !== epoch || !activeRef.current
          || systemToolsSnapshotRef.current?.revision !== input.expectedRevision) {
          return false;
        }
      }
      const next = input.action === 'set-permission'
        ? await controller.setSystemToolPermission(input)
        : await controller.resetSystemTools(input);
      if (!next || systemToolsMutationTokenRef.current !== token
        || projectionEpochRef.current !== epoch || !activeRef.current) {
        return false;
      }
      commitSystemToolsSnapshot(next);
      setFeedback(t(input.action === 'reset'
        ? 'systemTools.feedback.permissionsReset'
        : 'systemTools.feedback.permissionsUpdated'));
      return true;
    } catch (cause) {
      if (systemToolsMutationTokenRef.current === token
        && projectionEpochRef.current === epoch && activeRef.current) {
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

  const runHooksMutation = useCallback(async (
    input: HookSettingsMutationInput,
    requireConfirmation: boolean,
  ): Promise<boolean> => {
    const current = hooksSnapshotRef.current;
    if (!activeRef.current || !current || hooksLoadTokenRef.current
      || hooksMutationTokenRef.current || input.expectedRevision !== current.revision) {
      return false;
    }
    const token = Symbol(input.action);
    const epoch = projectionEpochRef.current;
    hooksMutationTokenRef.current = token;
    hooksRetryRef.current = null;
    setHooksMutationPending(true);
    setHooksMutationError(null);
    setHooksMutationRetryAvailable(false);
    setFeedback(null);
    try {
      if (requireConfirmation) {
        const persisted = hooksSnapshotRef.current?.capabilities.adapter === 'tauri';
        const confirmed = await confirmPortRef.current.confirm(
          t(persisted
            ? 'systemTools.confirm.hooksReset.persisted'
            : 'systemTools.confirm.hooksReset.mock'),
        );
        if (!confirmed || hooksMutationTokenRef.current !== token
          || projectionEpochRef.current !== epoch || !activeRef.current
          || hooksSnapshotRef.current?.revision !== input.expectedRevision) {
          return false;
        }
      }
      const next = input.action === 'set-enabled'
        ? await controller.setHookEnabled(input)
        : await controller.resetHooks(input);
      if (!next || hooksMutationTokenRef.current !== token
        || projectionEpochRef.current !== epoch || !activeRef.current) {
        return false;
      }
      commitHooksSnapshot(next);
      setFeedback(t(input.action === 'reset'
        ? 'systemTools.feedback.hooksReset'
        : 'systemTools.feedback.hooksUpdated'));
      return true;
    } catch (cause) {
      if (hooksMutationTokenRef.current === token
        && projectionEpochRef.current === epoch && activeRef.current) {
        const retry = isRetryableFailure(cause) ? cloneHookMutation(input) : null;
        hooksRetryRef.current = retry;
        setHooksMutationRetryAvailable(retry !== null);
        setHooksMutationError(t('systemTools.error.hooksSave'));
      }
      return false;
    } finally {
      if (hooksMutationTokenRef.current === token) {
        hooksMutationTokenRef.current = null;
        setHooksMutationPending(false);
      }
    }
  }, [commitHooksSnapshot, controller, t]);

  const setPermission = useCallback((toolId: SystemToolId, permission: SystemToolPermission) => {
    const current = systemToolsSnapshotRef.current;
    return current
      ? runSystemToolsMutation(
        createSystemToolPermissionInput(current.revision, toolId, permission),
        false,
      )
      : Promise.resolve(false);
  }, [runSystemToolsMutation]);

  const setHookEnabled = useCallback((hookId: HookId, enabled: boolean) => {
    const current = hooksSnapshotRef.current;
    return current
      ? runHooksMutation(createHookEnabledInput(current.revision, hookId, enabled), false)
      : Promise.resolve(false);
  }, [runHooksMutation]);

  const resetSystemTools = useCallback(() => {
    const current = systemToolsSnapshotRef.current;
    return current
      ? runSystemToolsMutation(createSystemToolResetInput(current.revision), true)
      : Promise.resolve(false);
  }, [runSystemToolsMutation]);

  const resetHooks = useCallback(() => {
    const current = hooksSnapshotRef.current;
    return current
      ? runHooksMutation(createHookResetInput(current.revision), true)
      : Promise.resolve(false);
  }, [runHooksMutation]);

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

  const retryHooksMutation = useCallback(() => {
    const retry = hooksRetryRef.current;
    const current = hooksSnapshotRef.current;
    if (!retry || !current || retry.expectedRevision !== current.revision) {
      hooksRetryRef.current = null;
      setHooksMutationRetryAvailable(false);
      return;
    }
    void runHooksMutation(retry, retry.action === 'reset');
  }, [runHooksMutation]);

  const clearFeedback = useCallback(() => setFeedback(null), []);

  const invalidatePendingWork = useCallback(() => {
    projectionEpochRef.current += 1;
    controller.cancelAll();
    systemToolsLoadTokenRef.current = null;
    systemToolsMutationTokenRef.current = null;
    hooksLoadTokenRef.current = null;
    hooksMutationTokenRef.current = null;
  }, [controller]);

  const cancelVisibleWork = useCallback(() => {
    invalidatePendingWork();
    systemToolsRetryRef.current = null;
    hooksRetryRef.current = null;
    setSystemToolsLoading(false);
    setSystemToolsError(null);
    setShowingRetainedSystemTools(false);
    setSystemToolsMutationPending(false);
    setSystemToolsMutationError(null);
    setSystemToolsMutationRetryAvailable(false);
    setHooksLoading(false);
    setHooksError(null);
    setShowingRetainedHooks(false);
    setHooksMutationPending(false);
    setHooksMutationError(null);
    setHooksMutationRetryAvailable(false);
    setFeedback(null);
  }, [invalidatePendingWork]);

  useEffect(() => {
    const replaced = servicesRef.current.systemToolSettingsService !== systemToolSettingsService
      || servicesRef.current.hookService !== hookService;
    servicesRef.current = { systemToolSettingsService, hookService };
    if (replaced) {
      cancelVisibleWork();
      systemToolsSnapshotRef.current = null;
      hooksSnapshotRef.current = null;
      setSystemToolsSnapshot(null);
      setHooksSnapshot(null);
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

function isRetryableFailure(cause: unknown): boolean {
  try {
    return !(isAppErrorInstance(cause)
      && (cause.code === 'VALIDATION_ERROR'
        || cause.code === 'NOT_FOUND'
        || cause.code === 'PERMISSION_DENIED'
        || cause.code === 'UNSUPPORTED_OPERATION'));
  } catch {
    return true;
  }
}
