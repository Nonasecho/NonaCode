import { act, renderHook, waitFor } from '@testing-library/react';
import { useMemo, useRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import type { ConfirmPort } from '../../contracts/PlatformPort';
import type { HookSnapshot } from '../../domain/systemTools';
import { MockSystemToolsStore } from '../../mocks/MockSystemToolsStore';
import { createHookSnapshotFixture } from '../../mocks/fixtures/systemToolsFixtures';
import { ScenarioRuntime } from '../../mocks/scenarioRuntime';
import { MockHookService } from '../../services/MockHookService';
import { MockSystemToolSettingsService } from '../../services/MockSystemToolSettingsService';
import { useI18n } from '../../i18n';
import { AppError } from '../../shared/types';
import { useRequestEpoch } from '../../shared/useRequestEpoch';
import { SystemToolsController } from './SystemToolsController';
import { useHookSettingsState } from './useHookSettingsState';

/**
 * Direct coverage for the extracted hooks half. The parent's own test exercises this domain
 * through `useSystemToolsState`, but it never drives the three work-control entry points the
 * parent uses for its reset paths (`cancelHooksWork` / `dropHooksTokens` / `clearHooksSnapshot`),
 * so those are pinned here.
 */
describe('useHookSettingsState', () => {
  it('loads only while active and applies a hook switch with feedback', async () => {
    const services = createServices();
    const load = vi.spyOn(services.hooks, 'load');
    const { result, rerender } = renderHook(
      ({ active }) => useHarness(services, active),
      { initialProps: { active: false } },
    );
    await act(async () => {
      expect(await result.current.state.refreshHooks()).toBe(false);
    });
    expect(load).not.toHaveBeenCalled();
    expect(result.current.state.hooksSnapshot).toBeNull();

    act(() => rerender({ active: true }));
    await act(async () => {
      expect(await result.current.state.refreshHooks()).toBe(true);
    });
    expect(result.current.state.hooksSnapshot?.revision).toBe(1);

    await act(async () => {
      expect(await result.current.state.setHookEnabled('after-assistant-response', true)).toBe(true);
    });
    expect(result.current.state.hooksSnapshot?.revision).toBe(2);
    expect(result.current.state.hooksSnapshot?.hooks
      .find((hook) => hook.id === 'after-assistant-response')?.enabled).toBe(true);
    expect(result.current.feedback).toBe('Hook 开关已更新');
  });

  it('keeps the retry intent revision-bound and classifies failures like the parent', async () => {
    const services = createServices();
    const { result } = renderHook(() => useHarness(services, true));
    await act(async () => {
      await result.current.state.refreshHooks();
    });

    services.runtime.injectError('hooks.setEnabled', new Error('private hook payload'));
    await act(async () => {
      expect(await result.current.state.setHookEnabled('after-assistant-response', true)).toBe(false);
    });
    expect(result.current.state.hooksMutationError).toBe('无法保存 Hooks 配置');
    expect(result.current.state.hooksMutationError).not.toContain('private hook payload');
    expect(result.current.state.hooksMutationRetryAvailable).toBe(true);
    expect(result.current.feedback).toBeNull();

    services.runtime.clearError('hooks.setEnabled');
    act(() => result.current.state.retryHooksMutation());
    await waitFor(() => expect(result.current.state.hooksSnapshot?.revision).toBe(2));
    expect(result.current.state.hooksMutationRetryAvailable).toBe(false);

    // A hostile `AppError` proxy that throws while `code` is read is still retryable, because
    // the classifier has to fail open rather than let the trap escape.
    const hostileError = new Proxy(new AppError('VALIDATION_ERROR', 'private payload'), {
      get(target, property, receiver) {
        if (property === 'code') throw new Error('private proxy trap');
        return Reflect.get(target, property, receiver);
      },
    });
    services.runtime.injectError('hooks.setEnabled', hostileError);
    await act(async () => {
      expect(await result.current.state.setHookEnabled('before-tool-call', false)).toBe(false);
    });
    expect(result.current.state.hooksMutationRetryAvailable).toBe(true);

    // A non-retryable code drops the intent instead of replaying it.
    services.runtime.injectError('hooks.setEnabled', new AppError('NOT_FOUND', 'missing hook'));
    await act(async () => {
      expect(await result.current.state.setHookEnabled('before-tool-call', true)).toBe(false);
    });
    expect(result.current.state.hooksMutationRetryAvailable).toBe(false);
  });

  it('requires confirmation for reset and leaves canonical state untouched on cancellation', async () => {
    const services = createServices();
    services.confirm.confirm = vi.fn().mockResolvedValue(false);
    const reset = vi.spyOn(services.hooks, 'reset');
    const { result } = renderHook(() => useHarness(services, true));
    await act(async () => {
      await result.current.state.refreshHooks();
    });
    await act(async () => {
      expect(await result.current.state.setHookEnabled('after-assistant-response', true)).toBe(true);
      expect(await result.current.state.resetHooks()).toBe(false);
    });
    expect(services.confirm.confirm).toHaveBeenCalledTimes(1);
    expect(reset).not.toHaveBeenCalled();
    expect(result.current.state.hooksSnapshot?.revision).toBe(2);
    expect(result.current.state.hooksSnapshot?.hooks
      .find((hook) => hook.id === 'after-assistant-response')?.enabled).toBe(true);
  });

  it('drops a late load result without touching the visible slots, and cancel resets them', async () => {
    const services = createServices();
    let resolveLoad!: (snapshot: HookSnapshot) => void;
    vi.spyOn(services.hooks, 'load').mockImplementationOnce(
      () => new Promise((resolve) => { resolveLoad = resolve; }),
    );
    const { result } = renderHook(() => useHarness(services, true));

    act(() => { void result.current.state.refreshHooks(); });
    await waitFor(() => expect(result.current.state.hooksLoading).toBe(true));

    act(() => result.current.state.dropHooksTokens());
    await act(async () => {
      resolveLoad(createHookSnapshotFixture());
      await Promise.resolve();
    });
    expect(result.current.state.hooksSnapshot).toBeNull();
    // `dropHooksTokens` only stops accepting late results; the visible slots are the parent's
    // `cancelVisibleWork` to reset, exactly as before the split.
    expect(result.current.state.hooksLoading).toBe(true);

    act(() => result.current.state.cancelHooksWork());
    expect(result.current.state.hooksLoading).toBe(false);
    expect(result.current.state.hooksError).toBeNull();
    expect(result.current.state.hooksMutationRetryAvailable).toBe(false);
    expect(result.current.state.hooksMutationPending).toBe(false);
  });

  it('ignores a confirmation that resolves after the tokens were dropped', async () => {
    const services = createServices();
    let resolveConfirmation!: (confirmed: boolean) => void;
    services.confirm.confirm = vi.fn().mockImplementation(
      () => new Promise((resolve) => { resolveConfirmation = resolve; }),
    );
    const reset = vi.spyOn(services.hooks, 'reset');
    const { result } = renderHook(() => useHarness(services, true));
    await act(async () => {
      await result.current.state.refreshHooks();
    });

    let outcome!: Promise<boolean>;
    act(() => {
      outcome = result.current.state.resetHooks();
    });
    await waitFor(() => expect(services.confirm.confirm).toHaveBeenCalledTimes(1));
    act(() => result.current.state.dropHooksTokens());
    resolveConfirmation(true);

    await expect(outcome).resolves.toBe(false);
    expect(reset).not.toHaveBeenCalled();
  });

  it('reports a load failure and keeps the previous projection', async () => {
    const services = createServices();
    const { result } = renderHook(() => useHarness(services, true));
    await act(async () => {
      expect(await result.current.state.refreshHooks()).toBe(true);
    });

    services.runtime.injectError('hooks.load', new Error('private load payload'));
    await act(async () => {
      expect(await result.current.state.refreshHooks()).toBe(false);
    });
    expect(result.current.state.hooksError).toBe('无法读取 Hooks 配置');
    expect(result.current.state.hooksError).not.toContain('private load payload');
    expect(result.current.state.showingRetainedHooks).toBe(true);
    expect(result.current.state.hooksSnapshot).not.toBeNull();

    act(() => result.current.state.clearHooksSnapshot());
    expect(result.current.state.hooksSnapshot).toBeNull();
  });
});

/**
 * The child owns no effect of its own - the parent's activation effect drives `refreshHooks` -
 * so this harness supplies the same parent-owned infrastructure and nothing else.
 */
function useHarness(services: Services, active: boolean) {
  const { t } = useI18n();
  const controller = useMemo(
    () => new SystemToolsController(services.tools, services.hooks),
    [services],
  );
  const activeRef = useRef(active);
  activeRef.current = active;
  const confirmPortRef = useRef(services.confirm);
  confirmPortRef.current = services.confirm;
  const requestEpoch = useRequestEpoch();
  const [feedback, setFeedback] = useState<string | null>(null);
  const state = useHookSettingsState({
    controller,
    activeRef,
    confirmPortRef,
    requestEpoch,
    t,
    setFeedback,
  });
  return { state, feedback };
}

function createServices() {
  const runtime = new ScenarioRuntime({ delayMs: 0 });
  const store = new MockSystemToolsStore();
  const confirm: ConfirmPort = { confirm: vi.fn().mockResolvedValue(true) };
  return {
    runtime,
    tools: new MockSystemToolSettingsService(runtime, store),
    hooks: new MockHookService(runtime, store),
    confirm,
  };
}

type Services = ReturnType<typeof createServices>;
