import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRequestEpoch } from '../../shared/useRequestEpoch';
import type { TunnelService } from '../../contracts/TunnelService';
import type { TunnelWorkspaceSnapshot } from '../../domain/tunnel';
import {
  activeTunnelCount,
  createTunnelInput,
  stopTunnelInput,
} from '../../domain/tunnel';
import {
  createTunnelState,
  type TunnelMutationPending,
  type TunnelState,
} from '../../shared/tunnelState';
import { TunnelController } from './TunnelController';
import { useI18n } from '../../i18n';

export type { TunnelMutationPending, TunnelState } from '../../shared/tunnelState';

export function useTunnelState(
  service: TunnelService,
  workspacePath: string | null,
): TunnelState {
  const { t } = useI18n();
  const controller = useMemo(() => new TunnelController(service), [service]);
  const [snapshot, setSnapshot] = useState<TunnelWorkspaceSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mutationPending, setMutationPending] = useState<TunnelMutationPending>(null);
  const [mutationError, setMutationError] = useState<string | null>(null);
  const snapshotRef = useRef<TunnelWorkspaceSnapshot | null>(null);
  const activeScopeRef = useRef<string | null>(null);
  const requestEpoch = useRequestEpoch();
  const readTokenRef = useRef<symbol | null>(null);
  const mutationTokenRef = useRef<symbol | null>(null);

  const applySnapshot = useCallback((next: TunnelWorkspaceSnapshot) => {
    snapshotRef.current = next;
    setSnapshot(next);
  }, []);

  const refresh = useCallback(async (): Promise<boolean> => {
    const scope = activeScopeRef.current;
    if (!scope || mutationTokenRef.current) return false;
    const scopeEpoch = requestEpoch.current();
    const token = Symbol('tunnel-read');
    readTokenRef.current = token;
    setLoading(true);
    setError(null);
    try {
      const next = await controller.refresh();
      if (
        !next
        || readTokenRef.current !== token
        || !requestEpoch.isCurrent(scopeEpoch)
        || activeScopeRef.current !== scope
      ) return false;
      applySnapshot(next);
      return true;
    } catch {
      if (
        readTokenRef.current === token
        && requestEpoch.isCurrent(scopeEpoch)
        && activeScopeRef.current === scope
      ) setError(t('dock.error.tunnelLoad'));
      return false;
    } finally {
      if (readTokenRef.current === token) {
        readTokenRef.current = null;
        setLoading(false);
      }
    }
  }, [applySnapshot, controller, t]);

  const runMutation = useCallback(async (
    pending: Exclude<TunnelMutationPending, null>,
    execute: (
      currentController: TunnelController,
      currentWorkspace: string,
      currentSnapshot: TunnelWorkspaceSnapshot,
    ) => Promise<TunnelWorkspaceSnapshot | null>,
  ): Promise<boolean> => {
    const scope = activeScopeRef.current;
    const current = snapshotRef.current;
    if (!scope || !current || mutationTokenRef.current || readTokenRef.current) return false;
    const scopeEpoch = requestEpoch.current();
    const token = Symbol(`tunnel-${pending}`);
    mutationTokenRef.current = token;
    setMutationPending(pending);
    setMutationError(null);
    try {
      const next = await execute(controller, scope, current);
      if (
        !next
        || mutationTokenRef.current !== token
        || !requestEpoch.isCurrent(scopeEpoch)
        || activeScopeRef.current !== scope
      ) return false;
      applySnapshot(next);
      return true;
    } catch {
      if (
        mutationTokenRef.current === token
        && requestEpoch.isCurrent(scopeEpoch)
        && activeScopeRef.current === scope
      ) setMutationError(t('dock.error.tunnelMutation'));
      return false;
    } finally {
      if (mutationTokenRef.current === token) {
        mutationTokenRef.current = null;
        setMutationPending(null);
      }
    }
  }, [applySnapshot, controller, t]);

  const createTunnel = useCallback((localPort: number) => runMutation(
    'create',
    (currentController, currentWorkspace, currentSnapshot) => currentController.create(
      createTunnelInput(currentWorkspace, currentSnapshot.revision, localPort),
    ),
  ), [runMutation]);

  const stopTunnel = useCallback((tunnelId: string) => runMutation(
    'stop',
    (currentController, currentWorkspace, currentSnapshot) => currentController.stop(
      stopTunnelInput(currentWorkspace, currentSnapshot.revision, tunnelId),
    ),
  ), [runMutation]);

  useEffect(() => {
    const normalized = workspacePath?.trim() || null;
    requestEpoch.invalidate();
    activeScopeRef.current = normalized;
    controller.setActiveWorkspace(normalized);
    readTokenRef.current = null;
    mutationTokenRef.current = null;
    snapshotRef.current = null;
    setSnapshot(null);
    setLoading(Boolean(normalized));
    setError(null);
    setMutationPending(null);
    setMutationError(null);
    if (normalized) void refresh();
    return () => {
      controller.cancelAll();
      if (activeScopeRef.current === normalized) {
        requestEpoch.invalidate();
        activeScopeRef.current = null;
        readTokenRef.current = null;
        mutationTokenRef.current = null;
      }
    };
  }, [controller, refresh, workspacePath]);

  return createTunnelState(
    workspacePath?.trim() || null,
    snapshot,
    loading,
    error,
    mutationPending,
    mutationError,
    activeTunnelCount(snapshot),
    refresh,
    createTunnel,
    stopTunnel,
  );
}
