import { useState } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type {
  ProviderModelImportPreview,
  ProviderModelMutationInput,
} from '../../domain/providerModelSettings';
import { createProviderModelSettingsFixture } from '../../mocks/fixtures/providerModelSettingsFixtures';
import { I18nProvider } from '../../i18n';
import { ProviderModelSettingsView, type ProviderModelSettingsViewProps } from './ProviderModelSettingsView';

describe('ProviderModelSettingsView', () => {
  it('renders loading, load error/retry, and defensive empty states', () => {
    const onRefresh = vi.fn();
    const { rerender } = render(<ProviderModelSettingsView {...props({ snapshot: null, loading: true, onRefresh })} />);
    expect(screen.getByRole('status')).toHaveTextContent('正在读取 Provider 设置');

    rerender(<ProviderModelSettingsView {...props({ snapshot: null, loading: false, error: 'load failed', onRefresh })} />);
    expect(screen.getByRole('alert')).toHaveTextContent('load failed');
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(onRefresh).toHaveBeenCalledTimes(1);

    rerender(<ProviderModelSettingsView {...props({
      snapshot: { ...createProviderModelSettingsFixture(), providers: [] },
      loading: false,
      onRefresh,
    })} />);
    expect(screen.getByText('没有可用的 Provider 设置')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('Mock fixture');
  });

  it('uses source-neutral copy for Mock and persisted settings', () => {
    render(<ProviderModelSettingsView {...props()} />);

    expect(screen.getByText('管理 Provider、Model 与默认模型；实际调用能力以当前运行时为准。')).toBeInTheDocument();
    expect(screen.getByText('仅记录凭据状态，不保存或回显凭据值。输入内容不会进入返回快照、错误或通知。')).toBeInTheDocument();
    expect(screen.getByText('维护模型元数据、启用状态与默认选择。')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/Mock 状态模拟|当前内存会话|Mock Catalog|临时 Mock|Composer 与发送队列/);
  });

  it('submits typed Provider and Model workflows', async () => {
    const onMutate = vi.fn().mockResolvedValue(true);
    render(<ProviderModelSettingsView {...props({ onMutate })} />);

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
    fireEvent.change(within(addModel).getByLabelText('描述'), { target: { value: 'Team model' } });
    fireEvent.submit(addModel);
    await waitFor(() => expect(onMutate).toHaveBeenCalledWith(expect.objectContaining({
      action: 'upsert-model',
      providerId: 'openai',
      model: expect.objectContaining({ id: 'openai-team-model' }),
    })));

    fireEvent.click(screen.getByRole('button', { name: '添加自定义 Provider' }));
    const addProvider = screen.getByRole('form', { name: '添加自定义 Provider 表单' });
    fireEvent.change(within(addProvider).getByLabelText('Provider ID'), { target: { value: 'team-provider' } });
    fireEvent.change(within(addProvider).getByLabelText('显示名称'), { target: { value: 'Team Provider' } });
    fireEvent.change(within(addProvider).getByLabelText('Base URL'), { target: { value: 'https://team.example.test/v1' } });
    fireEvent.submit(addProvider);
    await waitFor(() => expect(onMutate).toHaveBeenCalledWith(expect.objectContaining({
      action: 'create-provider',
      provider: expect.objectContaining({ id: 'team-provider' }),
    })));
  });

  it('validates forms locally before calling the mutation boundary', async () => {
    const onMutate = vi.fn().mockResolvedValue(true);
    render(<ProviderModelSettingsView {...props({ onMutate })} />);
    const providerForm = await screen.findByRole('form', { name: 'Provider 设置表单' });
    fireEvent.change(within(providerForm).getByLabelText('Base URL'), { target: { value: 'not-a-url' } });
    fireEvent.submit(providerForm);

    expect(await screen.findByRole('alert')).toHaveTextContent('请检查 Provider 字段');
    expect(onMutate).not.toHaveBeenCalled();
  });

  it('keeps credentials local on failure and removes the raw value after success', async () => {
    const secret = 'credential-value-that-must-not-leak';
    const onMutate = vi.fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    render(<ProviderModelSettingsView {...props({ onMutate })} />);
    const input = screen.getByLabelText('Provider 凭据') as HTMLInputElement;
    fireEvent.change(input, { target: { value: secret } });
    fireEvent.submit(screen.getByRole('form', { name: '设置 Provider 凭据表单' }));
    await waitFor(() => expect(onMutate).toHaveBeenCalledTimes(1));
    expect(input.value).toBe(secret);

    fireEvent.submit(screen.getByRole('form', { name: '设置 Provider 凭据表单' }));
    await waitFor(() => expect(input.value).toBe(''));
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
    expect(screen.getByRole('form', { name: 'Provider settings form' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Import config' })).toBeInTheDocument();
  });
});

function ImportHarness({ onApplyImport }: { onApplyImport: ProviderModelSettingsViewProps['onApplyImport'] }) {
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

function props(overrides: Partial<ProviderModelSettingsViewProps> = {}): ProviderModelSettingsViewProps {
  return {
    snapshot: createProviderModelSettingsFixture(),
    loading: false,
    error: null,
    mutationPending: false,
    mutationError: null,
    mutationRetryAvailable: false,
    importPreview: null,
    importPending: null,
    importError: null,
    onRefresh: vi.fn(),
    onMutate: vi.fn(async (_input: ProviderModelMutationInput) => true),
    onRetryMutation: vi.fn(),
    onPreviewImport: vi.fn(async () => true),
    onApplyImport: vi.fn(async () => true),
    onClearImport: vi.fn(),
    ...overrides,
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
    ...overrides,
  };
}
