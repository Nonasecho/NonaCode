import { useCallback, useMemo, useRef, useState } from 'react';
import type { ComponentProps } from 'react';
import { cloneRetriableAgentSettingsMutation, type AgentSettingsMutationInput, type AgentSettingsSnapshot, type DelegationReceipt, type DelegationRequestInput, type RetriableAgentSettingsMutationInput } from '../../domain/agentSettings';
import { AgentSettingsController } from '../../features/agent-settings/AgentSettingsController';
import { AgentSettingsView } from '../../features/agent-settings/AgentSettingsView';
import { safeErrorMessage } from '../../shared/safeErrorMessage';
import type { Translate } from '../../i18n';
import type { AppServices } from '../createAppServices';

/**
 * State for the agent settings panel (catalog plus the delegation test).
 *
 * The third settings panel to leave the shell, and the first with no outward edge at all:
 * the delegation receipt is only ever rendered by `AgentSettingsView`, so nothing outside
 * this cluster reads it and the hook needs no input beyond the services and the translator.
 *
 * The shell keeps two handoffs: `cancelWork` (settings-section change and navigating away),
 * `refresh` (the activation effect) and `error` / `dismissErrors` for the single
 * notification banner that aggregates every screen's failures.
 */
export interface AgentSettingsStateInput {
  services: AppServices;
  t: Translate;
}

export interface AgentSettingsState {
  viewProps: ComponentProps<typeof AgentSettingsView>;
  /** Read, mutation and delegation failures, for the shell's aggregated notification. */
  error: string | null;
  dismissErrors: () => void;
  /** Drops in-flight work; called on settings-section change and when navigating away. */
  cancelWork: () => void;
  /** Canonical agent read; the shell calls it when the agents section becomes active. */
  refresh: () => Promise<boolean>;
}

