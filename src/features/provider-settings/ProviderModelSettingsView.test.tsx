import { useState } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type {
  ProviderModelDiscoveryResult,
  ProviderModelImportPreview,
  ProviderModelMutationInput,
} from '../../domain/providerModelSettings';
import { createEmptyProviderModelSettingsFixture, createProviderModelSettingsFixture } from '../../mocks/fixtures/providerModelSettingsFixtures';
import { I18nProvider } from '../../i18n';
import { settingsMessages } from '../../i18n/messages/settings';
import { ProviderModelSettingsView, type ProviderModelSettingsViewProps, type ProviderModelSettingsViewState, type ProviderModelSettingsViewActions } from './ProviderModelSettingsView';

// Resolve the asserted copy from the real dictionary rather than restating it, so
// a wording change moves the assertion with it instead of turning it into a no-op.
const zhSettings = settingsMessages['zh-CN'];

describe('ProviderModelSettingsView', () => {
  it('renders loading, load error/retry, and defensive empty states', () => {
    const onRefresh = vi.fn();
    const { rerender } = render(<ProviderModelSettingsView {...props({ snapshot: null, loading: true, onRefresh })} />);
    expect(screen.getByRole('status')).toHaveTextContent('正在读取 Provider 设置');

    rerender(<ProviderModelSettingsView {...props({ snapshot: null, loading: false, error: 'load failed', onRefresh })} />);
    expect(screen.getByRole('alert')).toHaveTextContent('load failed');
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(onRefresh).toHaveBeenCalledTimes(1);

    rerender(<ProviderModelSettingsView {...props({ snapshot: null, loading: false, onRefresh })} />);
    expect(screen.getByText('没有可用的 Provider 设置')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('Mock fixture');
  });

  it('discloses the weaker master-key protection on targets without a credential-store adapter', () => {
    render(<ProviderModelSettingsView {...props()} />);

    const notice = screen.getByTestId('provider-credential-protection-disclosure');
    expect(notice).toHaveAttribute('role', 'status');
    expect(notice).toHaveTextContent(zhSettings['settings.providers.credentialProtection.title']);
    expect(notice).toHaveTextContent(zhSettings['settings.providers.credentialProtection.message']);
    // The disclosure is only useful when the reader can tell whether it concerns
    // them, so the weaker platforms and the stronger one must all be named.
    expect(notice).toHaveTextContent('Windows');
    expect(notice).toHaveTextContent('macOS');
    expect(notice).toHaveTextContent('Linux');
    // Owner's call: the notice is static and therefore also renders on Windows,
    // where the limitation does not apply, so it must not carry the amber warning
    // treatment that genuine problems use.
    expect(notice).not.toHaveClass('bg-amber-50');
  });

  it('shows the credential-protection disclosure even with no provider configured', () => {
    render(<ProviderModelSettingsView {...props({
      snapshot: createEmptyProviderModelSettingsFixture(),
      loading: false,
    })} />);

    expect(screen.getByTestId('provider-credential-protection-disclosure')).toHaveTextContent(
      zhSettings['settings.providers.credentialProtection.message'],
    );
  });

  it('guides configuration instead of reporting failure for an empty snapshot', () => {
    const onRefresh = vi.fn();
    render(<ProviderModelSettingsView {...props({
      snapshot: createEmptyProviderModelSettingsFixture(),
      loading: false,
      onRefresh,
    })} />);

    expect(screen.getByText('还没有配置 Provider')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('没有可用的 Provider 设置');
    expect(document.body.textContent).not.toContain('重新加载');

    fireEvent.click(screen.getByRole('button', { name: '添加 Provider' }));
    expect(screen.getByRole('form', { name: '添加自定义 Provider 表单' })).toBeInTheDocument();
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it('uses source-neutral copy for Mock and persisted settings', () => {
    render(<ProviderModelSettingsView {...props()} />);
    fireEvent.click(screen.getByRole('button', { name: /Anthropic/ }));

    expect(screen.getByText('管理 Provider、Model 与默认模型；实际调用能力以当前运行时为准。')).toBeInTheDocument();
    expect(screen.getByText('维护模型元数据、启用状态与默认选择。')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/Mock 状态模拟|当前内存会话|Mock Catalog|临时 Mock|Composer 与发送队列/);
  });

  it('submits typed Provider and Model workflows', async () => {
    const onMutate = vi.fn().mockResolvedValue(true);
    const onDiscoverModels = vi.fn().mockResolvedValue({
      models: [{ id: 'openai-team-model', label: 'OpenAI Team Model' }],
    });
    render(<ProviderModelSettingsView {...props({ onMutate, onDiscoverModels })} />);

    fireEvent.click(screen.getByRole('button', { name: /OpenAI/ }));
    const providerForm = await screen.findByRole('form', { name: 'Provider 设置表单' });
    fireEvent.change(within(providerForm).getByLabelText('显示名称'), { target: { value: 'OpenAI Team' } });
    fireEvent.submit(providerForm);
    await waitFor(() => expect(onMutate).toHaveBeenCalledWith(expect.objectContaining({
      action: 'update-provider',
      providerId: 'openai',
      displayName: 'OpenAI Team',
      expectedRevision: 1,
    })));

    fireEvent.click(screen.getByRole('button', { name: '添加 Model' }));
    const addModel = screen.getByRole('form', { name: '添加 Model 表单' });
    fireEvent.change(within(addModel).getByLabelText('Model ID'), { target: { value: 'openai-team-model' } });
    fireEvent.change(within(addModel).getByLabelText('显示名称'), { target: { value: 'OpenAI Team Model' } });
    fireEvent.change(within(addModel).getByLabelText('模型协议'), { target: { value: 'openai-responses' } });
    fireEvent.submit(addModel);
    await waitFor(() => expect(onMutate).toHaveBeenCalledWith(expect.objectContaining({
      action: 'upsert-model',
      providerId: 'openai',
      model: expect.objectContaining({ id: 'openai-team-model', label: 'OpenAI Team Model' }),
    })));

    fireEvent.click(screen.getByRole('button', { name: '添加自定义 Provider' }));
    const addProvider = screen.getByRole('form', { name: '添加自定义 Provider 表单' });
    fireEvent.change(within(addProvider).getByLabelText('显示名称'), { target: { value: 'Team Provider' } });
    fireEvent.change(within(addProvider).getByLabelText('API 根地址'), { target: { value: 'https://team.example.test/v1' } });
    fireEvent.submit(addProvider);
    await waitFor(() => expect(onMutate).toHaveBeenCalledWith(expect.objectContaining({
      action: 'create-provider',
      // The identifier is derived from the name; the form never asks for it.
      provider: expect.objectContaining({ id: 'team-provider' }),
    })));
  });

  it('accepts an API key when creating a Provider and stores it once the Provider exists', async () => {
    const onMutate = vi.fn().mockResolvedValue(true);
    render(<ProviderModelSettingsView {...props({ onMutate })} />);

    fireEvent.click(screen.getByRole('button', { name: '添加自定义 Provider' }));
    const addProvider = screen.getByRole('form', { name: '添加自定义 Provider 表单' });
    fireEvent.change(within(addProvider).getByLabelText('显示名称'), { target: { value: 'Team Provider' } });
    fireEvent.change(within(addProvider).getByLabelText('API 根地址'), { target: { value: 'https://team.example.test/v1' } });
    fireEvent.change(within(addProvider).getByLabelText('API密钥'), { target: { value: 'team-provider-secret' } });
    fireEvent.submit(addProvider);

    await waitFor(() => expect(onMutate).toHaveBeenCalledWith(expect.objectContaining({
      action: 'create-provider',
      provider: expect.objectContaining({ id: 'team-provider' }),
    })));
    await waitFor(() => expect(onMutate).toHaveBeenCalledWith(expect.objectContaining({
      action: 'set-credential',
      providerId: 'team-provider',
      secret: 'team-provider-secret',
    })));
    expect(screen.queryByDisplayValue('team-provider-secret')).not.toBeInTheDocument();
  });

  it('prefills a quick preset and creates Provider, API key and initial model in one step', async () => {
    const onMutate = vi.fn().mockResolvedValue(true);
    render(<ProviderModelSettingsView {...props({ onMutate })} />);

    fireEvent.click(screen.getByRole('button', { name: '添加自定义 Provider' }));
    const addProvider = screen.getByRole('form', { name: '添加自定义 Provider 表单' });
    fireEvent.click(within(addProvider).getByRole('button', { name: /DeepSeek 官方/ }));
    expect(within(addProvider).getByLabelText('显示名称')).toHaveValue('DeepSeek');
    expect(within(addProvider).getByLabelText('API 根地址')).toHaveValue('https://api.deepseek.com/v1');
    expect(within(addProvider).getByLabelText('初始默认模型 ID')).toHaveValue('deepseek-chat');
    fireEvent.change(within(addProvider).getByLabelText('API密钥'), { target: { value: 'deepseek-secret' } });
    fireEvent.submit(addProvider);

    await waitFor(() => expect(onMutate).toHaveBeenCalledWith(expect.objectContaining({
      action: 'upsert-model',
      providerId: 'deepseek',
      model: expect.objectContaining({ id: 'deepseek-chat', protocol: 'openai-completions' }),
    })));
    expect(onMutate.mock.calls.map(([input]) => input.action)).toEqual([
      'create-provider',
      'set-credential',
      'upsert-model',
    ]);
  });

  it('tests the selected Provider connection and reports the result inline', async () => {
    const onDiscoverModels = vi.fn().mockResolvedValue({
      models: [{ id: 'gpt-a', label: 'gpt-a' }, { id: 'gpt-b', label: 'gpt-b' }],
    });
    render(<ProviderModelSettingsView {...props({ onDiscoverModels })} />);

    fireEvent.click(screen.getByRole('button', { name: '测试连接' }));
    await waitFor(() => expect(screen.getByTestId('provider-connection-probe-status'))
      .toHaveTextContent('连接正常（检测到 2 个模型）'));
    expect(onDiscoverModels).toHaveBeenCalledWith(expect.objectContaining({ providerId: 'anthropic' }));
  });

  it('keeps provider payloads protocol-free and puts the protocol on each model', async () => {
    const onMutate = vi.fn().mockResolvedValue(true);
    render(<ProviderModelSettingsView {...props({ onMutate })} />);

    fireEvent.click(screen.getByRole('button', { name: /OpenAI/ }));
    const providerForm = await screen.findByRole('form', { name: 'Provider 设置表单' });
    // Provider forms carry no protocol selector at all.
    expect(within(providerForm).queryByLabelText('模型协议')).not.toBeInTheDocument();
    fireEvent.change(within(providerForm).getByLabelText('API 根地址'), { target: { value: 'https://proxy.example.test/v1' } });
    fireEvent.submit(providerForm);
    await waitFor(() => expect(onMutate).toHaveBeenCalledWith(expect.objectContaining({
      action: 'update-provider',
      providerId: 'openai',
      baseUrl: 'https://proxy.example.test/v1',
    })));
    expect(onMutate).not.toHaveBeenCalledWith(
      expect.objectContaining({ action: 'update-provider', protocol: expect.anything() }),
    );

    // The model form requires an explicit protocol per model.
    fireEvent.click(screen.getByRole('button', { name: '添加 Model' }));
    const addModel = screen.getByRole('form', { name: '添加 Model 表单' });
    fireEvent.change(within(addModel).getByLabelText('Model ID'), { target: { value: 'gpt-5.2-turbo' } });
    fireEvent.change(within(addModel).getByLabelText('显示名称'), { target: { value: 'GPT 5.2' } });
    fireEvent.submit(addModel);
    expect(await screen.findByRole('alert')).toHaveTextContent('请选择该 Model 使用的协议');
    expect(onMutate).not.toHaveBeenCalledWith(expect.objectContaining({ action: 'upsert-model' }));

    fireEvent.change(within(addModel).getByLabelText('模型协议'), { target: { value: 'openai-responses' } });
    fireEvent.submit(addModel);
    await waitFor(() => expect(onMutate).toHaveBeenCalledWith(expect.objectContaining({
      action: 'upsert-model',
      providerId: 'openai',
      model: expect.objectContaining({ id: 'gpt-5.2-turbo', protocol: 'openai-responses' }),
    })));
  });

  it('prefills the protocol from the catalog on model-id blur and lets the user override it', async () => {
    const onMutate = vi.fn().mockResolvedValue(true);
    const onSuggestModelProtocol = vi.fn().mockResolvedValue({
      protocol: 'anthropic-messages',
      source: 'provider-model-exact',
      catalogVersion: 'v1-test',
    });
    render(<ProviderModelSettingsView {...props({ onMutate, onSuggestModelProtocol })} />);
    fireEvent.click(screen.getByRole('button', { name: /Anthropic/ }));
    fireEvent.click(screen.getByRole('button', { name: '添加 Model' }));
    const addModel = screen.getByRole('form', { name: '添加 Model 表单' });
    const idInput = within(addModel).getByLabelText('Model ID');
    fireEvent.change(idInput, { target: { value: 'claude-sonnet-4-5' } });
    fireEvent.blur(idInput);

    expect(onSuggestModelProtocol).toHaveBeenCalledWith('anthropic', 'claude-sonnet-4-5');
    await waitFor(() => expect(within(addModel).getByLabelText('模型协议')).toHaveValue('anthropic-messages'));
    // The catalog prefill is visible and attributable.
    expect(within(addModel).getByText(/已根据内置模型目录预选/)).toBeInTheDocument();

    // The user override wins over the prefill.
    fireEvent.change(within(addModel).getByLabelText('模型协议'), { target: { value: 'openai-completions' } });
    fireEvent.submit(addModel);
    await waitFor(() => expect(onMutate).toHaveBeenCalledWith(expect.objectContaining({
      action: 'upsert-model',
      model: expect.objectContaining({ id: 'claude-sonnet-4-5', protocol: 'openai-completions' }),
    })));
  });

  it('keeps a master-detail Provider list and derives the identifier from the name', async () => {
    render(<ProviderModelSettingsView {...props()} />);

    // First provider is selected on arrival; the editor lives on the right.
    expect(screen.getByRole('region', { name: 'Provider 列表' })).toBeInTheDocument();
    const anthropic = screen.getByRole('button', { name: '选择提供方 Anthropic' });
    expect(anthropic).toHaveAttribute('aria-pressed', 'true');
    const card = screen.getByRole('form', { name: 'Provider 设置表单' });
    expect(within(card).getByLabelText('API密钥')).toBeInTheDocument();
    expect(within(card).getByLabelText('API 根地址')).toHaveValue('https://api.anthropic.com');
    expect(screen.getByRole('region', { name: 'Model 设置' })).toHaveTextContent('Claude Sonnet');

    fireEvent.click(screen.getByRole('button', { name: '选择提供方 OpenAI' }));
    expect(screen.getByRole('button', { name: '选择提供方 Anthropic' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getAllByRole('form', { name: 'Provider 设置表单' })).toHaveLength(1);
    expect(screen.getByLabelText('API 根地址')).toHaveValue('https://api.openai.com/v1');

    // Clicking the same row keeps the editor open.
    fireEvent.click(screen.getByRole('button', { name: '选择提供方 OpenAI' }));
    expect(screen.getByRole('form', { name: 'Provider 设置表单' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '选择提供方 OpenAI' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: '添加自定义 Provider' }));
    const addProvider = screen.getByRole('form', { name: '添加自定义 Provider 表单' });
    expect(screen.queryByRole('form', { name: 'Provider 设置表单' })).not.toBeInTheDocument();
    expect(within(addProvider).queryByLabelText('Provider ID')).not.toBeInTheDocument();
    fireEvent.change(within(addProvider).getByLabelText('显示名称'), { target: { value: 'Acme Gateway' } });
  });

  it('validates forms locally before calling the mutation boundary', async () => {
    const onMutate = vi.fn().mockResolvedValue(true);
    render(<ProviderModelSettingsView {...props({ onMutate })} />);
    fireEvent.click(screen.getByRole('button', { name: /Anthropic/ }));
    const providerForm = await screen.findByRole('form', { name: 'Provider 设置表单' });
    fireEvent.change(within(providerForm).getByLabelText('API 根地址'), { target: { value: 'not-a-url' } });
    fireEvent.submit(providerForm);

    expect(await screen.findByRole('alert')).toHaveTextContent('请检查 Provider 字段');
    expect(onMutate).not.toHaveBeenCalled();
  });

  it('keeps credentials local on failure and removes the raw value after success', async () => {
    const secret = 'credential-value-that-must-not-leak';
    // Saving commits the profile first, then the key. The profile write is
    // refused once, so the typed key must survive to be retried.
    const onMutate = vi.fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValue(true);
    render(<ProviderModelSettingsView {...props({ onMutate })} />);
    fireEvent.click(screen.getByRole('button', { name: /Anthropic/ }));
    const input = screen.getByLabelText('API密钥') as HTMLInputElement;
    fireEvent.change(input, { target: { value: secret } });
    fireEvent.submit(screen.getByRole('form', { name: 'Provider 设置表单' }));
    await waitFor(() => expect(onMutate).toHaveBeenCalledTimes(1));
    expect(input.value).toBe(secret);

    fireEvent.submit(screen.getByRole('form', { name: 'Provider 设置表单' }));
    await waitFor(() => expect(input.value).toBe(''));
    // The secret only ever travels in the credential mutation, never in the
    // profile write beside it.
    expect(onMutate).toHaveBeenCalledWith(expect.objectContaining({
      action: 'set-credential',
      providerId: 'anthropic',
      secret,
    }));
    expect(onMutate).not.toHaveBeenCalledWith(expect.objectContaining({ action: 'update-provider', secret }));
    expect(screen.queryByDisplayValue(secret)).not.toBeInTheDocument();
    expect(screen.queryByText(secret)).not.toBeInTheDocument();
  });

  it('clears raw import text after preview and renders typed apply output', async () => {
    const secret = 'imported-credential-that-must-not-leak';
    const onApplyImport = vi.fn().mockResolvedValue(true);
    render(<ImportHarness onApplyImport={onApplyImport} />);

    fireEvent.click(screen.getByRole('button', { name: '导入配置' }));
    const input = screen.getByLabelText('导入 Provider JSON') as HTMLTextAreaElement;
    fireEvent.change(input, {
      target: { value: JSON.stringify({ version: 1, providers: [{ id: 'team', credential: secret }] }) },
    });
    fireEvent.submit(screen.getByRole('form', { name: 'Provider 配置导入表单' }));

    await waitFor(() => expect(screen.getByRole('region', { name: '导入预览结果' })).toBeInTheDocument());
    expect(input.value).toBe('');
    expect(screen.queryByText(secret)).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue(expect.stringContaining(secret))).not.toBeInTheDocument();
    expect(screen.getByText('新增 Provider').parentElement).toHaveTextContent('1');
    expect(screen.getByText('应用后将清除以下模型角色绑定：review')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '应用导入' }));
    expect(onApplyImport).toHaveBeenCalledWith('provider-import-1');
  });

  it('shows blocking import conflicts, pending locks, and bounded local scroll surfaces', () => {
    const preview = importPreview({
      canApply: false,
      conflicts: [{
        code: 'provider-kind-conflict',
        message: 'Provider 类型冲突',
        providerId: 'anthropic',
        modelId: null,
      }],
    });
    const { container } = render(<ProviderModelSettingsView {...props({
      mutationPending: true,
      importPreview: preview,
    })} />);
    expect(screen.getByRole('button', { name: '刷新 Provider 设置' })).toBeDisabled();
    expect(container.querySelectorAll('.overflow-y-auto').length).toBeGreaterThan(0);
  });

  it('offers an explicit retry only for retained non-credential mutations', () => {
    const onRetryMutation = vi.fn();
    const { rerender } = render(<ProviderModelSettingsView {...props({
      mutationError: 'update failed',
      mutationRetryAvailable: true,
      onRetryMutation,
    })} />);

    fireEvent.click(screen.getByRole('button', { name: '重试变更' }));
    expect(onRetryMutation).toHaveBeenCalledTimes(1);

    rerender(<ProviderModelSettingsView {...props({
      mutationError: 'credential update failed',
      mutationRetryAvailable: false,
      onRetryMutation,
    })} />);
    expect(screen.queryByRole('button', { name: '重试变更' })).not.toBeInTheDocument();
  });

  it('renders the settings surface in en-US', () => {
    render(
      <I18nProvider initialLocale="en-US">
        <ProviderModelSettingsView {...props()} />
      </I18nProvider>,
    );

    expect(screen.getByRole('region', { name: 'Provider and model settings' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Providers & models' })).toBeInTheDocument();
    expect(screen.getByText(/Manage providers, models/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Anthropic/ }));
    expect(screen.getByRole('form', { name: 'Provider settings form' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Import config' })).toBeInTheDocument();
  });

  it('keeps a Model description the form no longer edits', async () => {
    const onMutate = vi.fn().mockResolvedValue(true);
    render(<ProviderModelSettingsView {...props({ onMutate })} />);
    fireEvent.click(screen.getByRole('button', { name: /Anthropic/ }));

    // Anthropic seeds two Models; the first row is Claude Sonnet.
    fireEvent.click(screen.getAllByRole('button', { name: '编辑' })[0]);
    const editModel = screen.getByRole('form', { name: '编辑 Model 表单' });
    expect(within(editModel).queryByLabelText('描述')).not.toBeInTheDocument();
    fireEvent.change(within(editModel).getByLabelText('显示名称'), { target: { value: 'Claude Sonnet 2' } });
    fireEvent.submit(editModel);

    await waitFor(() => expect(onMutate).toHaveBeenCalledWith(expect.objectContaining({
      action: 'upsert-model',
      model: expect.objectContaining({
        id: 'claude-sonnet',
        label: 'Claude Sonnet 2',
        description: 'Balanced reasoning and implementation',
      }),
    })));
  });

  it('stores K/M capacities and adopts only selected new discovery candidates', async () => {
    const onMutate = vi.fn().mockResolvedValue(true);
    const onDiscoverModels = vi.fn().mockResolvedValue({
      models: [
        {
          id: 'claude-sonnet', label: 'Existing', contextWindow: 999_000, maxTokens: 99_000,
          protocolSuggestion: {
            protocol: 'anthropic-messages', source: 'provider-catalog-uniform', catalogVersion: 'v1-test',
          },
        },
        { id: 'vendor/new-model', label: 'New Model', contextWindow: 256_000, maxTokens: 32_000, protocolSuggestion: null },
        { id: 'vendor/new-model', label: 'Duplicate New Model', contextWindow: 256_000, maxTokens: 32_000, protocolSuggestion: null },
        { id: 'invalid model id', label: 'Invalid Model', contextWindow: 256_000, maxTokens: 32_000, protocolSuggestion: null },
        { id: 'manual/model', label: 'Manual Model', contextWindow: 1_000_000, maxTokens: 32_000, protocolSuggestion: null },
      ],
    });
    render(<ProviderModelSettingsView {...props({ onMutate, onDiscoverModels })} />);
    fireEvent.click(screen.getByRole('button', { name: /Anthropic/ }));

    fireEvent.click(screen.getByRole('button', { name: '添加 Model' }));
    const addModel = screen.getByRole('form', { name: '添加 Model 表单' });
    fireEvent.change(within(addModel).getByLabelText('Model ID'), { target: { value: 'manual/model' } });
    fireEvent.change(within(addModel).getByLabelText('显示名称'), { target: { value: 'Manual Model' } });
    fireEvent.change(within(addModel).getByLabelText('上下文窗口'), { target: { value: '1M' } });
    fireEvent.change(within(addModel).getByLabelText('最大输出 Token'), { target: { value: '32K' } });
    // Manual entry requires an explicit protocol choice.
    fireEvent.change(within(addModel).getByLabelText('模型协议'), { target: { value: 'openai-completions' } });
    fireEvent.submit(addModel);
    await waitFor(() => expect(onMutate).toHaveBeenCalledWith(expect.objectContaining({
      action: 'upsert-model',
      model: expect.objectContaining({ contextWindow: 1_000_000, maxTokens: 32_000 }),
    })));

    fireEvent.change(screen.getByLabelText('API 根地址'), {
      target: { value: 'https://proxy.example.test/v1' },
    });
    fireEvent.change(screen.getByLabelText('API密钥'), {
      target: { value: 'temporary-secret' },
    });
    fireEvent.click(screen.getByRole('button', { name: '发现模型' }));
    expect(onDiscoverModels).toHaveBeenCalledWith({
      providerId: 'anthropic',
      baseUrl: 'https://proxy.example.test/v1',
      credential: 'temporary-secret',
    });
    expect(await screen.findByRole('dialog', { name: '发现的模型' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /Existing/ })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: /New Model/ })).toBeChecked();
    expect(screen.getAllByRole('checkbox', { name: /New Model/ })).toHaveLength(1);
    expect(screen.queryByRole('checkbox', { name: /Invalid Model/ })).not.toBeInTheDocument();
    // The catalog suggestion is visible and preselected on the existing model.
    expect(screen.getByText(/来自模型目录/)).toBeInTheDocument();

    // Adoption is blocked while a picked candidate has no protocol...
    const adoptButton = screen.getByRole('button', { name: '添加已选模型' });
    expect(adoptButton).toBeDisabled();
    // ...and proceeds once the user chooses one for the unprefilled candidate.
    const newModelRow = screen.getByRole('checkbox', { name: /New Model/ }).closest('label') as HTMLElement;
    const newModelProtocolSelect = newModelRow.querySelector('select') as HTMLSelectElement;
    fireEvent.change(newModelProtocolSelect, { target: { value: 'openai-responses' } });
    expect(newModelProtocolSelect).toHaveValue('openai-responses');
    // The manually added model is picked too (the snapshot prop is static in
    // this harness), so every picked candidate needs a protocol choice.
    const manualRow = screen.getByRole('checkbox', { name: /Manual Model/ }).closest('label') as HTMLElement;
    fireEvent.change(manualRow.querySelector('select') as HTMLSelectElement, {
      target: { value: 'openai-completions' },
    });
    await waitFor(() => expect(adoptButton).toBeEnabled());
    fireEvent.click(adoptButton);
    await waitFor(() => expect(onMutate).toHaveBeenCalledWith(expect.objectContaining({
      action: 'upsert-model',
      model: expect.objectContaining({
        id: 'vendor/new-model',
        contextWindow: 256_000,
        maxTokens: 32_000,
        protocol: 'openai-responses',
      }),
    })));
    expect(onMutate).not.toHaveBeenCalledWith(expect.objectContaining({
      model: expect.objectContaining({ id: 'claude-sonnet', contextWindow: 999_000 }),
    }));
  });

  it('drops a discovery result after switching providers', async () => {
    let resolveDiscovery!: (result: ProviderModelDiscoveryResult) => void;
    const onDiscoverModels = vi.fn().mockReturnValue(new Promise((resolve) => {
      resolveDiscovery = resolve;
    }));
    render(<ProviderModelSettingsView {...props({ onDiscoverModels })} />);
    fireEvent.click(screen.getByRole('button', { name: '选择提供方 Anthropic' }));
    fireEvent.click(screen.getByRole('button', { name: '发现模型' }));
    fireEvent.click(screen.getByRole('button', { name: '选择提供方 OpenAI' }));

    resolveDiscovery({ models: [{ id: 'late-model', label: 'Late model', protocolSuggestion: null }] });
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '发现的模型' })).not.toBeInTheDocument();
      expect(screen.queryByText('late-model')).not.toBeInTheDocument();
    });
  });

  it('blocks an unclassified manual model until a protocol is chosen (no listing gate)', async () => {
    const onMutate = vi.fn().mockResolvedValue(true);
    const onDiscoverModels = vi.fn();
    render(<ProviderModelSettingsView {...props({ onMutate, onDiscoverModels })} />);
    fireEvent.click(screen.getByRole('button', { name: /Anthropic/ }));
    fireEvent.click(screen.getByRole('button', { name: '添加 Model' }));
    const addModel = screen.getByRole('form', { name: '添加 Model 表单' });
    fireEvent.change(within(addModel).getByLabelText('Model ID'), { target: { value: 'dddd' } });
    fireEvent.change(within(addModel).getByLabelText('显示名称'), { target: { value: 'Dummy' } });
    fireEvent.submit(addModel);

    expect(await screen.findByRole('alert')).toHaveTextContent('请选择该 Model 使用的协议');
    expect(onMutate).not.toHaveBeenCalled();
    // Unknown model ids are hand-added with an explicit protocol instead of
    // being gated on a discovery listing.
    expect(onDiscoverModels).not.toHaveBeenCalled();

    fireEvent.change(within(addModel).getByLabelText('模型协议'), { target: { value: 'openai-completions' } });
    fireEvent.submit(addModel);
    await waitFor(() => expect(onMutate).toHaveBeenCalledWith(expect.objectContaining({
      action: 'upsert-model',
      model: expect.objectContaining({ id: 'dddd', protocol: 'openai-completions' }),
    })));
  });
});

function ImportHarness({ onApplyImport }: { onApplyImport: ProviderModelSettingsViewActions['onApplyImport'] }) {
  const [preview, setPreview] = useState<ProviderModelImportPreview | null>(null);
  return (
    <ProviderModelSettingsView
      {...props({
        importPreview: preview,
        onPreviewImport: async () => {
          setPreview(importPreview());
          return true;
        },
        onApplyImport,
        onClearImport: () => setPreview(null),
      })}
    />
  );
}

function props(overrides: Partial<ProviderModelSettingsViewState & ProviderModelSettingsViewActions> = {}): ProviderModelSettingsViewProps {
  const flat: ProviderModelSettingsViewState & ProviderModelSettingsViewActions = {
    snapshot: createProviderModelSettingsFixture(),
    loading: false,
    error: null,
    mutationPending: false,
    mutationError: null,
    mutationRetryAvailable: false,
    importPreview: null,
    importPending: null,
    importError: null,
    importNotice: null,
    onRefresh: vi.fn(),
    onMutate: vi.fn(async (_input: ProviderModelMutationInput) => true),
    onRetryMutation: vi.fn(),
    onPreviewImport: vi.fn(async () => true),
    onApplyImport: vi.fn(async () => true),
    onClearImport: vi.fn(),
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
      importPreview: flat.importPreview,
      importPending: flat.importPending,
      importError: flat.importError,
      importNotice: flat.importNotice,
    },
    actions: {
      onRefresh: flat.onRefresh,
      onMutate: flat.onMutate,
      onRetryMutation: flat.onRetryMutation,
      onPreviewImport: flat.onPreviewImport,
      onApplyImport: flat.onApplyImport,
      onClearImport: flat.onClearImport,
      onDiscoverModels: flat.onDiscoverModels,
      onSuggestModelProtocol: flat.onSuggestModelProtocol,
    },
  };
}

function importPreview(overrides: Partial<ProviderModelImportPreview> = {}): ProviderModelImportPreview {
  return {
    id: 'provider-import-1',
    baseRevision: 1,
    canApply: true,
    hasChanges: true,
    counts: {
      providersCreated: 1,
      providersUpdated: 0,
      modelsCreated: 1,
      modelsUpdated: 0,
      unchanged: 0,
      credentialChanges: 1,
    },
    conflicts: [],
    warnings: [{ code: 'retained', message: '未出现的条目将被保留。', providerId: null, modelId: null }],
    clearedRoles: ['review'],
    ...overrides,
  };
}
