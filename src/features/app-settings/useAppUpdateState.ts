import { useCallback, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';

import { cloneAppUpdateSnapshot, type AppUpdateSnapshot } from '../../domain/appSettings';
import type { AppUpdatePendingAction } from '../../shared/appSettingsState';
import { AppError } from '../../shared/types';
import type { RequestEpoch } from '../../shared/useRequestEpoch';
import type { Translate } from '../../i18n';
import type { AppSettingsController } from './AppSettingsController';

/**
 * The update half of `useAppSettingsState`: the release projection plus the two
 * content-free commands (`check` / `download`) and their retry.
 *
 * The two halves of `useAppSettingsState` never call into each other - every guard here
 * reads only this module's own tokens, and every guard there reads only its own - so an
 * in-flight settings mutation never blocks an update check and vice versa. That is why the
 * split is a move and not a redesign: the read/write lock is per domain, and the seam is
 * exactly where the two locks stop seeing each other.
 *
 * What the halves *do* share is infrastructure, and the parent keeps all of it, because it
 * is the only scope that can: one `AppSettingsController` (its per-domain epochs are what
 * make the two independent locks work), the `activeRef` activation gate, the request epoch,
 * the translator, and the single `feedback` slot both halves write. The parent injects
 * `setFeedback` rather than this module owning a second banner, and it keeps the activation
 * effect and `cancelVisibleWork`, which necessarily span both halves. For those two reset
 * paths this module exposes `cancelUpdateWork` / `clearUpdateSnapshot` instead of hiding
 * them behind the effect: the parent must be able to clear the update projection on its own
 * schedule, at the same points it cleared it before.
 *
 * Retry is revision-bound on purpose. The descriptor carries the `expectedRevision` the
 * original action was issued against, so a retry races the same guard as any other stale
 * command, and `retryUpdateAction` drops the intent as soon as the snapshot revision has
 * moved past it rather than replaying it against newer state.
 */

interface AppUpdateRetryDescriptor {
  action: AppUpdatePendingAction;
  expectedRevision: number;
}

export interface AppUpdateStateInput {
  /** Shared with the settings half; its `cancelAll` invalidates both domains at once. */
  controller: AppSettingsController;
  /** Written by the parent on every render, so this module must hold the parent's ref. */
  activeRef: MutableRefObject<boolean>;
  /** Stable across renders by contract, which is why it stays out of the dependency arrays. */
  requestEpoch: RequestEpoch;
  t: Translate;
  /**
   * The parent's single feedback slot, shared with the settings half. A `useState` setter,
   * so it is stable and also stays out of the dependency arrays.
   */
  setFeedback: (message: string | null) => void;
}

export interface AppUpdateState {
  updateSnapshot: AppUpdateSnapshot | null;
  updateLoading: boolean;
  updateError: string | null;
  showingRetainedUpdate: boolean;
  updatePendingAction: AppUpdatePendingAction | null;
  updateActionError: string | null;
  updateRetryAvailable: boolean;
  refreshUpdate: () => Promise<boolean>;
  checkForUpdates: () => Promise<boolean>;
  downloadUpdate: () => Promise<boolean>;
  retryUpdateAction: () => void;
  /** Update half of the parent's `cancelVisibleWork`; `controller.cancelAll()` stays there. */
  cancelUpdateWork: () => void;
  /** Update half of the parent's service-replacement reset: drops the projection. */
  clearUpdateSnapshot: () => void;
}

export function useAppUpdateState({
  controller,
  activeRef,
  requestEpoch,
  t,
  setFeedback,
}: AppUpdateStateInput): AppUpdateState {
  const updateSnapshotRef = useRef<AppUpdateSnapshot | null>(null);
  const updateLoadTokenRef = useRef<symbol | null>(null);
  const updateActionTokenRef = useRef<symbol | null>(null);
  const updateRetryRef = useRef<AppUpdateRetryDescriptor | null>(null);

  const [updateSnapshot, setUpdateSnapshot] = useState<AppUpdateSnapshot | null>(null);
  const [updateLoading, setUpdateLoading] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [showingRetainedUpdate, setShowingRetainedUpdate] = useState(false);
  const [updatePendingAction, setUpdatePendingAction] = useState<AppUpdatePendingAction | null>(null);
  const [updateActionError, setUpdateActionError] = useState<string | null>(null);
  const [updateRetryAvailable, setUpdateRetryAvailable] = useState(false);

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

  const refreshUpdate = useCallback(async (): Promise<boolean> => {
    if (!activeRef.current || updateActionTokenRef.current || updateLoadTokenRef.current) return false;
    const token = Symbol('app-update-load');
    const epoch = requestEpoch.current();
    updateLoadTokenRef.current = token;
    setUpdateLoading(true);
    setUpdateError(null);
    try {
      const next = await controller.loadUpdate();
      if (!next || updateLoadTokenRef.current !== token
        || !requestEpoch.isCurrent(epoch) || !activeRef.current) {
        return false;
      }
      commitUpdateSnapshot(next);
      return true;
    } catch {
      if (updateLoadTokenRef.current === token
        && requestEpoch.isCurrent(epoch) && activeRef.current) {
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
    const epoch = requestEpoch.current();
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
        || !requestEpoch.isCurrent(epoch) || !activeRef.current) {
        return false;
      }
      commitUpdateSnapshot(next);
      setFeedback(action === 'check' ? t('appSettings.feedback.updateChecked') : t('appSettings.feedback.updateDownloaded'));
      return true;
    } catch (cause) {
      if (updateActionTokenRef.current === token
        && requestEpoch.isCurrent(epoch) && activeRef.current) {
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

  const cancelUpdateWork = useCallback(() => {
    updateLoadTokenRef.current = null;
    updateActionTokenRef.current = null;
    updateRetryRef.current = null;
    setUpdateLoading(false);
    setUpdateError(null);
    setShowingRetainedUpdate(false);
    setUpdatePendingAction(null);
    setUpdateActionError(null);
    setUpdateRetryAvailable(false);
  }, []);

  const clearUpdateSnapshot = useCallback(() => {
    updateSnapshotRef.current = null;
    setUpdateSnapshot(null);
  }, []);

  return {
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
  };
}

/**
 * Whether a failed command is worth replaying.
 *
 * Pure and state-free, and the settings half classifies its failures with the same policy,
 * so it is exported here rather than duplicated: the parent imports it back instead of this
 * module importing from the parent, which would make the two modules depend on each other.
 */
export function isRetryableFailure(cause: unknown): boolean {
  return !(cause instanceof AppError
    && (cause.code === 'VALIDATION_ERROR'
      || cause.code === 'NOT_FOUND'
      || cause.code === 'PERMISSION_DENIED'
      || cause.code === 'UNSUPPORTED_OPERATION'));
}
