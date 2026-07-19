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
import { AgentSettingsView, type AgentSettingsViewProps } from './AgentSettingsView';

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
    const form = await screen.findByRole('form', { name: '测试 Mock 委派表单' });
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
    expect(screen.getByRole('status', { name: 'Mock 委派回执' })).toHaveTextContent('未发生');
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

function props(overrides: Partial<AgentSettingsViewProps> = {}): AgentSettingsViewProps {
  return {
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
}
