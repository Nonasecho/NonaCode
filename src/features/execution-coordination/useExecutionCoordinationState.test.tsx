import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { AppServices } from '../../app/createAppServices';
import { createAppServices } from '../../app/createAppServices';
import { useExecutionCoordinationState } from '../../app/screens/useExecutionCoordinationState';
import type { ExecutionPolicySnapshot } from '../../domain/executionPolicy';
import type { Workspace } from '../../domain/workspace';
import { useI18n } from '../../i18n';
import { createWorkspaceFixture, defaultWorkspaceFixture } from '../../mocks/fixtures/workspaceFixture';
import { ScenarioRuntime } from '../../mocks/scenarioRuntime';

/**
 * Direct hook-level coverage for `useExecutionCoordinationState`, which previously had none:
 * its only coverage was the `AppShell.settingsTabs` suite driving the whole shell.
 *
 * The suite sits with the execution-coordination feature rather than beside the hook in
 * `src/app/screens/` because the domains it drives — policy, message bus and Todos — are the
 * feature's own, and it is written against the hook's public contract (`viewProps`, `error`,
 * `dismissErrors`, `cancelWork`, `rebind`) so it pins behaviour that must survive any
 * reorganisation behind that contract.
 *
 * What it pins, in the hook's own terms:
 * - every domain read is gated on the panel being active and bound to an available workspace;
 * - each domain owns its error slots, and the aggregate follows a fixed precedence;
 * - the per-domain retry intent is revision-bound and is not offered where it cannot be replayed;
 * - work addressed at a workspace the panel is not bound to is refused before any service call;
 * - `cancelWork` / `rebind` drop in-flight results and clear exactly the slots they own.
 */

const WORKSPACE_PATH = defaultWorkspaceFixture.path;
const OTHER_WORKSPACE = createWorkspaceFixture('mock-other', '/mock/other', '2026-07-18T00:00:00.000Z');

interface HarnessProps {
  active: boolean;
  workspace: Workspace | null;
}

/** The hook owns no provider of its own; the shell supplies `t`, so the harness does the same. */
function useHarness(services: AppServices, { active, workspace }: HarnessProps) {
  const { t } = useI18n();
  return useExecutionCoordinationState({ services, t, active, activeWorkspace: workspace });
}

function createServices() {
  const runtime = new ScenarioRuntime({ delayMs: 0 });
  const services = createAppServices({
    dataSource: 'mock',
    features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
    platform: 'mock',
  }, runtime);
  return { runtime, services };
}

function renderCoordination(services: AppServices, props: HarnessProps) {
  return renderHook((next: HarnessProps) => useHarness(services, next), { initialProps: props });
}

/** Renders the panel active and waits until all three domains have projected their fixture. */
async function renderLoaded(services: AppServices) {
  const view = renderCoordination(services, { active: true, workspace: defaultWorkspaceFixture });
  await waitFor(() => expect(view.result.current.viewProps.state.policySnapshot).not.toBeNull());
  await waitFor(() => expect(view.result.current.viewProps.state.messageSnapshot).not.toBeNull());
  await waitFor(() => expect(view.result.current.viewProps.state.todoSnapshot).not.toBeNull());
  return view;
}

