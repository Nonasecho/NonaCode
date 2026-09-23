import { useCallback, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';

import type { ConfirmPort } from '../../contracts/PlatformPort';
import {
  cloneHookMutation,
  cloneHookSnapshot,
  createHookEnabledInput,
  createHookResetInput,
  type HookId,
  type HookSettingsMutationInput,
  type HookSnapshot,
} from '../../domain/systemTools';
import { isAppErrorInstance } from '../../shared/safeErrorMessage';
import type { RequestEpoch } from '../../shared/useRequestEpoch';
import type { Translate } from '../../i18n';
import type { SystemToolsController } from './SystemToolsController';

/**
 * The Hook-settings half of `useSystemToolsState`: the hook projection plus the two commands
 * (`set-enabled` / `reset`) and their revision-bound retry.
 *
 * The seam is real and was verified from the code rather than assumed from the symmetry: every
 * guard in this module reads only `hooksLoadTokenRef` / `hooksMutationTokenRef` / `hooksRetryRef`,
 * and every guard in the permissions half reads only its own `systemTools*` counterparts.
 * Neither half calls into the other, so the read/write lock is per domain and a hooks mutation
 * never blocks a permissions load, or the reverse. The seam is exactly where the two locks stop
 * seeing each other.
 *
 * What the halves *do* share is infrastructure, and the parent keeps all of it because it is the
 * only scope that can: one `SystemToolsController` (whose `cancelAll` bumps the epochs of both
 * domains at once), the `activeRef` activation gate, the confirm port ref, the request epoch, the
 * translator, and the single `feedback` slot both halves write. The parent also keeps the
 * activation effect and the two reset paths, which necessarily span both halves; for those this
 * module exposes `cancelHooksWork` / `dropHooksTokens` / `clearHooksSnapshot` instead of hiding
 * them, so the parent clears the hooks projection at the same points and in the same order as
 * before.
 *
 * `dropHooksTokens` is deliberately narrower than `cancelHooksWork`: the activation effect's
 * cleanup also runs while the component is still mounted (an effect re-run), and there it must
 * only stop accepting late results, not reset the visible slots.
 *
 * `confirmPortRef` is injected as a ref rather than a value so the mutation callbacks can keep
 * their original dependency arrays; the parent rewrites it on every render.
 *
 * Retry is revision-bound on purpose: the descriptor carries the `expectedRevision` the original
 * action was issued against, so a retry races the same guard as any other stale command, and
 * `retryHooksMutation` drops the intent once the snapshot has moved past it instead of replaying
 * it against newer state.
 */

export interface HookSettingsStateInput {
  /** Shared with the permissions half; its `cancelAll` invalidates both domains at once. */
  controller: SystemToolsController;
  /** Written by the parent on every render, so this module must hold the parent's ref. */
  activeRef: MutableRefObject<boolean>;
  /** Written by the parent on every render; held by reference to keep the dep arrays verbatim. */
  confirmPortRef: MutableRefObject<ConfirmPort>;
  /** Stable across renders by contract, which is why it stays out of the dependency arrays. */
  requestEpoch: RequestEpoch;
  t: Translate;
  /**
   * The parent's single feedback slot, shared with the permissions half. A `useState` setter, so
   * it is stable and also stays out of the dependency arrays.
   */
  setFeedback: (message: string | null) => void;
}

export interface HookSettingsState {
  hooksSnapshot: HookSnapshot | null;
  hooksLoading: boolean;
  hooksError: string | null;
  showingRetainedHooks: boolean;
  hooksMutationPending: boolean;
  hooksMutationError: string | null;
  hooksMutationRetryAvailable: boolean;
  refreshHooks: () => Promise<boolean>;
  setHookEnabled: (hookId: HookId, enabled: boolean) => Promise<boolean>;
  resetHooks: () => Promise<boolean>;
  retryHooksMutation: () => void;
  /** Hooks half of the parent's `cancelVisibleWork`: tokens, retry intent and every visible slot. */
  cancelHooksWork: () => void;
  /** Hooks half of the parent's `invalidatePendingWork`: the in-flight tokens only. */
  dropHooksTokens: () => void;
  /** Hooks half of the parent's service-replacement reset: drops the projection. */
  clearHooksSnapshot: () => void;
}

export function useHookSettingsState({
  controller,
  activeRef,
  confirmPortRef,
  requestEpoch,
  t,
  setFeedback,
}: HookSettingsStateInput): HookSettingsState {
  const hooksSnapshotRef = useRef<HookSnapshot | null>(null);
  const hooksLoadTokenRef = useRef<symbol | null>(null);
  const hooksMutationTokenRef = useRef<symbol | null>(null);
  const hooksRetryRef = useRef<HookSettingsMutationInput | null>(null);

  const [hooksSnapshot, setHooksSnapshot] = useState<HookSnapshot | null>(null);
  const [hooksLoading, setHooksLoading] = useState(false);
  const [hooksError, setHooksError] = useState<string | null>(null);
  const [showingRetainedHooks, setShowingRetainedHooks] = useState(false);
  const [hooksMutationPending, setHooksMutationPending] = useState(false);
  const [hooksMutationError, setHooksMutationError] = useState<string | null>(null);
  const [hooksMutationRetryAvailable, setHooksMutationRetryAvailable] = useState(false);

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

  const refreshHooks = useCallback(async (): Promise<boolean> => {
    if (!activeRef.current || hooksMutationTokenRef.current || hooksLoadTokenRef.current) return false;
    const token = Symbol('hooks-load');
    const epoch = requestEpoch.current();
    hooksLoadTokenRef.current = token;
    setHooksLoading(true);
    setHooksError(null);
    try {
      const next = await controller.loadHooks();
      if (!next || hooksLoadTokenRef.current !== token
        || !requestEpoch.isCurrent(epoch) || !activeRef.current) {
        return false;
      }
      commitHooksSnapshot(next);
      return true;
    } catch (cause) {
      if (hooksLoadTokenRef.current === token
        && requestEpoch.isCurrent(epoch) && activeRef.current) {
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
    const epoch = requestEpoch.current();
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
          || !requestEpoch.isCurrent(epoch) || !activeRef.current
          || hooksSnapshotRef.current?.revision !== input.expectedRevision) {
          return false;
        }
      }
      const next = input.action === 'set-enabled'
        ? await controller.setHookEnabled(input)
        : await controller.resetHooks(input);
      if (!next || hooksMutationTokenRef.current !== token
        || !requestEpoch.isCurrent(epoch) || !activeRef.current) {
        return false;
      }
      commitHooksSnapshot(next);
      setFeedback(t(input.action === 'reset'
        ? 'systemTools.feedback.hooksReset'
        : 'systemTools.feedback.hooksUpdated'));
      return true;
    } catch (cause) {
      if (hooksMutationTokenRef.current === token
        && requestEpoch.isCurrent(epoch) && activeRef.current) {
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

  const setHookEnabled = useCallback((hookId: HookId, enabled: boolean) => {
    const current = hooksSnapshotRef.current;
    return current
      ? runHooksMutation(createHookEnabledInput(current.revision, hookId, enabled), false)
      : Promise.resolve(false);
  }, [runHooksMutation]);

  const resetHooks = useCallback(() => {
    const current = hooksSnapshotRef.current;
    return current
      ? runHooksMutation(createHookResetInput(current.revision), true)
      : Promise.resolve(false);
  }, [runHooksMutation]);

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

  const dropHooksTokens = useCallback(() => {
    hooksLoadTokenRef.current = null;
    hooksMutationTokenRef.current = null;
  }, []);

  const cancelHooksWork = useCallback(() => {
    // Idempotent when the parent has already called `dropHooksTokens` through
    // `invalidatePendingWork`, which is its only call site.
    dropHooksTokens();
    hooksRetryRef.current = null;
    setHooksLoading(false);
    setHooksError(null);
    setShowingRetainedHooks(false);
    setHooksMutationPending(false);
    setHooksMutationError(null);
    setHooksMutationRetryAvailable(false);
  }, [dropHooksTokens]);

  const clearHooksSnapshot = useCallback(() => {
    hooksSnapshotRef.current = null;
    setHooksSnapshot(null);
  }, []);

  return {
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
  };
}

/**
 * Whether a failed command is worth replaying.
 *
 * Pure and state-free, and the permissions half classifies its failures with the same policy, so
 * it is exported here rather than duplicated: the parent imports it back instead of this module
 * importing from the parent, which would make the two modules depend on each other.
 */
export function isRetryableFailure(cause: unknown): boolean {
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
