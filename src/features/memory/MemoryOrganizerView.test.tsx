import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { ConfirmPort } from '../../contracts/PlatformPort';
import { MockMemoryStore } from '../../mocks/MockMemoryStore';
import { MockProviderModelStore } from '../../mocks/MockProviderModelStore';
import { ScenarioRuntime } from '../../mocks/scenarioRuntime';
import { MockMemoryBrowserService } from '../../services/MockMemoryBrowserService';
import { MockMemoryMutationService } from '../../services/MockMemoryMutationService';
import { MockMemoryOrganizerService } from '../../services/MockMemoryOrganizerService';
import { I18nProvider } from '../../i18n';
import { MemoryOrganizerView } from './MemoryOrganizerView';
import { MemoryWorkspaceView, type MemoryWorkspaceSection } from './MemoryWorkspaceView';
import { useMemoryBrowserState } from './useMemoryBrowserState';
import { useMemoryOrganizerState } from './useMemoryOrganizerState';

const WORKSPACE = '/mock/workspace';

describe('MemoryOrganizerView', () => {
  it('renders labelled settings, dynamic quota, history, report, and decision states', async () => {
    const services = createServices();
    render(<OrganizerHarness services={services} />);
    expect(await screen.findByRole('heading', { name: 'Memory Organizer' })).toBeVisible();
    expect(screen.getByLabelText('Model')).toHaveValue('claude-sonnet');
    expect(screen.getByLabelText('频率')).toHaveValue('weekly');
    expect(screen.getByLabelText('时间')).toHaveValue('09:30');
    expect(screen.getByLabelText('目标范围')).toHaveValue('all');
    expect(screen.getByText('/mock/workspace')).toBeVisible();
    expect(screen.getByText('6 / 500')).toBeVisible();
    expect(screen.getByLabelText('Organizer 历史状态')).toHaveValue('all');
    fireEvent.click(screen.getByRole('option', { name: /organizer-run:scheduled:001/ }));
    await waitFor(() => expect(screen.getByRole('heading', { name: '决策' })).toBeVisible());
    expect(screen.getAllByText('合并').length).toBeGreaterThan(0);
    expect(screen.getAllByText('删除').length).toBeGreaterThan(0);
    expect(screen.getAllByText('需确认').length).toBeGreaterThan(0);
  });

  it('edits and saves every schedule control through typed draft state', async () => {
    const services = createServices();
    render(<OrganizerHarness services={services} />);
    await screen.findByLabelText('Model');
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'gpt-5-codex' } });
    fireEvent.change(screen.getByLabelText('频率'), { target: { value: 'daily' } });
    fireEvent.change(screen.getByLabelText('时间'), { target: { value: '08:20' } });
    fireEvent.change(screen.getByLabelText('目标范围'), { target: { value: 'current-project' } });
    fireEvent.click(screen.getByLabelText('积极'));
    fireEvent.click(screen.getByRole('button', { name: '保存设置' }));
    expect(await screen.findByText('Organizer 设置已保存。')).toBeVisible();
    expect(screen.getByLabelText('Model')).toHaveValue('gpt-5-codex');
    expect(screen.getByLabelText('频率')).toHaveValue('daily');
    expect(screen.queryByLabelText('每周日期')).not.toBeInTheDocument();
    expect(screen.getByLabelText('时间')).toHaveValue('08:20');
    expect(screen.getByLabelText('目标范围')).toHaveValue('current-project');
    expect(screen.getByLabelText('积极')).toBeChecked();
  });

  it('runs, reviews, and explicitly applies selected decisions', async () => {
    const services = createServices();
    const confirm: ConfirmPort = { confirm: vi.fn().mockResolvedValue(true) };
    const onCanonicalMutation = vi.fn();
    render(
      <OrganizerHarness
        services={services}
        confirmPort={confirm}
        onCanonicalMutation={onCanonicalMutation}
      />,
    );
    await screen.findByRole('button', { name: '立即运行' });
    fireEvent.click(screen.getByRole('button', { name: '立即运行' }));
    await waitFor(() => expect(screen.getByText(/Organizer 运行已完成/)).toBeVisible());
    const apply = screen.getByRole('button', { name: /应用已选 \(2\)/ });
    expect(apply).toBeEnabled();
    fireEvent.click(apply);
    await waitFor(() => expect(screen.getByText(/已应用 2 条 Organizer 决策/)).toBeVisible());
    expect(confirm.confirm).toHaveBeenCalledTimes(1);
    expect(onCanonicalMutation).toHaveBeenCalledTimes(1);
    expect(screen.getAllByText('已应用').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('5 / 500')).toBeVisible();
  });

  it('filters and clears history and Memory with confirmed destructive controls', async () => {
    const services = createServices();
    const confirm: ConfirmPort = { confirm: vi.fn().mockResolvedValue(true) };
    render(<OrganizerHarness services={services} confirmPort={confirm} />);
    await screen.findByLabelText('Organizer 历史状态');
    fireEvent.change(screen.getByLabelText('Organizer 历史状态'), { target: { value: 'failed' } });
    const runList = screen.getByRole('listbox', { name: 'Organizer 运行记录' });
    await waitFor(() => expect(within(runList).getAllByRole('option')).toHaveLength(1));
    expect(within(runList).getByRole('option', { name: /organizer-run:manual:failed-001/ })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '清空 Organizer 历史' }));
    await waitFor(() => expect(screen.getByText('没有匹配的运行记录')).toBeVisible());
    fireEvent.click(screen.getByRole('button', { name: '清空全部 Memory' }));
    await waitFor(() => expect(screen.getAllByText('0 / 500').length).toBeGreaterThanOrEqual(2));
    expect(confirm.confirm).toHaveBeenCalledTimes(2);
  });

  it('keeps Browse and Organizer state trees mounted across mode switches', async () => {
    const services = createServices();
    render(<WorkspaceHarness services={services} />);
    const search = await screen.findByPlaceholderText('标识、摘要、正文、别名或来源');
    fireEvent.change(search, { target: { value: 'retained query' } });
    fireEvent.click(screen.getByRole('tab', { name: 'Organizer' }));
    await screen.findByRole('heading', { name: 'Memory Organizer' });
    fireEvent.click(screen.getByLabelText('积极'));
    fireEvent.click(screen.getByRole('tab', { name: '浏览' }));
    expect(screen.getByPlaceholderText('标识、摘要、正文、别名或来源')).toHaveValue('retained query');
    fireEvent.click(screen.getByRole('tab', { name: 'Organizer' }));
    expect(screen.getByLabelText('积极')).toBeChecked();
  });

  it('renders the organizer surface in en-US while preserving schedule data', async () => {
    const services = createServices();
    render(
      <I18nProvider initialLocale="en-US">
        <OrganizerHarness services={services} />
      </I18nProvider>,
    );

    expect(await screen.findByRole('heading', { name: 'Memory Organizer' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Refresh Organizer' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Run now' })).toBeEnabled();
    expect(screen.getByRole('complementary', { name: 'Organizer settings and quota' })).toBeInTheDocument();
    expect(screen.getByLabelText('Model')).toHaveValue('claude-sonnet');
    expect(screen.getByLabelText('Frequency')).toHaveValue('weekly');
    expect(screen.getByLabelText('Time')).toHaveValue('09:30');
    expect(screen.getByLabelText('Target scope')).toHaveValue('all');
    expect(screen.getByRole('main', { name: 'Organizer runs' })).toBeInTheDocument();
  });
});

