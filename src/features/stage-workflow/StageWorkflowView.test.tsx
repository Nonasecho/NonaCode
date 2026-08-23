import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type {
  RestoreStageWorkflowDefaultsInput,
  StageWorkflowMutationInput,
  StageWorkflowSnapshot,
} from '../../domain/stageWorkflow';
import {
  MAX_STAGE_ID_LENGTH,
  MAX_STAGE_LABEL_LENGTH,
  projectStageWorkflowSnapshot,
} from '../../domain/stageWorkflow';
import { createProviderModelSettingsFixture } from '../../mocks/fixtures/providerModelSettingsFixtures';
import { createSkillLibraryFixture } from '../../mocks/fixtures/skillLibraryFixtures';
import { createStageWorkflowFixture } from '../../mocks/fixtures/stageWorkflowFixtures';
import { I18nProvider } from '../../i18n';
import { StageWorkflowView, type StageWorkflowViewProps } from './StageWorkflowView';

describe('StageWorkflowView', () => {
  it('renders loading, load error/retry, and a valid empty workflow', () => {
    const onRefresh = vi.fn();
    const { container, rerender } = render(
      <StageWorkflowView {...props({ snapshot: null, loading: true, onRefresh })} />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('正在读取 Stage 工作流');

    rerender(<StageWorkflowView {...props({ snapshot: null, loading: false, error: 'load failed', onRefresh })} />);
    expect(screen.getByRole('alert')).toHaveTextContent('load failed');
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(onRefresh).toHaveBeenCalledTimes(1);

    const empty = workflowSnapshot({ stages: [] });
    rerender(<StageWorkflowView {...props({ snapshot: empty, loading: false })} />);
    expect(screen.getByText('当前工作流没有 Stage。')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '当前工作流为空' })).toBeInTheDocument();
    expect(container.querySelectorAll('.overflow-y-auto').length).toBeGreaterThanOrEqual(2);

    const disabled = createStageWorkflowFixture();
    disabled.stages.forEach((stage) => { stage.enabled = false; });
    rerender(<StageWorkflowView {...props({ snapshot: workflowSnapshot(disabled) })} />);
    expect(screen.getByRole('status', { name: '所有 Stage 已停用' })).toHaveTextContent('不会启动执行');

    const optional = createStageWorkflowFixture();
    optional.stages.forEach((stage) => { stage.required = false; });
    rerender(<StageWorkflowView {...props({ snapshot: workflowSnapshot(optional) })} />);
    expect(screen.getByRole('status', { name: '所有 Stage 均为可选' })).toHaveTextContent('不判断执行就绪状态');

    rerender(<StageWorkflowView {...props({ snapshot: null, loading: false })} />);
    expect(screen.getByRole('status')).toHaveTextContent('Stage 工作流不可用');
  });

  it('submits edit, toggle, required, and bounded reorder mutations', async () => {
    const onMutate = vi.fn().mockResolvedValue(true);
    render(<StageWorkflowView {...props({ onMutate })} />);

    expect(screen.getByRole('button', { name: '上移 Stage Design' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '上移 Stage Audit' })).toBeEnabled();
    const bottomMoveDown = screen.getByRole('button', { name: '下移 Stage Audit' });
    expect(bottomMoveDown).toBeDisabled();
    fireEvent.click(bottomMoveDown);
    expect(onMutate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '下移 Stage Design' }));
    await waitFor(() => expect(onMutate).toHaveBeenCalledWith(expect.objectContaining({
      action: 'reorder-stage',
      stageId: 'design',
      targetIndex: 1,
    })));

    const form = screen.getByRole('form', { name: 'Stage 设置表单' });
    fireEvent.change(within(form).getByLabelText('显示名称'), { target: { value: 'Architecture design' } });
    fireEvent.change(within(form).getByLabelText('首选 Model'), { target: { value: 'gpt-5-codex' } });
    fireEvent.submit(form);
    await waitFor(() => expect(onMutate).toHaveBeenCalledWith(expect.objectContaining({
      action: 'update-stage',
      stageId: 'design',
      label: 'Architecture design',
      preferredModelId: 'gpt-5-codex',
      skillIds: [],
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      expectedSkillCatalogRevision: 1,
    })));

    fireEvent.click(screen.getByLabelText('启用'));
    fireEvent.click(screen.getByLabelText('必经'));
    await waitFor(() => {
      expect(onMutate).toHaveBeenCalledWith(expect.objectContaining({
        action: 'toggle-stage',
        stageId: 'design',
        enabled: false,
      }));
      expect(onMutate).toHaveBeenCalledWith(expect.objectContaining({
        action: 'set-stage-required',
        stageId: 'design',
        required: false,
      }));
    });
  });

  it('edits Skill bindings in catalog order and preserves bound counts and health metadata', async () => {
    const onMutate = vi.fn().mockResolvedValue(true);
    render(<StageWorkflowView {...props({ onMutate })} />);

    const researchSelection = screen.getByRole('button', { name: '选择 Stage Research' });
    expect(within(researchSelection).getByText('1 个 Skill')).toBeInTheDocument();
    fireEvent.click(researchSelection);
    const form = screen.getByRole('form', { name: 'Stage 设置表单' });
    const planning = await within(form).findByRole('checkbox', { name: /Planning Compass/ });
    const workspaceMap = within(form).getByRole('checkbox', { name: /Workspace Map/ });
    expect(planning).toBeChecked();
    expect(workspaceMap).not.toBeChecked();

    const releaseNotes = within(form).getByRole('checkbox', { name: /Release Notes/ });
    const releaseRow = releaseNotes.closest('label');
    if (!releaseRow) throw new Error('Expected Release Notes binding row');
    expect(within(releaseRow).getByText('已停用')).toBeInTheDocument();
    expect(within(releaseRow).getByText('需要处理')).toBeInTheDocument();
    const legacyAudit = within(form).getByRole('checkbox', { name: /Legacy Audit/ });
    const legacyRow = legacyAudit.closest('label');
    if (!legacyRow) throw new Error('Expected Legacy Audit binding row');
    expect(within(legacyRow).getByText('已停用')).toBeInTheDocument();
    expect(within(legacyRow).getByText('无效')).toBeInTheDocument();

    fireEvent.click(planning);
    fireEvent.click(workspaceMap);
    fireEvent.submit(form);
    await waitFor(() => expect(onMutate).toHaveBeenCalledWith(expect.objectContaining({
      action: 'update-stage',
      stageId: 'research',
      skillIds: ['workspace-map'],
      expectedSkillCatalogRevision: 1,
    })));
  });

  it('creates a Stage with local validation and removes with explicit confirmation', async () => {
    const onMutate = vi.fn().mockResolvedValue(true);
    render(<StageWorkflowView {...props({ onMutate })} />);
    fireEvent.click(screen.getByRole('button', { name: '添加 Stage' }));
    let createForm = screen.getByRole('form', { name: '添加 Stage 表单' });
    fireEvent.keyDown(createForm, { key: 'Escape' });
    expect(screen.queryByRole('form', { name: '添加 Stage 表单' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '添加 Stage' }));
    createForm = screen.getByRole('form', { name: '添加 Stage 表单' });
    fireEvent.change(within(createForm).getByLabelText('Stage ID'), { target: { value: 'bad id' } });
    fireEvent.change(within(createForm).getByLabelText('显示名称'), { target: { value: 'Release' } });
    fireEvent.submit(createForm);
    expect(await screen.findByRole('alert')).toHaveTextContent('请检查 Stage 创建字段');
    expect(onMutate).not.toHaveBeenCalled();

    fireEvent.change(within(createForm).getByLabelText('Stage ID'), { target: { value: 'release' } });
    fireEvent.change(within(createForm).getByLabelText('显示名称'), {
      target: { value: 'x'.repeat(MAX_STAGE_LABEL_LENGTH + 1) },
    });
    fireEvent.submit(createForm);
    expect(await screen.findByRole('alert')).toHaveTextContent('请检查 Stage 创建字段');
    expect(onMutate).not.toHaveBeenCalled();
    fireEvent.change(within(createForm).getByLabelText('显示名称'), { target: { value: 'Release' } });
    fireEvent.change(within(createForm).getByLabelText('描述'), { target: { value: 'Prepare release evidence.' } });
    fireEvent.click(within(createForm).getByRole('checkbox', { name: /Workspace Map/ }));
    fireEvent.submit(createForm);
    await waitFor(() => expect(onMutate).toHaveBeenCalledWith(expect.objectContaining({
      action: 'create-stage',
      stage: expect.objectContaining({
        id: 'release',
        label: 'Release',
        skillIds: ['workspace-map'],
      }),
    })));

    fireEvent.click(screen.getByRole('button', { name: '选择 Stage Audit' }));
    fireEvent.click(screen.getByRole('button', { name: '删除 Stage' }));
    expect(screen.getByRole('button', { name: '确认删除' })).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('form', { name: 'Stage 设置表单' }), { key: 'Escape' });
    expect(screen.queryByRole('button', { name: '确认删除' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '删除 Stage' }));
    fireEvent.click(screen.getByRole('button', { name: '确认删除' }));
    await waitFor(() => expect(onMutate).toHaveBeenCalledWith(expect.objectContaining({
      action: 'remove-stage',
      stageId: 'audit',
    })));
  });

  it('requires in-view confirmation before restoring defaults', async () => {
    const onRestoreDefaults = vi.fn().mockResolvedValue(true);
    render(<StageWorkflowView {...props({ onRestoreDefaults })} />);
    fireEvent.click(screen.getByRole('button', { name: '恢复默认' }));
    expect(onRestoreDefaults).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole('region', { name: 'Stage 与工作流设置' }), { key: 'Escape' });
    expect(screen.queryByRole('button', { name: '确认恢复默认' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '恢复默认' }));
    fireEvent.click(screen.getByRole('button', { name: '确认恢复默认' }));
    await waitFor(() => expect(onRestoreDefaults).toHaveBeenCalledWith({
      workspacePath: '/mock/workspace',
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      expectedSkillCatalogRevision: 1,
    }));
  });

  it('renders Model fallback and keeps long dynamic values locally bounded', () => {
    const providers = createProviderModelSettingsFixture();
    providers.revision = 2;
    providers.providers
      .find((provider) => provider.id === 'google')!
      .models.find((model) => model.id === 'gemini-pro')!.enabled = false;
    const state = createStageWorkflowFixture();
    state.stages[1].id = `r${'x'.repeat(MAX_STAGE_ID_LENGTH - 1)}`;
    state.stages[1].label = 'R'.repeat(MAX_STAGE_LABEL_LENGTH);
    const snapshot = projectStageWorkflowSnapshot(
      'C:\\very long workspace\\'.repeat(8).slice(0, -1),
      state,
      providers,
      createSkillLibraryFixture().snapshot,
    );
    render(<StageWorkflowView {...props({ workspacePath: snapshot.workspacePath, snapshot })} />);
    const railSelection = screen.getByRole('button', { name: `选择 Stage ${state.stages[1].label}` });
    expect(within(railSelection).getByText(state.stages[1].label)).toHaveClass(
      'min-w-0',
      'whitespace-normal',
      'break-all',
    );
    expect(within(railSelection).getByText(state.stages[1].id)).toHaveClass(
      'min-w-0',
      'whitespace-normal',
      'break-all',
    );
    fireEvent.click(railSelection);
    expect(screen.getByRole('status')).toHaveTextContent('回退到 Claude Sonnet');
    expect(screen.getByRole('heading', { name: state.stages[1].label })).toHaveClass(
      'min-w-0',
      'max-w-full',
      'break-all',
    );
    expect(screen.getByText(`工作空间：${snapshot.workspacePath}`)).toHaveClass('break-all');
    expect(screen.getByLabelText('首选 Model')).toHaveValue('gemini-pro');
    expect(screen.getByRole('option', { name: 'gemini-pro（当前不可用）' })).toBeInTheDocument();
  });

  it('preserves authored draft on failure and exposes only explicit safe retry', async () => {
    const snapshot = workflowSnapshot();
    const onMutate = vi.fn().mockResolvedValue(false);
    const onRetryMutation = vi.fn();
    const { rerender } = render(<StageWorkflowView {...props({ snapshot, onMutate, onRetryMutation })} />);
    const form = screen.getByRole('form', { name: 'Stage 设置表单' });
    const label = within(form).getByLabelText('显示名称') as HTMLInputElement;
    fireEvent.change(label, { target: { value: 'Unsaved authored stage label' } });
    fireEvent.submit(form);
    await waitFor(() => expect(onMutate).toHaveBeenCalled());
    expect(label.value).toBe('Unsaved authored stage label');

    rerender(<StageWorkflowView {...props({
      snapshot,
      onMutate,
      onRetryMutation,
      mutationError: 'mutation failed',
      mutationRetryAvailable: true,
    })} />);
    expect((screen.getByLabelText('显示名称') as HTMLInputElement).value).toBe('Unsaved authored stage label');
    fireEvent.click(screen.getByRole('button', { name: '重试变更' }));
    expect(onRetryMutation).toHaveBeenCalledTimes(1);

    rerender(<StageWorkflowView {...props({
      snapshot,
      mutationPending: true,
      mutationError: 'mutation failed',
      mutationRetryAvailable: true,
    })} />);
    expect(screen.getByRole('button', { name: '刷新 Stage 工作流' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '重试变更' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '添加 Stage' })).toBeDisabled();
    const auditSelection = screen.getByRole('button', { name: '选择 Stage Audit' });
    expect(auditSelection).toBeDisabled();
    fireEvent.click(auditSelection);
    expect(screen.getByRole('heading', { name: 'Design' })).toBeInTheDocument();
    expect(screen.getByLabelText('显示名称')).toHaveValue('Unsaved authored stage label');
    expect(screen.getByRole('button', { name: '下移 Stage Design' })).toBeDisabled();
    expect(screen.getByLabelText('启用')).toBeDisabled();
    expect(screen.getByLabelText('显示名称')).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: /Release Notes/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: '删除 Stage' })).toBeDisabled();
  });

  it('resets an authored edit with Escape without submitting a mutation', () => {
    const onMutate = vi.fn().mockResolvedValue(true);
    render(<StageWorkflowView {...props({ onMutate })} />);
    const form = screen.getByRole('form', { name: 'Stage 设置表单' });
    const label = within(form).getByLabelText('显示名称');
    fireEvent.change(label, { target: { value: 'Unsaved label' } });

    fireEvent.keyDown(label, { key: 'Escape' });

    expect(label).toHaveValue('Design');
    expect(onMutate).not.toHaveBeenCalled();
  });

  it('renders the workflow surface in en-US', () => {
    render(
      <I18nProvider initialLocale="en-US">
        <StageWorkflowView {...props()} />
      </I18nProvider>,
    );

    expect(screen.getByRole('region', { name: 'Stage and workflow settings' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Stages & workflow' })).toBeInTheDocument();
    expect(screen.getByText('Workspace: /mock/workspace')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add Stage' })).toBeInTheDocument();
    expect(screen.getByRole('form', { name: 'Stage settings form' })).toBeInTheDocument();
  });
});

function workflowSnapshot(
  overrides: Partial<ReturnType<typeof createStageWorkflowFixture>> = {},
): StageWorkflowSnapshot {
  return projectStageWorkflowSnapshot(
    '/mock/workspace',
    { ...createStageWorkflowFixture(), ...overrides },
    createProviderModelSettingsFixture(),
    createSkillLibraryFixture().snapshot,
  );
}

function props(overrides: Partial<StageWorkflowViewProps> = {}): StageWorkflowViewProps {
  return {
    workspacePath: '/mock/workspace',
    snapshot: workflowSnapshot(),
    loading: false,
    error: null,
    mutationPending: false,
    mutationError: null,
    mutationRetryAvailable: false,
    onRefresh: vi.fn(),
    onMutate: vi.fn(async (_input: StageWorkflowMutationInput) => true),
    onRestoreDefaults: vi.fn(async (_input: RestoreStageWorkflowDefaultsInput) => true),
    onRetryMutation: vi.fn(),
    ...overrides,
  };
}