export function useAgentSettingsState({
  services,
  t,
}: AgentSettingsStateInput): AgentSettingsState {
  const [agentSettingsSnapshot, setAgentSettingsSnapshot] = useState<AgentSettingsSnapshot | null>(null);
  const [agentSettingsLoading, setAgentSettingsLoading] = useState(false);
  const [agentSettingsError, setAgentSettingsError] = useState<string | null>(null);
  const [agentSettingsMutationPending, setAgentSettingsMutationPending] = useState(false);
  const [agentSettingsMutationError, setAgentSettingsMutationError] = useState<string | null>(null);
  const [agentSettingsMutationRetryInput, setAgentSettingsMutationRetryInput] = useState<RetriableAgentSettingsMutationInput | null>(null);
  const [agentDelegationPending, setAgentDelegationPending] = useState(false);
  const [agentDelegationError, setAgentDelegationError] = useState<string | null>(null);
  const [agentDelegationReceipt, setAgentDelegationReceipt] = useState<DelegationReceipt | null>(null);
  const agentSettingsReadTokenRef = useRef<symbol | null>(null);
  const agentSettingsMutationTokenRef = useRef<symbol | null>(null);
  const agentDelegationTokenRef = useRef<symbol | null>(null);
  const agentSettingsController = useMemo(
    () => new AgentSettingsController(services.agentCatalog, services.delegation),
    [services.agentCatalog, services.delegation],
  );
  const applyAgentSettingsSnapshot = useCallback((snapshot: AgentSettingsSnapshot) => {
    setAgentSettingsSnapshot(snapshot);
    setAgentSettingsError(null);
    setAgentSettingsMutationError(null);
    setAgentSettingsMutationRetryInput(null);
  }, []);

  const refreshAgentSettings = useCallback(async (): Promise<boolean> => {
    const token = Symbol('agent-settings-read');
    agentSettingsReadTokenRef.current = token;
    setAgentSettingsLoading(true);
    setAgentSettingsError(null);
    setAgentDelegationError(null);
    setAgentDelegationReceipt(null);
    try {
      const snapshot = await agentSettingsController.refresh();
      if (snapshot === null || agentSettingsReadTokenRef.current !== token) return false;
      applyAgentSettingsSnapshot(snapshot);
      return true;
    } catch (cause) {
      if (agentSettingsReadTokenRef.current === token) {
        setAgentSettingsError(safeErrorMessage(cause, t('shell.error.agentSettingsLoad'), []));
      }
      return false;
    } finally {
      if (agentSettingsReadTokenRef.current === token) {
        agentSettingsReadTokenRef.current = null;
        setAgentSettingsLoading(false);
      }
    }
  }, [agentSettingsController, applyAgentSettingsSnapshot, t]);

  const mutateAgentSettings = useCallback(async (
    input: AgentSettingsMutationInput,
  ): Promise<boolean> => {
    if (agentSettingsMutationTokenRef.current || agentDelegationTokenRef.current) return false;
    const token = Symbol(input.action);
    agentSettingsMutationTokenRef.current = token;
    setAgentSettingsMutationPending(true);
    setAgentSettingsMutationError(null);
    setAgentSettingsMutationRetryInput(null);
    setAgentDelegationError(null);
    setAgentDelegationReceipt(null);
    try {
      const snapshot = await agentSettingsController.mutate(input);
      if (snapshot === null || agentSettingsMutationTokenRef.current !== token) return false;
      applyAgentSettingsSnapshot(snapshot);
      return true;
    } catch (cause) {
      if (agentSettingsMutationTokenRef.current === token) {
        setAgentSettingsMutationError(safeErrorMessage(cause, t('shell.error.agentSettingsSave'), []));
        setAgentSettingsMutationRetryInput(cloneRetriableAgentSettingsMutation(input));
      }
      return false;
    } finally {
      if (agentSettingsMutationTokenRef.current === token) {
        agentSettingsMutationTokenRef.current = null;
        setAgentSettingsMutationPending(false);
      }
    }
  }, [agentSettingsController, applyAgentSettingsSnapshot, t]);

  const retryAgentSettingsMutation = useCallback(() => {
    if (agentSettingsMutationRetryInput) {
      void mutateAgentSettings(agentSettingsMutationRetryInput);
    }
  }, [agentSettingsMutationRetryInput, mutateAgentSettings]);

  const testAgentDelegation = useCallback(async (
    input: DelegationRequestInput,
  ): Promise<boolean> => {
    if (agentSettingsMutationTokenRef.current || agentDelegationTokenRef.current) return false;
    const token = Symbol('agent-delegation-test');
    agentDelegationTokenRef.current = token;
    setAgentDelegationPending(true);
    setAgentDelegationError(null);
    setAgentDelegationReceipt(null);
    try {
      const receipt = await agentSettingsController.testDelegation(input);
      if (receipt === null || agentDelegationTokenRef.current !== token) return false;
      setAgentDelegationReceipt(receipt);
      return true;
    } catch (cause) {
      if (agentDelegationTokenRef.current === token) {
        setAgentDelegationError(safeErrorMessage(cause, t('shell.error.agentDelegationTest'), []));
      }
      return false;
    } finally {
      if (agentDelegationTokenRef.current === token) {
        agentDelegationTokenRef.current = null;
        setAgentDelegationPending(false);
      }
    }
  }, [agentSettingsController, t]);

  const clearAgentDelegation = useCallback(() => {
    setAgentDelegationError(null);
    setAgentDelegationReceipt(null);
  }, []);

  const cancelAgentSettingsWork = useCallback(() => {
    agentSettingsController.cancelAll();
    agentSettingsReadTokenRef.current = null;
    agentSettingsMutationTokenRef.current = null;
    agentDelegationTokenRef.current = null;
    setAgentSettingsLoading(false);
    setAgentSettingsError(null);
    setAgentSettingsMutationPending(false);
    setAgentSettingsMutationError(null);
    setAgentSettingsMutationRetryInput(null);
    setAgentDelegationPending(false);
    setAgentDelegationError(null);
    setAgentDelegationReceipt(null);
  }, [agentSettingsController]);

  const error = agentSettingsError
    ?? agentSettingsMutationError
    ?? agentDelegationError;

  const dismissErrors = useCallback(() => {
    if (agentSettingsError) setAgentSettingsError(null);
    if (agentSettingsMutationError) setAgentSettingsMutationError(null);
    if (agentDelegationError) setAgentDelegationError(null);
  }, [agentSettingsError, agentSettingsMutationError, agentDelegationError]);

  const viewProps: ComponentProps<typeof AgentSettingsView> = {
    state: {
      snapshot: agentSettingsSnapshot,
      loading: agentSettingsLoading,
      error: agentSettingsError,
      mutationPending: agentSettingsMutationPending,
      mutationError: agentSettingsMutationError,
      mutationRetryAvailable: agentSettingsMutationRetryInput !== null,
      delegationPending: agentDelegationPending,
      delegationError: agentDelegationError,
      delegationReceipt: agentDelegationReceipt,
    },
    actions: {
      onRefresh: () => void refreshAgentSettings(),
      onMutate: mutateAgentSettings,
      onRetryMutation: retryAgentSettingsMutation,
      onTestDelegation: testAgentDelegation,
      onClearDelegation: clearAgentDelegation,
    },
  };

  return {
    viewProps,
    error,
    dismissErrors,
    cancelWork: cancelAgentSettingsWork,
    refresh: refreshAgentSettings,
  };
}
