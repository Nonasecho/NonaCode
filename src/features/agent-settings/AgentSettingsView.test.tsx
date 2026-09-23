import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type {
  AgentSettingsMutationInput,
  AgentSettingsSnapshot,
  DelegationReceipt,
  DelegationRequestInput,
} from '../../domain/agentSettings';
import { projectAgentSettingsSnapshot } from '../../domain/agentSettings';
import { createAgentSettingsFixture } from '../../mocks/fixtures/agentSettingsFixtures';
import { createProviderModelSettingsFixture } from '../../mocks/fixtures/providerModelSettingsFixtures';
import { I18nProvider } from '../../i18n';
import { AgentSettingsView, type AgentSettingsViewProps, type AgentSettingsViewState, type AgentSettingsViewActions } from './AgentSettingsView';

describe('AgentSettingsView', () => {
  it('renders loading, error/retry, and valid no-Subagent/no-route states', () => {
    const onRefresh = vi.fn();
    const { container, rerender } = render(
      <AgentSettingsView {...props({ snapshot: null, loading: true, onRefresh })} />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('正在读取 Agent 设置');

    rerender(<AgentSettingsView {...props({ snapshot: null, loading: false, error: 'load failed', onRefresh })} />);
    expect(screen.getByRole('alert')).toHaveTextContent('load failed');
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(onRefresh).toHaveBeenCalledTimes(1);

    const state = createAgentSettingsFixture();
    state.templates = state.templates.filter((template) => template.kind === 'orchestrator');
    state.routes = [];
    rerender(<AgentSettingsView {...props({ snapshot: snapshot(state), loading: false })} />);
    expect(screen.getByText('当前没有委派路由。')).toBeInTheDocument();
    expect(screen.getByText('没有端点均已启用的可测试路由。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '添加路由' })).toBeDisabled();
    expect(container.querySelectorAll('.overflow-y-auto').length).toBeGreaterThanOrEqual(2);
  });

  it('describes persistence from capabilities while keeping delegation explicitly non-executing', () => {
    const sessionSnapshot = snapshot();
    const { rerender } = render(<AgentSettingsView {...props({ snapshot: sessionSnapshot })} />);

    expect(screen.getByText('当前会话')).toBeInTheDocument();
    expect(screen.getByText(/模板与路由仅保存在当前会话/)).toHaveTextContent('委派仍为模拟');
    expect(screen.getByRole('heading', { name: '测试模拟委派' })).toBeInTheDocument();
    expect(screen.getByText(/不会执行 Agent 或 Model/)).toHaveTextContent('executionOccurred 始终为 false');

    const configSnapshot: AgentSettingsSnapshot = {
      ...snapshot(),
      capabilities: {
        catalog: 'simulated',
        delegation: 'simulated',
        execution: 'unavailable',
        persistence: 'config',
      },
    };
    rerender(<AgentSettingsView {...props({ snapshot: configSnapshot })} />);

    expect(screen.getByText('配置数据库持久化')).toBeInTheDocument();
    expect(screen.getByText(/模板与路由保存在配置数据库/)).toHaveTextContent('不会运行 Agent、调用 Model 或写入工作空间');
  });

  it('submits template update/create and protected custom deletion workflows', async () => {
    const onMutate = vi.fn().mockResolvedValue(true);
    render(<AgentSettingsView {...props({ onMutate })} />);

    const editForm = await screen.findByRole('form', { name: 'Agent 模板设置表单' });
    fireEvent.change(within(editForm).getByLabelText('显示名称'), { target: { value: 'Main Coordinator' } });
    fireEvent.submit(editForm);
    await waitFor(() => expect(onMutate).toHaveBeenCalledWith(expect.objectContaining({
      action: 'update-template',
      templateId: 'orchestrator-main',
      displayName: 'Main Coordinator',
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
    })));

    fireEvent.click(screen.getByRole('button', { name: '添加 Agent 模板' }));
    const createForm = screen.getByRole('form', { name: '添加 Agent 模板表单' });
    fireEvent.change(within(createForm).getByLabelText('Template ID'), { target: { value: 'team-reviewer' } });
    fireEvent.change(within(createForm).getByLabelText('显示名称'), { target: { value: 'Team Reviewer' } });
    fireEvent.change(within(createForm).getByLabelText('角色'), { target: { value: 'Reviews scoped changes' } });
    fireEvent.change(within(createForm).getByLabelText('指令'), { target: { value: 'Review the current task evidence.' } });
    fireEvent.submit(createForm);
    await waitFor(() => expect(onMutate).toHaveBeenCalledWith(expect.objectContaining({
      action: 'create-template',
      template: expect.objectContaining({ id: 'team-reviewer', displayName: 'Team Reviewer' }),
    })));

    fireEvent.click(screen.getByRole('button', { name: /Release Notes Specialist/ }));
    await screen.findByRole('heading', { name: 'Release Notes Specialist' });
    fireEvent.click(screen.getByRole('button', { name: '删除' }));
    fireEvent.click(screen.getByRole('button', { name: '确认删除' }));
    await waitFor(() => expect(onMutate).toHaveBeenCalledWith(expect.objectContaining({
      action: 'remove-template',
      templateId: 'release-notes-specialist',
    })));
  });

  it('submits route create/edit/toggle and explicit deletion confirmation', async () => {
    const onMutate = vi.fn().mockResolvedValue(true);
    render(<AgentSettingsView {...props({ onMutate })} />);

    const routeLabel = screen.getByText('Research handoff', { selector: 'span' });
    expect(routeLabel).toHaveClass('break-all');
    expect(routeLabel.parentElement?.parentElement).toHaveClass('min-w-0', 'basis-[220px]');

    fireEvent.click(screen.getByRole('button', { name: '添加路由' }));
    const createForm = screen.getByRole('form', { name: '添加委派路由表单' });
    fireEvent.change(within(createForm).getByLabelText('Route ID'), { target: { value: 'route-team' } });
    fireEvent.change(within(createForm).getByLabelText('显示名称'), { target: { value: 'Team handoff' } });
    fireEvent.submit(createForm);
    await waitFor(() => expect(onMutate).toHaveBeenCalledWith(expect.objectContaining({
      action: 'create-route',
      route: expect.objectContaining({ id: 'route-team', label: 'Team handoff' }),
    })));

    const deleteButton = screen.getByRole('button', { name: '删除委派路由 Research handoff' });
    const routeRow = deleteButton.parentElement?.parentElement;
    if (!routeRow) throw new Error('Expected route row');
    fireEvent.click(within(routeRow).getByRole('button', { name: '编辑' }));
    const editForm = screen.getByRole('form', { name: '编辑委派路由表单' });
    fireEvent.change(within(editForm).getByLabelText('显示名称'), { target: { value: 'Updated research handoff' } });
    fireEvent.submit(editForm);
    await waitFor(() => expect(onMutate).toHaveBeenCalledWith(expect.objectContaining({
      action: 'update-route',
      routeId: 'route-research',
      label: 'Updated research handoff',
    })));

    fireEvent.click(within(routeRow).getByRole('button', { name: '停用' }));
    await waitFor(() => expect(onMutate).toHaveBeenCalledWith(expect.objectContaining({
      action: 'set-route-enabled',
      routeId: 'route-research',
      enabled: false,
    })));
    fireEvent.click(deleteButton);
    fireEvent.click(screen.getByRole('button', { name: '确认删除委派路由 Research handoff' }));
    await waitFor(() => expect(onMutate).toHaveBeenCalledWith(expect.objectContaining({
      action: 'remove-route',
      routeId: 'route-research',
    })));
  });

  it('keeps delegation text local on failure and renders pending, error, retry, and simulated receipt states', async () => {
    const onTestDelegation = vi.fn().mockResolvedValue(false);
    const onClearDelegation = vi.fn();
    const { rerender } = render(<AgentSettingsView {...props({ onTestDelegation, onClearDelegation })} />);
    const form = await screen.findByRole('form', { name: '测试模拟委派表单' });
    const summary = within(form).getByLabelText('任务摘要') as HTMLTextAreaElement;
    fireEvent.change(summary, { target: { value: 'Inspect the current Agent boundary.' } });
    fireEvent.submit(form);
    await waitFor(() => expect(onTestDelegation).toHaveBeenCalledWith(expect.objectContaining({
      routeId: 'route-research',
      taskSummary: 'Inspect the current Agent boundary.',
    })));
    expect(summary.value).toBe('Inspect the current Agent boundary.');
    expect(onClearDelegation).toHaveBeenCalled();

    const currentSnapshot = snapshot();
    rerender(<AgentSettingsView {...props({
      snapshot: currentSnapshot,
      mutationError: 'mutation failed',
      mutationRetryAvailable: true,
      delegationPending: true,
      delegationError: 'delegation failed',
      delegationReceipt: receipt(currentSnapshot),
    })} />);
    expect(screen.getByRole('button', { name: '刷新 Agent 设置' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '重试变更' })).toBeDisabled();
    expect(screen.getByText('delegation failed')).toBeInTheDocument();
    expect(screen.getByRole('status', { name: '模拟委派回执' })).toHaveTextContent('未发生');
  });

  it('renders the settings surface in en-US while preserving authored data', () => {
    render(
      <I18nProvider initialLocale="en-US">
        <AgentSettingsView {...props()} />
      </I18nProvider>,
    );

    expect(screen.getByRole('region', { name: 'Agent and delegation settings' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Agents and delegation' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Refresh agent settings' })).toBeInTheDocument();
    expect(screen.getByRole('form', { name: 'Agent template settings form' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Test simulated delegation' })).toBeInTheDocument();
    expect(screen.getByText('Research handoff', { selector: 'span' })).toBeInTheDocument();
  });
});

function snapshot(state = createAgentSettingsFixture()): AgentSettingsSnapshot {
  return projectAgentSettingsSnapshot(state, createProviderModelSettingsFixture());
}

function receipt(current: AgentSettingsSnapshot): DelegationReceipt {
  const route = current.routes[0];
  const source = current.templates.find((template) => template.id === route.sourceAgentId);
  const target = current.templates.find((template) => template.id === route.targetAgentId);
  const model = current.availableModels.find((candidate) => candidate.id === target?.effectiveModelId);
  if (!source || !target || !model) throw new Error('Delegation receipt fixture is incomplete');
  return {
    id: 'delegation-receipt-1',
    createdAt: '2026-07-18T00:00:00.000Z',
    outcome: 'simulated',
    executionOccurred: false,
    agentRevision: current.revision,
    modelCatalogRevision: current.modelCatalogRevision,
    route: { ...route },
    source: { id: source.id, kind: source.kind, displayName: source.displayName, role: source.role },
    target: { id: target.id, kind: target.kind, displayName: target.displayName, role: target.role },
    effectiveTargetModel: { ...model },
    taskSummary: 'Inspect the current Agent boundary.',
  };
}

function props(overrides: Partial<AgentSettingsViewState & AgentSettingsViewActions> = {}): AgentSettingsViewProps {
  const flat: AgentSettingsViewState & AgentSettingsViewActions = {
    snapshot: snapshot(),
    loading: false,
    error: null,
    mutationPending: false,
    mutationError: null,
    mutationRetryAvailable: false,
    delegationPending: false,
    delegationError: null,
    delegationReceipt: null,
    onRefresh: vi.fn(),
    onMutate: vi.fn(async (_input: AgentSettingsMutationInput) => true),
    onRetryMutation: vi.fn(),
    onTestDelegation: vi.fn(async (_input: DelegationRequestInput) => true),
    onClearDelegation: vi.fn(),
    ...overrides,
  };
  return {
    state: {
      snapshot: flat.snapshot,
      loading: flat.loading,
      error: flat.error,
      mutationPending: flat.mutationPending,
      mutationError: flat.mutationError,
      mutationRetryAvailable: flat.mutationRetryAvailable,
      delegationPending: flat.delegationPending,
      delegationError: flat.delegationError,
      delegationReceipt: flat.delegationReceipt,
    },
    actions: {
      onRefresh: flat.onRefresh,
      onMutate: flat.onMutate,
      onRetryMutation: flat.onRetryMutation,
      onTestDelegation: flat.onTestDelegation,
      onClearDelegation: flat.onClearDelegation,
    },
  };
}