describe('useExecutionCoordinationState', () => {
  it('keeps all three domains idle until the panel is active, then reads them through one binding', async () => {
    const { services } = createServices();
    const loadPolicy = vi.spyOn(services.executionPolicy, 'loadPolicy');
    const loadMessages = vi.spyOn(services.messageBus, 'loadMessages');
    const loadTodos = vi.spyOn(services.todo, 'loadTodos');
    const { result, rerender } = renderCoordination(services, {
      active: false,
      workspace: defaultWorkspaceFixture,
    });

    expect(loadPolicy).not.toHaveBeenCalled();
    expect(loadMessages).not.toHaveBeenCalled();
    expect(loadTodos).not.toHaveBeenCalled();
    expect(result.current.viewProps.state.policySnapshot).toBeNull();
    // The label follows the active workspace even while the panel itself is hidden.
    expect(result.current.viewProps.state.workspacePath).toBe(WORKSPACE_PATH);

    act(() => rerender({ active: true, workspace: defaultWorkspaceFixture }));
    await waitFor(() => expect(result.current.viewProps.state.todoSnapshot).not.toBeNull());

    expect(loadPolicy).toHaveBeenCalledWith({ workspacePath: WORKSPACE_PATH });
    expect(loadMessages).toHaveBeenCalledWith({ workspacePath: WORKSPACE_PATH });
    expect(loadTodos).toHaveBeenCalledWith({ workspacePath: WORKSPACE_PATH });
    expect(result.current.viewProps.state.policySnapshot?.revision).toBe(1);
    expect(result.current.viewProps.state.messageSnapshot?.messages).toHaveLength(2);
    expect(result.current.viewProps.state.todoSnapshot?.items).toHaveLength(2);
    expect(result.current.error).toBeNull();
  });

  it('routes each failure to its own slot, aggregates in a fixed order, and never leaks the payload', async () => {
    const { runtime, services } = createServices();
    const { result } = await renderLoaded(services);

    runtime.injectError('execution-policy.load', new Error('private policy payload'));
    act(() => result.current.viewProps.actions.onRefreshPolicy());
    await waitFor(() => expect(result.current.viewProps.state.policyError)
      .toBe('无法读取执行策略，请重试。'));

    runtime.injectError('message-bus.load', new Error('private message payload'));
    act(() => result.current.viewProps.actions.onRefreshMessages());
    await waitFor(() => expect(result.current.viewProps.state.messageError)
      .toBe('无法读取模拟消息，请重试。'));

    runtime.injectError('todo.load', new Error('private todo payload'));
    act(() => result.current.viewProps.actions.onRefreshTodos());
    await waitFor(() => expect(result.current.viewProps.state.todoError)
      .toBe('无法读取模拟 Todo，请重试。'));

    // The aggregate keeps the policy -> messages -> todos precedence, and no raw payload escapes.
    expect(result.current.error).toBe('无法读取执行策略，请重试。');
    expect(result.current.error).not.toContain('private policy payload');

    act(() => result.current.dismissErrors());
    expect(result.current.error).toBeNull();
    expect(result.current.viewProps.state.policyError).toBeNull();
    expect(result.current.viewProps.state.messageError).toBeNull();
    expect(result.current.viewProps.state.todoError).toBeNull();
    // Dismissing errors is not a reset: the projections survive.
    expect(result.current.viewProps.state.todoSnapshot).not.toBeNull();
  });

  it('keeps the retry intent per domain: a failed restore retries, a failed create does not', async () => {
    const { runtime, services } = createServices();
    const { result } = await renderLoaded(services);

    const initialPolicy = result.current.viewProps.state.policySnapshot!;
    await act(async () => {
      expect(await result.current.viewProps.actions.onUpdatePolicy({
        workspacePath: WORKSPACE_PATH,
        expectedRevision: initialPolicy.revision,
        expectedStageWorkflowRevision: initialPolicy.stageWorkflowRevision,
        stageId: 'design',
        mode: 'worktree',
        applyPolicy: 'none',
        allowedOutputPaths: [],
      })).toBe(true);
    });
    const updatedPolicy = result.current.viewProps.state.policySnapshot!;
    expect(updatedPolicy.revision).toBe(initialPolicy.revision + 1);

    runtime.injectError('execution-policy.restore-defaults', new Error('private restore payload'));
    await act(async () => {
      expect(await result.current.viewProps.actions.onRestorePolicyDefaults({
        workspacePath: WORKSPACE_PATH,
        expectedRevision: updatedPolicy.revision,
        expectedStageWorkflowRevision: updatedPolicy.stageWorkflowRevision,
      })).toBe(false);
    });
    expect(result.current.viewProps.state.policyMutationError).toBe('无法保存执行策略，请重试。');
    expect(result.current.viewProps.state.policyRetryAvailable).toBe(true);

    runtime.clearError('execution-policy.restore-defaults');
    act(() => result.current.viewProps.actions.onRetryPolicy());
    // Wait for the replayed restore to land rather than for the retry intent to clear: the
    // intent is consumed the moment the retry starts, before its result is known.
    await waitFor(() => expect(result.current.viewProps.state.policySnapshot?.revision)
      .toBe(updatedPolicy.revision + 1));
    expect(result.current.viewProps.state.policyRetryAvailable).toBe(false);
    expect(result.current.viewProps.state.policyMutationError).toBeNull();

    const todos = result.current.viewProps.state.todoSnapshot!;
    runtime.injectError('todo.create', new Error('private create payload'));
    await act(async () => {
      expect(await result.current.viewProps.actions.onMutateTodo({
        workspacePath: WORKSPACE_PATH,
        expectedRevision: todos.revision,
        action: 'create-todo',
        title: 'Retry-less Todo',
        description: 'A create failure carries no replayable input.',
      })).toBe(false);
    });
    expect(result.current.viewProps.state.todoMutationError).toBe('无法更新 Todo，请重试。');
    // `create-todo` is not a replayable mutation, so the hook must not offer a retry for it.
    expect(result.current.viewProps.state.todoRetryAvailable).toBe(false);

    runtime.injectError('todo.set-status', new Error('private status payload'));
    await act(async () => {
      expect(await result.current.viewProps.actions.onMutateTodo({
        workspacePath: WORKSPACE_PATH,
        expectedRevision: todos.revision,
        action: 'set-status',
        todoId: 'todo-fixture-1',
        status: 'in-progress',
      })).toBe(false);
    });
    expect(result.current.viewProps.state.todoRetryAvailable).toBe(true);

    runtime.clearError('todo.set-status');
    act(() => result.current.viewProps.actions.onRetryTodo());
    // Same reasoning as the policy retry: wait for the replayed mutation, not the intent clear.
    await waitFor(() => expect(result.current.viewProps.state.todoSnapshot?.items
      .find((item) => item.id === 'todo-fixture-1')?.status).toBe('in-progress'));
    expect(result.current.viewProps.state.todoRetryAvailable).toBe(false);
    expect(result.current.viewProps.state.todoMutationError).toBeNull();
  });

  it('refuses work addressed at a workspace the panel is not bound to, without calling the service', async () => {
    const { services } = createServices();
    const updateStagePolicy = vi.spyOn(services.executionPolicy, 'updateStagePolicy');
    const restorePolicyDefaults = vi.spyOn(services.executionPolicy, 'restorePolicyDefaults');
    const sendMessage = vi.spyOn(services.messageBus, 'sendMessage');
    const mutateTodo = vi.spyOn(services.todo, 'mutateTodo');
    const { result } = await renderLoaded(services);

    await act(async () => {
      expect(await result.current.viewProps.actions.onUpdatePolicy({
        workspacePath: OTHER_WORKSPACE.path,
        expectedRevision: 1,
        expectedStageWorkflowRevision: 1,
        stageId: 'design',
        mode: 'worktree',
        applyPolicy: 'none',
        allowedOutputPaths: [],
      })).toBe(false);
      expect(await result.current.viewProps.actions.onRestorePolicyDefaults({
        workspacePath: OTHER_WORKSPACE.path,
        expectedRevision: 1,
        expectedStageWorkflowRevision: 1,
      })).toBe(false);
      expect(await result.current.viewProps.actions.onSendMessage({
        workspacePath: OTHER_WORKSPACE.path,
        expectedRevision: 1,
        expectedAgentCatalogRevision: 1,
        sourceAgentId: 'orchestrator-main',
        targetAgentId: 'research-specialist',
        body: 'This message must never reach the service.',
      })).toBe(false);
      expect(await result.current.viewProps.actions.onMutateTodo({
        workspacePath: OTHER_WORKSPACE.path,
        expectedRevision: 1,
        action: 'set-status',
        todoId: 'todo-fixture-1',
        status: 'in-progress',
      })).toBe(false);
    });

    expect(updateStagePolicy).not.toHaveBeenCalled();
    expect(restorePolicyDefaults).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
    expect(mutateTodo).not.toHaveBeenCalled();
  });

  it('drops a late domain read after cancelWork and keeps the projection empty', async () => {
    const { services } = createServices();
    const lateSnapshot = await services.executionPolicy.loadPolicy({ workspacePath: WORKSPACE_PATH });
    let resolvePolicy!: (value: ExecutionPolicySnapshot) => void;
    services.executionPolicy.loadPolicy = vi.fn(
      () => new Promise<ExecutionPolicySnapshot>((resolve) => { resolvePolicy = resolve; }),
    );
    const { result } = renderCoordination(services, { active: true, workspace: defaultWorkspaceFixture });
    await waitFor(() => expect(result.current.viewProps.state.policyLoading).toBe(true));

    act(() => result.current.cancelWork());
    expect(result.current.viewProps.state.policyLoading).toBe(false);
    expect(result.current.viewProps.state.policyMutationPending).toBe(false);

    await act(async () => {
      resolvePolicy(lateSnapshot);
      await Promise.resolve();
    });
    expect(result.current.viewProps.state.policySnapshot).toBeNull();
    expect(result.current.viewProps.state.policyError).toBeNull();
    expect(result.current.error).toBeNull();
  });

  it('clears every projection on cancelWork(true) without unbinding, and rebind re-points the controller', async () => {
    const { services } = createServices();
    const loadTodos = vi.spyOn(services.todo, 'loadTodos');
    const { result } = await renderLoaded(services);

    // Re-binding to the path the panel already holds is a no-op, not a reset.
    act(() => result.current.rebind(WORKSPACE_PATH));
    expect(result.current.viewProps.state.policySnapshot).not.toBeNull();
    expect(result.current.viewProps.state.todoSnapshot).not.toBeNull();

    act(() => result.current.cancelWork(true));
    expect(result.current.viewProps.state.policySnapshot).toBeNull();
    expect(result.current.viewProps.state.messageSnapshot).toBeNull();
    expect(result.current.viewProps.state.todoSnapshot).toBeNull();

    // The binding survives the clear: a refresh still reads the same workspace.
    act(() => result.current.viewProps.actions.onRefreshAll());
    await waitFor(() => expect(result.current.viewProps.state.todoSnapshot).not.toBeNull());
    expect(loadTodos).toHaveBeenLastCalledWith({ workspacePath: WORKSPACE_PATH });

    act(() => result.current.rebind(OTHER_WORKSPACE.path));
    expect(result.current.viewProps.state.policySnapshot).toBeNull();
    expect(result.current.viewProps.state.todoSnapshot).toBeNull();

    act(() => result.current.viewProps.actions.onRefreshAll());
    await waitFor(() => expect(result.current.viewProps.state.todoSnapshot?.workspacePath)
      .toBe(OTHER_WORKSPACE.path));
    expect(loadTodos).toHaveBeenLastCalledWith({ workspacePath: OTHER_WORKSPACE.path });
  });
});