interface Services {
  browser: MockMemoryBrowserService;
  mutation: MockMemoryMutationService;
  organizer: MockMemoryOrganizerService;
}

function OrganizerHarness({
  services,
  confirmPort = { confirm: vi.fn().mockResolvedValue(true) },
  onCanonicalMutation = () => {},
}: {
  services: Services;
  confirmPort?: ConfirmPort;
  onCanonicalMutation?: () => void;
}) {
  const state = useMemoryOrganizerState(
    services.organizer,
    WORKSPACE,
    true,
    confirmPort,
    onCanonicalMutation,
  );
  return <MemoryOrganizerView state={state} />;
}

function WorkspaceHarness({ services }: { services: Services }) {
  const [section, setSection] = useState<MemoryWorkspaceSection>('browse');
  const confirmPort: ConfirmPort = { confirm: vi.fn().mockResolvedValue(true) };
  const browserState = useMemoryBrowserState(
    services.browser,
    services.mutation,
    WORKSPACE,
    section === 'browse',
    confirmPort,
  );
  const organizerState = useMemoryOrganizerState(
    services.organizer,
    WORKSPACE,
    section === 'organizer',
    confirmPort,
    () => {},
  );
  return (
    <MemoryWorkspaceView
      activeSection={section}
      onSectionChange={setSection}
      browserState={browserState}
      organizerState={organizerState}
    />
  );
}

function createServices(): Services {
  const runtime = new ScenarioRuntime({ epoch: new Date('2026-07-23T00:00:00.000Z').getTime() });
  vi.spyOn(runtime, 'delay').mockResolvedValue();
  const store = new MockMemoryStore();
  const providers = new MockProviderModelStore(runtime);
  return {
    browser: new MockMemoryBrowserService(runtime, store),
    mutation: new MockMemoryMutationService(runtime, store),
    organizer: new MockMemoryOrganizerService(runtime, store, providers),
  };
}
