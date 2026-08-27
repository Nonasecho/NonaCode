import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { AppSettingsState } from '../../shared/appSettingsState';
import {
  createAppSettingsFixture,
  createAppUpdateFixture,
} from '../../mocks/fixtures/appSettingsFixtures';
import { I18nProvider } from '../../i18n';
import { AppSettingsView } from './AppSettingsView';

describe('AppSettingsView', () => {
  it('renders typed theme, language, general, about, network, and update controls', () => {
    const state = createState();
    render(<AppSettingsView state={state} />);
    const view = screen.getByTestId('app-settings-view');

    expect(within(view).getByRole('heading', { name: '外观' })).toBeInTheDocument();
    expect(within(view).getByRole('heading', { name: '界面语言' })).toBeInTheDocument();
    expect(within(view).getByRole('heading', { name: '通用' })).toBeInTheDocument();
    expect(within(view).getByRole('heading', { name: '网络代理' })).toBeInTheDocument();
    expect(within(view).getByRole('heading', { name: '关于 NonaCode' })).toBeInTheDocument();
    expect(within(view).getByRole('heading', { name: '应用更新' })).toBeInTheDocument();
    expect(within(view).getByRole('radio', { name: /跟随系统/ })).toHaveAttribute('aria-checked', 'true');
    expect(within(view).getByLabelText('语言')).toHaveValue('zh-CN');
    expect(within(view).getByRole('checkbox', { name: /启动时恢复上次会话/ })).toBeChecked();
    expect(within(view).getByRole('radio', { name: /系统代理/ })).toHaveAttribute('aria-checked', 'true');
    expect(within(view).getByTestId('app-network-proxy-url')).toBeDisabled();
    expect(within(view).getByText('凭据未配置')).toBeInTheDocument();
    expect(within(view).getByText('0.1.0')).toBeInTheDocument();
    expect(within(view).getByText('Mock Settings Refresh')).toBeInTheDocument();
  });

  it('edits and saves the custom network proxy', () => {
    const state = createState();
    render(<AppSettingsView state={state} />);

    fireEvent.click(screen.getByRole('radio', { name: /自定义/ }));
    const url = screen.getByTestId('app-network-proxy-url');
    expect(url).toBeEnabled();
    fireEvent.change(url, { target: { value: 'http://corp-user:hunter2@192.168.3.19:8080' } });
    fireEvent.change(screen.getByTestId('app-network-proxy-password'), {
      target: { value: 'explicit-password' },
    });
    fireEvent.click(screen.getByTestId('app-network-proxy-save'));

    expect(state.setNetworkProxy).toHaveBeenCalledWith(
      'custom',
      'http://corp-user:hunter2@192.168.3.19:8080',
      'explicit-password',
    );
  });

  it('keeps the network save disabled until the custom url is valid', () => {
    const state = createState();
    render(<AppSettingsView state={state} />);

    fireEvent.click(screen.getByRole('radio', { name: /自定义/ }));
    expect(screen.getByTestId('app-network-proxy-save')).toBeDisabled();
    expect(screen.getByText('应用网络代理地址必填')).toBeInTheDocument();

    fireEvent.change(screen.getByTestId('app-network-proxy-url'), {
      target: { value: 'ftp://proxy.example.test' },
    });
    expect(screen.getByTestId('app-network-proxy-save')).toBeDisabled();

    // Switching to direct clears the requirement.
    fireEvent.click(screen.getByRole('radio', { name: /直连/ }));
    expect(screen.getByTestId('app-network-proxy-save')).toBeEnabled();
    fireEvent.click(screen.getByTestId('app-network-proxy-save'));
    expect(state.setNetworkProxy).toHaveBeenCalledWith('direct', '', undefined);
  });

  it('forwards user intent through typed callbacks', () => {
    const state = createState();
    render(<AppSettingsView state={state} />);

    fireEvent.click(screen.getByRole('radio', { name: /深色/ }));
    fireEvent.change(screen.getByLabelText('语言'), { target: { value: 'en-US' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /显示桌面通知/ }));
    fireEvent.click(screen.getByRole('button', { name: '检查更新' }));
    fireEvent.click(screen.getByRole('button', { name: '下载 Mock 更新' }));

    expect(state.setTheme).toHaveBeenCalledWith('dark');
    expect(state.setLanguage).toHaveBeenCalledWith('en-US');
    expect(state.setGeneralPreference).toHaveBeenCalledWith('desktopNotifications', false);
    expect(state.checkForUpdates).toHaveBeenCalledTimes(1);
    expect(state.downloadUpdate).toHaveBeenCalledTimes(1);
  });

  it('renders retained read errors and safe retry controls', () => {
    const state = createState({
      settingsError: 'settings unavailable',
      showingRetainedSettings: true,
      updateError: 'update unavailable',
      showingRetainedUpdate: true,
      settingsMutationError: 'mutation unavailable',
      settingsMutationRetryAvailable: true,
      updateActionError: 'download unavailable',
      updateRetryAvailable: true,
    });
    render(<AppSettingsView state={state} />);

    expect(screen.getByText(/settings unavailable.*保留上次结果/)).toBeInTheDocument();
    expect(screen.getByText(/update unavailable.*保留上次结果/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '重试变更' }));
    fireEvent.click(screen.getAllByRole('button', { name: '重试' }).at(-1)!);
    expect(state.retrySettingsMutation).toHaveBeenCalledTimes(1);
    expect(state.retryUpdateAction).toHaveBeenCalledTimes(1);
  });

  it('renders loading and ready states without an install action', () => {
    const update = {
      ...createAppUpdateFixture(),
      status: 'ready' as const,
      progress: 100,
      downloadedAt: '2026-07-23T00:00:00.000Z',
    };
    const { rerender } = render(<AppSettingsView state={createState({
      settingsSnapshot: null,
      updateSnapshot: null,
      settingsLoading: true,
      updateLoading: true,
    })} />);
    expect(screen.getByText('正在读取应用设置')).toBeInTheDocument();

    rerender(<AppSettingsView state={createState({ updateSnapshot: update })} />);
    expect(screen.getByText('更新已准备好')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '下载 Mock 更新' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /安装|重启/ })).not.toBeInTheDocument();
  });

  it('switches the language, general, and about copy when the route is persisted', () => {
    const settings = createAppSettingsFixture();
    render(<AppSettingsView state={createState({
      settingsSnapshot: {
        ...settings,
        capabilities: { ...settings.capabilities, adapter: 'tauri', persistence: 'config' },
      },
    })} />);

    expect(screen.getByText('偏好已保存到应用配置；完整产品翻译已启用。')).toBeInTheDocument();
    expect(screen.getByText('该选择已保存到应用配置数据库，不读取或修改系统区域设置。')).toBeInTheDocument();
    expect(screen.getByText('这些开关已保存为应用偏好，不调用宿主平台能力。')).toBeInTheDocument();
    expect(screen.getByText('应用与版本信息')).toBeInTheDocument();
    expect(screen.queryByText('session-only 偏好；完整产品翻译不属于 S01。')).not.toBeInTheDocument();
  });

  it('uses honest update copy when the update route is persisted', () => {
    const update = {
      ...createAppUpdateFixture(),
      capabilities: {
        ...createAppUpdateFixture().capabilities,
        adapter: 'tauri' as const,
        persistence: 'config' as const,
      },
    };
    render(<AppSettingsView state={createState({ updateSnapshot: update })} />);

    expect(screen.getByText('发现新版本')).toBeInTheDocument();
    expect(screen.queryByText('发现 Mock 更新')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '下载更新' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '下载 Mock 更新' })).not.toBeInTheDocument();
    expect(screen.getByText('检查与下载为 config DB 中的确定性流程；不会联网、安装或重启。')).toBeInTheDocument();
    expect(screen.getByText('可下载一个确定性的发布包，不会连接网络。')).toBeInTheDocument();
  });

  it('keeps update status usable when the settings read fails', () => {
    const state = createState({
      settingsSnapshot: null,
      settingsError: 'settings failed',
      updateSnapshot: createAppUpdateFixture(),
    });
    render(<AppSettingsView state={state} />);

    expect(screen.getByRole('alert')).toHaveTextContent('settings failed');
    expect(screen.getByRole('region', { name: '应用更新' })).toHaveTextContent('发现 Mock 更新');
    fireEvent.click(screen.getByRole('button', { name: '检查更新' }));
    expect(state.checkForUpdates).toHaveBeenCalledTimes(1);
  });

  it('locks controls while mutations are pending and exposes dismissible feedback', () => {
    const state = createState({
      settingsMutationPending: true,
      updatePendingAction: 'check',
      feedback: '应用主题已更新',
    });
    render(<AppSettingsView state={state} />);

    expect(screen.getByRole('radio', { name: /^浅色/ })).toBeDisabled();
    expect(screen.getByLabelText('语言')).toBeDisabled();
    expect(screen.getByRole('button', { name: '检查更新' })).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('应用主题已更新');
    fireEvent.click(screen.getByRole('button', { name: '关闭应用设置反馈' }));
    expect(state.clearFeedback).toHaveBeenCalledTimes(1);
  });

  it('locks retained read retries while the same domain is busy', () => {
    const state = createState({
      settingsError: 'settings failed',
      showingRetainedSettings: true,
      settingsMutationPending: true,
      updateError: 'update failed',
      showingRetainedUpdate: true,
      updatePendingAction: 'check',
    });
    render(<AppSettingsView state={state} />);

    const retryButtons = screen.getAllByRole('button', { name: '重试' });
    expect(retryButtons).toHaveLength(2);
    for (const button of retryButtons) expect(button).toBeDisabled();
  });

  it('renders the application settings surface in en-US', () => {
    render(
      <I18nProvider initialLocale="en-US">
        <AppSettingsView state={createState()} />
      </I18nProvider>,
    );

    const view = screen.getByTestId('app-settings-view');
    expect(view).toHaveAccessibleName('Application settings');
    expect(within(view).getByRole('heading', { name: 'Appearance' })).toBeInTheDocument();
    expect(within(view).getByRole('heading', { name: 'Interface language' })).toBeInTheDocument();
    expect(within(view).getByRole('heading', { name: 'General' })).toBeInTheDocument();
    expect(within(view).getByRole('heading', { name: 'Network proxy' })).toBeInTheDocument();
    expect(within(view).getByRole('heading', { name: 'About NonaCode' })).toBeInTheDocument();
    expect(within(view).getByRole('heading', { name: 'Application updates' })).toBeInTheDocument();
    expect(within(view).getByLabelText('Language')).toHaveValue('zh-CN');
    expect(within(view).getByRole('button', { name: 'Check for updates' })).toBeInTheDocument();
  });
});

