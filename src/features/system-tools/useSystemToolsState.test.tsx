import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { ConfirmPort } from '../../contracts/PlatformPort';
import { MockSystemToolsStore } from '../../mocks/MockSystemToolsStore';
import {
  createHookSnapshotFixture,
  createSystemToolSettingsFixture,
} from '../../mocks/fixtures/systemToolsFixtures';
import { ScenarioRuntime } from '../../mocks/scenarioRuntime';
import { MockHookService } from '../../services/MockHookService';
import { MockSystemToolSettingsService } from '../../services/MockSystemToolSettingsService';
import { AppError } from '../../shared/types';
import { useSystemToolsState } from './useSystemToolsState';

describe('useSystemToolsState', () => {
  it('loads both domains only while active and mutates them independently', async () => {
    const services = createServices();
    const loadTools = vi.spyOn(services.tools, 'load');
    const loadHooks = vi.spyOn(services.hooks, 'load');
    const { result, rerender } = renderHook(
      ({ active }) => useSystemToolsState(services.tools, services.hooks, services.confirm, active),
      { initialProps: { active: false } },
    );
    expect(loadTools).not.toHaveBeenCalled();
    expect(loadHooks).not.toHaveBeenCalled();
    rerender({ active: true });
    await waitFor(() => expect(result.current.systemToolsSnapshot).not.toBeNull());
    await waitFor(() => expect(result.current.hooksSnapshot).not.toBeNull());

    await act(async () => {
      expect(await result.current.setPermission('filesystem.read', 'allow-always')).toBe(true);
      expect(await result.current.setHookEnabled('after-assistant-response', true)).toBe(true);
    });
    expect(result.current.systemToolsSnapshot?.revision).toBe(2);
    expect(result.current.hooksSnapshot?.revision).toBe(2);
  });

  it('keeps read/mutation locks and retry state independent', async () => {
    const services = createServices();
    const { result } = renderHook(() => useSystemToolsState(
      services.tools,
      services.hooks,
      services.confirm,
      true,
    ));
    await waitFor(() => expect(result.current.systemToolsSnapshot).not.toBeNull());
    await waitFor(() => expect(result.current.hooksSnapshot).not.toBeNull());
    services.runtime.injectError('systemTools.setPermission', new Error('private tool payload'));
    await act(async () => {
      expect(await result.current.setPermission('terminal.exec', 'deny')).toBe(false);
    });
    expect(result.current.systemToolsMutationError).toBe('无法保存系统工具权限');
    expect(result.current.systemToolsMutationError).not.toContain('private tool payload');
    expect(result.current.systemToolsMutationRetryAvailable).toBe(true);
    expect(result.current.hooksMutationError).toBeNull();
    services.runtime.clearError('systemTools.setPermission');
    act(() => result.current.retrySystemToolsMutation());
    await waitFor(() => expect(result.current.systemToolsSnapshot?.revision).toBe(2));
  });

  it('falls back safely when a hostile AppError proxy throws while reading its code', async () => {
    const services = createServices();
    const hostileError = new Proxy(new AppError('VALIDATION_ERROR', 'private payload'), {
      get(target, property, receiver) {
        if (property === 'code') throw new Error('private proxy trap');
        return Reflect.get(target, property, receiver);
      },
    });
    const { result } = renderHook(() => useSystemToolsState(
      services.tools,
      services.hooks,
      services.confirm,
      true,
    ));
    await waitFor(() => expect(result.current.systemToolsSnapshot).not.toBeNull());
    services.runtime.injectError('systemTools.setPermission', hostileError);

    await act(async () => {
      expect(await result.current.setPermission('terminal.exec', 'deny')).toBe(false);
    });

    expect(result.current.systemToolsMutationError).toBe('无法保存系统工具权限');
    expect(result.current.systemToolsMutationRetryAvailable).toBe(true);
  });

  it('requires reset confirmation and leaves canonical state untouched on cancellation', async () => {
    const services = createServices();
    services.confirm.confirm = vi.fn().mockResolvedValue(false);
    const { result } = renderHook(() => useSystemToolsState(
      services.tools,
      services.hooks,
      services.confirm,
      true,
    ));
    await waitFor(() => expect(result.current.systemToolsSnapshot).not.toBeNull());
    await act(async () => {
      expect(await result.current.setPermission('filesystem.read', 'deny')).toBe(true);
      expect(await result.current.resetSystemTools()).toBe(false);
    });
    expect(services.confirm.confirm).toHaveBeenCalledTimes(1);
    expect(result.current.systemToolsSnapshot?.revision).toBe(2);
    expect(result.current.systemToolsSnapshot?.tools.find((tool) => tool.id === 'filesystem.read')?.permission)
      .toBe('deny');
  });

  it('invalidates a pending confirmation when the hook unmounts', async () => {
    const services = createServices();
    let resolveConfirmation!: (confirmed: boolean) => void;
    services.confirm.confirm = vi.fn().mockImplementation(
      () => new Promise((resolve) => { resolveConfirmation = resolve; }),
    );
    const reset = vi.spyOn(services.tools, 'reset');
    const { result, unmount } = renderHook(() => useSystemToolsState(
      services.tools,
      services.hooks,
      services.confirm,
      true,
    ));
    await waitFor(() => expect(result.current.systemToolsSnapshot).not.toBeNull());

    let outcome!: Promise<boolean>;
    act(() => {
      outcome = result.current.resetSystemTools();
    });
    await waitFor(() => expect(services.confirm.confirm).toHaveBeenCalledTimes(1));
    unmount();
    resolveConfirmation(true);

    await expect(outcome).resolves.toBe(false);
    expect(reset).not.toHaveBeenCalled();
  });

  it('clears both projections on service replacement and suppresses late failures', async () => {
    const initial = createServices();
    const initialLoad = initial.tools.load.bind(initial.tools);
    let rejectOldRefresh!: (cause: Error) => void;
    const initialLoadSpy = vi.spyOn(initial.tools, 'load')
      .mockImplementationOnce(initialLoad)
      .mockImplementationOnce(() => new Promise((_, reject) => {
        rejectOldRefresh = reject;
      }));
    const replacement = createServices();
    let resolveReplacementTools!: (snapshot: ReturnType<typeof createSystemToolSettingsFixture>) => void;
    let resolveReplacementHooks!: (snapshot: ReturnType<typeof createHookSnapshotFixture>) => void;
    const replacementToolsLoad = vi.spyOn(replacement.tools, 'load').mockImplementation(
      () => new Promise((resolve) => { resolveReplacementTools = resolve; }),
    );
    const replacementHooksLoad = vi.spyOn(replacement.hooks, 'load').mockImplementation(
      () => new Promise((resolve) => { resolveReplacementHooks = resolve; }),
    );
    const { result, rerender } = renderHook(
      ({ tools, hooks }) => useSystemToolsState(tools, hooks, initial.confirm, true),
      { initialProps: { tools: initial.tools, hooks: initial.hooks } },
    );
    await waitFor(() => expect(result.current.systemToolsSnapshot).not.toBeNull());
    act(() => { void result.current.refreshSystemTools(); });
    await waitFor(() => expect(initialLoadSpy).toHaveBeenCalledTimes(2));

    rerender({ tools: replacement.tools, hooks: replacement.hooks });
    await waitFor(() => expect(result.current.systemToolsSnapshot).toBeNull());
    expect(result.current.hooksSnapshot).toBeNull();
    expect(result.current.viewResetVersion).toBe(1);
    await waitFor(() => expect(replacementToolsLoad).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(replacementHooksLoad).toHaveBeenCalledTimes(1));
    await act(async () => {
      rejectOldRefresh(new Error('late old-service failure'));
      await Promise.resolve();
    });
    expect(result.current.systemToolsError).toBeNull();
    await act(async () => {
      resolveReplacementTools(createSystemToolSettingsFixture());
      resolveReplacementHooks(createHookSnapshotFixture());
      await Promise.resolve();
    });
    await waitFor(() => expect(result.current.systemToolsSnapshot).not.toBeNull());
    await waitFor(() => expect(result.current.hooksSnapshot).not.toBeNull());
    expect(result.current.systemToolsError).toBeNull();
  });
});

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
