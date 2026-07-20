import { useMemo } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Workspace } from '../../domain/workspace';
import { MockTerminalJobsStore } from '../../mocks/MockTerminalJobsStore';
import { createTerminalJobsFixture } from '../../mocks/fixtures/terminalJobsFixtures';
import { ScenarioRuntime } from '../../mocks/scenarioRuntime';
import { MockTerminalJobsService } from '../../services/MockTerminalJobsService';
import { BackgroundJobsDockSurface } from './BackgroundJobsDockSurface';
import { useTerminalJobsState } from './useTerminalJobsState';

const defaultWorkspace: Workspace = {
  id: 'mock-default',
  name: 'Mock Project',
  path: '/mock/workspace',
  kind: 'default',
  status: 'available',
  lastOpenedAt: null,
};

describe('BackgroundJobsDockSurface', () => {
  it('renders an explicit loading state until the scoped read completes', async () => {
    const runtime = new ScenarioRuntime();
    let releaseDelay!: () => void;
    const delayed = new Promise<void>((resolve) => {
      releaseDelay = resolve;
    });
    vi.spyOn(runtime, 'delay').mockReturnValue(delayed);

    render(<Harness runtime={runtime} workspace={defaultWorkspace} />);

    expect(await screen.findByRole('status')).toHaveTextContent('正在加载 Background Jobs');
    expect(screen.getByRole('button', { name: '刷新 Background Jobs' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '启动 Background Job' })).toBeDisabled();

    releaseDelay();
    expect(await screen.findByRole('option', { name: /pnpm test --run/ })).toBeInTheDocument();
  });

  it('renders every fixture status, starts a simulated job, selects it, and stops with code 130', async () => {
    const fixture = renderJobs();
    expect(await screen.findByRole('option', { name: /pnpm test --run/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('运行中 1')).toBeInTheDocument();
    expect(screen.getAllByText('成功').length).toBeGreaterThan(0);
    expect(screen.getAllByText('失败').length).toBeGreaterThan(0);

    const command = screen.getByRole('textbox', { name: '模拟命令' });
    fireEvent.change(command, { target: { value: 'pnpm build --mock' } });
    fireEvent.click(screen.getByRole('button', { name: '启动 Background Job' }));
    const started = await screen.findByRole('option', { name: /pnpm build --mock/ });
    await waitFor(() => expect(started).toHaveAttribute('aria-selected', 'true'));
    expect(command).toHaveValue('');
    expect(screen.getByText('运行中 2')).toBeInTheDocument();
    expect(screen.getByLabelText('Background Job 日志')).toHaveTextContent('no host process');

    fireEvent.click(screen.getByRole('button', { name: '停止 Background Job' }));
    await waitFor(() => expect(screen.getByText('运行中 1')).toBeInTheDocument());
    expect(screen.getByText('退出码').nextElementSibling).toHaveTextContent('130');
    expect(screen.queryByRole('button', { name: '停止 Background Job' })).not.toBeInTheDocument();
    expect(fixture.runtime.getEvents()).not.toContain('pnpm build --mock');
  });

  it('keeps an authored command after failure and resubmits explicitly', async () => {
    const fixture = renderJobs();
    await screen.findByRole('option', { name: /pnpm test --run/ });
    fixture.runtime.injectError('background-jobs.start-job', new Error('background start failed'));
    const command = screen.getByRole('textbox', { name: '模拟命令' });
    fireEvent.change(command, { target: { value: 'private authored command' } });
    fireEvent.click(screen.getByRole('button', { name: '启动 Background Job' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('background start failed');
    expect(command).toHaveValue('private authored command');

    fixture.runtime.clearError('background-jobs.start-job');
    fireEvent.click(screen.getByRole('button', { name: '重新提交' }));
    expect(await screen.findByRole('option', { name: /private authored command/ })).toBeInTheDocument();
    expect(command).toHaveValue('');
  });

  it('shows focused load recovery and valid empty-state start behavior', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    runtime.injectError('background-jobs.load', new Error('jobs load failed'));
    const failed = render(<Harness runtime={runtime} workspace={defaultWorkspace} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('jobs load failed');
    runtime.clearError('background-jobs.load');
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(await screen.findByRole('option', { name: /pnpm test --run/ })).toBeInTheDocument();
    failed.unmount();

    const emptyWorkspace = { ...defaultWorkspace, id: 'empty', name: 'Empty', path: '/workspace/empty' };
    renderJobs(emptyWorkspace);
    expect(await screen.findByText('还没有模拟任务')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: '模拟命令' }), { target: { value: 'status' } });
    fireEvent.click(screen.getByRole('button', { name: '启动 Background Job' }));
    expect(await screen.findByRole('option', { name: /status/ })).toBeInTheDocument();
  });

  it('renders an unavailable workspace without scheduling host-facing work', () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    render(<Harness runtime={runtime} workspace={{ ...defaultWorkspace, status: 'missing' }} />);
    expect(screen.getByText(/当前工作空间不可用/)).toBeInTheDocument();
    expect(runtime.getEvents()).toEqual([]);
  });

  it('keeps long command and log content within bounded local overflow', async () => {
    const longCommand = `pnpm mock:${'long-command-'.repeat(20)}`;
    const longLog = `long-log-${'x'.repeat(512)}`;
    const store = new MockTerminalJobsStore((workspacePath) => {
      const fixture = createTerminalJobsFixture(workspacePath);
      const runningJob = fixture.jobs.jobs[0];
      if (runningJob) {
        runningJob.command = longCommand;
        runningJob.logs.push({
          sequence: 3,
          kind: 'stdout',
          text: longLog,
          timestamp: '2026-07-17T23:50:00.000Z',
        });
      }
      return fixture;
    });

    renderJobs(defaultWorkspace, store);

    await screen.findByRole('option', { name: new RegExp(longCommand.slice(0, 20)) });
    const detail = screen.getByRole('region', { name: 'Background Job 详情' });
    expect(within(detail).getByText(longCommand)).toHaveClass('break-all');
    expect(screen.getByLabelText('Background Job 日志')).toHaveClass('overflow-auto');
    expect(screen.getByText(longLog)).toHaveClass('break-words', 'whitespace-pre-wrap');
  });

  it('clears an authored command when the workspace scope changes', async () => {
    const store = new MockTerminalJobsStore(() => createTerminalJobsFixture('/mock/workspace'));
    const fixture = renderJobs(defaultWorkspace, store);
    await screen.findByRole('option', { name: /pnpm test --run/ });
    fireEvent.change(screen.getByRole('textbox', { name: '模拟命令' }), {
      target: { value: 'workspace-one command' },
    });

    fixture.rerender(
      <Harness
        runtime={fixture.runtime}
        workspace={{ ...defaultWorkspace, id: 'other', name: 'Other', path: '/workspace/other' }}
        store={store}
      />,
    );

    await screen.findByRole('option', { name: /pnpm test --run/ });
    expect(screen.getByRole('textbox', { name: '模拟命令' })).toHaveValue('');
  });
});

function renderJobs(
  workspace = defaultWorkspace,
  store = new MockTerminalJobsStore(),
) {
  const runtime = new ScenarioRuntime();
  vi.spyOn(runtime, 'delay').mockResolvedValue();
  const rendered = render(<Harness runtime={runtime} workspace={workspace} store={store} />);
  return { ...rendered, runtime };
}

function Harness({
  runtime,
  workspace,
  store,
}: {
  runtime: ScenarioRuntime;
  workspace: Workspace;
  store?: MockTerminalJobsStore;
}) {
  const service = useMemo(
    () => new MockTerminalJobsService(runtime, store ?? new MockTerminalJobsStore()),
    [runtime, store],
  );
  const state = useTerminalJobsState(
    service,
    service,
    workspace.status === 'available' ? workspace.path : null,
  );
  return <BackgroundJobsDockSurface workspace={workspace} state={state} />;
}
