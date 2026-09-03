import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../i18n';
import type { ProviderModelMutationInput } from '../../domain/providerModelSettings';
import { createProviderModelSettingsFixture } from '../../mocks/fixtures/providerModelSettingsFixtures';
import { ModelRoutingSettingsPanel } from './ModelRoutingSettingsPanel';

function renderPanel(overrides: Partial<Parameters<typeof ModelRoutingSettingsPanel>[0]> = {}) {
  const onMutate = vi.fn<(input: ProviderModelMutationInput) => Promise<boolean>>().mockResolvedValue(true);
  const props = {
    snapshot: createProviderModelSettingsFixture(),
    busy: false,
    onMutate,
    ...overrides,
  };
  render(<I18nProvider><ModelRoutingSettingsPanel {...props} /></I18nProvider>);
  return { onMutate };
}

describe('ModelRoutingSettingsPanel', () => {
  it('starts collapsed with an accurate no-overrides summary', () => {
    renderPanel();
    expect(screen.getByRole('region', { name: '自动工作模型分工设置' })).toHaveTextContent('无阶段模型覆盖');
    expect(screen.queryByText('模板动作')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '配置' }));
    expect(screen.getByText(/Auto Work 始终自动选择工作路径/)).toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: '模型路由预览' })).toBeInTheDocument();
  });

  it('applies the two-model template to the canonical roles and saves once', async () => {
    const snapshot = createProviderModelSettingsFixture();
    snapshot.providers.find((provider) => provider.id === 'openai')!.credential.status = 'configured';
    const { onMutate } = renderPanel({ snapshot });
    fireEvent.click(screen.getByRole('button', { name: '配置' }));
    fireEvent.click(screen.getByRole('button', { name: '套用双模型模板' }));
    fireEvent.change(screen.getByLabelText('推理/审查模型'), { target: { value: 'claude-sonnet' } });
    fireEvent.change(screen.getByLabelText('日常/执行模型'), { target: { value: 'gpt-5-codex' } });
    fireEvent.click(screen.getByRole('button', { name: '应用模板' }));
    expect(screen.getByText(/5 个阶段中 5 个已覆盖，涉及 2 个指定模型/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '保存模型分工' }));
    await waitFor(() => expect(onMutate).toHaveBeenCalledTimes(1));
    expect(onMutate).toHaveBeenCalledWith(expect.objectContaining({
      action: 'set-model-roles',
      expectedRevision: 1,
      roles: {
        judge: 'claude-sonnet',
        plan: 'claude-sonnet',
        review: 'claude-sonnet',
        direct: 'gpt-5-codex',
        execute: 'gpt-5-codex',
        search: null,
      },
    }));
  });

  it('clears all overrides only after confirmation and keeps Auto Work enabled', () => {
    const snapshot = createProviderModelSettingsFixture();
    snapshot.modelRoles = {
      judge: 'claude-sonnet', direct: null, plan: 'claude-sonnet', execute: null, review: 'gpt-5-codex', search: null,
    };
    renderPanel({ snapshot });
    fireEvent.click(screen.getByRole('button', { name: '配置' }));
    fireEvent.click(screen.getByRole('button', { name: '全部跟随对话模型' }));
    expect(screen.getByRole('button', { name: '确认清空覆盖' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '确认清空覆盖' }));
    expect(screen.getByText('无阶段模型覆盖')).toBeInTheDocument();
    expect(screen.getByText(/不会关闭 Auto Work/)).toBeInTheDocument();
  });

  it('surfaces conflict and does not save stale drafts', () => {
    const { onMutate } = renderPanel();
    fireEvent.click(screen.getByRole('button', { name: '配置' }));
    fireEvent.click(screen.getByRole('button', { name: '逐角色配置' }));
    fireEvent.click(screen.getByRole('button', { name: '高级角色与路由' }));
    fireEvent.click(screen.getByRole('button', { name: '保存模型分工' }));
    expect(onMutate).not.toHaveBeenCalled();
  });
});