function createState(overrides: Partial<AppSettingsState> = {}): AppSettingsState {
  return {
    settingsSnapshot: createAppSettingsFixture(),
    updateSnapshot: createAppUpdateFixture(),
    settingsLoading: false,
    settingsError: null,
    showingRetainedSettings: false,
    settingsMutationPending: false,
    settingsMutationError: null,
    settingsMutationRetryAvailable: false,
    updateLoading: false,
    updateError: null,
    showingRetainedUpdate: false,
    updatePendingAction: null,
    updateActionError: null,
    updateRetryAvailable: false,
    feedback: null,
    refreshSettings: vi.fn().mockResolvedValue(true),
    refreshUpdate: vi.fn().mockResolvedValue(true),
    mutateSettings: vi.fn().mockResolvedValue(true),
    setTheme: vi.fn().mockResolvedValue(true),
    setLanguage: vi.fn().mockResolvedValue(true),
    setGeneralPreference: vi.fn().mockResolvedValue(true),
    setNetworkProxy: vi.fn().mockResolvedValue(true),
    retrySettingsMutation: vi.fn(),
    checkForUpdates: vi.fn().mockResolvedValue(true),
    downloadUpdate: vi.fn().mockResolvedValue(true),
    retryUpdateAction: vi.fn(),
    clearFeedback: vi.fn(),
    cancelVisibleWork: vi.fn(),
    ...overrides,
  };
}
