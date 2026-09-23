import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { CRON_TASK_CAPABILITIES, type CronTaskDraft, type CronTaskSnapshot } from '../../domain/cronTask';
import { createCronRunFixture } from '../../mocks/fixtures/cronRunFixtures';
import { createCronTaskFixture } from '../../mocks/fixtures/cronTaskFixtures';
import type { CronRunState } from '../../shared/cronRunState';
import type { CronTaskState } from '../../shared/cronTaskState';
import { CronTaskView } from './CronTaskView';

describe('CronTaskView', () => {
  it('authors Bash, HTTP, and Prompt tasks with finite and unlimited runs', async () => {
    const state = cronState();
    render(<CronTaskView state={state} />);

    expect(screen.getByTestId('cron-task-view')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '新建任务' }));
    fillBaseEditor('Bash authored task');
    fireEvent.change(screen.getByLabelText('Bash 脚本'), { target: { value: 'echo "fixture"\npwd' } });
    fireEvent.change(screen.getByLabelText('工作目录'), { target: { value: '/workspace/bash' } });
    fireEvent.click(screen.getByRole('button', { name: '创建任务' }));
    await waitFor(() => expect(state.createTask).toHaveBeenCalledTimes(1));
    expect(vi.mocked(state.createTask).mock.calls[0]).toEqual([
      expect.objectContaining({
        name: 'Bash authored task',
        remainingRuns: 1,
        action: { kind: 'bash', script: 'echo "fixture"\npwd', workingDirectory: '/workspace/bash' },
      }),
      false,
    ]);

    fireEvent.click(screen.getByRole('button', { name: '新建任务' }));
    fillBaseEditor('HTTP authored task');
    fireEvent.click(screen.getByRole('radio', { name: /HTTP/ }));
    fireEvent.click(screen.getByRole('radio', { name: '无限次' }));
    fireEvent.change(screen.getByLabelText('HTTP Method'), { target: { value: 'PATCH' } });
    fireEvent.change(screen.getByLabelText('URL'), { target: { value: 'https://fixtures.invalid/cron' } });
    fireEvent.click(screen.getByRole('button', { name: '添加 Header' }));
    fireEvent.change(screen.getByLabelText('Header 1 名称'), { target: { value: 'Authorization' } });
    fireEvent.change(screen.getByLabelText('Header 1 值'), { target: { value: 'private-header' } });
    fireEvent.change(screen.getByLabelText('HTTP Body'), { target: { value: '{"fixture":true}' } });
    fireEvent.click(screen.getByRole('button', { name: '创建任务' }));
    await waitFor(() => expect(state.createTask).toHaveBeenCalledTimes(2));
    expect(vi.mocked(state.createTask).mock.calls[1][0]).toMatchObject({
      remainingRuns: null,
      action: {
        kind: 'http',
        method: 'PATCH',
        url: 'https://fixtures.invalid/cron',
        headers: [{ name: 'Authorization', value: 'private-header' }],
        body: '{"fixture":true}',
      },
    });

    fireEvent.click(screen.getByRole('button', { name: '新建任务' }));
    fillBaseEditor('Prompt authored task');
    fireEvent.click(screen.getByRole('radio', { name: /Prompt/ }));
    fireEvent.change(screen.getByLabelText('Prompt'), { target: { value: 'Review the deterministic fixture.' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /创建后启用/ }));
    fireEvent.click(screen.getByRole('button', { name: '创建任务' }));
    await waitFor(() => expect(state.createTask).toHaveBeenCalledTimes(3));
    expect(vi.mocked(state.createTask).mock.calls[2]).toEqual([
      expect.objectContaining({
        action: { kind: 'prompt', prompt: 'Review the deterministic fixture.', workingDirectory: null },
      }),
      true,
    ]);
  });

  it('edits a selected task, retains failed authored drafts, and supports Escape cancellation', async () => {
    const state = cronState({
      updateTask: vi.fn().mockResolvedValue(false),
    });
    render(<CronTaskView state={state} />);
    fireEvent.click(screen.getByRole('button', { name: '编辑 Cron 任务' }));
    expect(screen.getByRole('form', { name: '编辑 Cron 任务' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Fixture summary request/ })).toBeDisabled();
    const name = screen.getByLabelText('任务名称');
    fireEvent.change(name, { target: { value: 'Retained authored edit' } });
    fireEvent.click(screen.getByRole('button', { name: '保存更改' }));
    await waitFor(() => expect(state.updateTask).toHaveBeenCalledTimes(1));
    expect(screen.getByDisplayValue('Retained authored edit')).toBeInTheDocument();

    fireEvent.keyDown(screen.getByRole('button', { name: '保存更改' }).closest('form')!, { key: 'Escape' });
    expect(screen.queryByRole('button', { name: '保存更改' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '编辑 Cron 任务' })).toBeInTheDocument();
  });

  it('routes enablement, retry, dismiss, and confirmed-delete intents through typed callbacks', () => {
    const state = cronState({
      targetOperations: {
        'cron-workspace-check': {
          pendingAction: null,
          failedAction: 'disable',
          error: 'Cron 任务服务暂时不可用，请重试',
          retryAvailable: true,
        },
      },
    });
    render(<CronTaskView state={state} />);
    fireEvent.click(screen.getByRole('button', { name: '停用 Cron 任务' }));
    expect(state.setTaskEnabled).toHaveBeenCalledWith('cron-workspace-check', false);
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(state.retryTaskOperation).toHaveBeenCalledWith('cron-workspace-check');
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    expect(state.clearTaskError).toHaveBeenCalledWith('cron-workspace-check');
    fireEvent.click(screen.getByRole('button', { name: '删除 Cron 任务' }));
    expect(state.deleteTask).toHaveBeenCalledWith('cron-workspace-check');
  });

  it('runs the selected task, filters history, and renders bounded results and logs', () => {
    const state = cronState();
    const runState = cronRunState();
    render(<CronTaskView state={state} runState={runState} />);

    fireEvent.click(screen.getByRole('button', { name: '模拟运行 Cron 任务' }));
    expect(runState.runTask).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'cron-workspace-check' }),
      state.snapshot?.catalogRevision,
    );
    fireEvent.change(screen.getByRole('combobox', { name: '运行状态筛选' }), {
      target: { value: 'failed' },
    });
    expect(runState.setStatusFilter).toHaveBeenCalledWith('failed');
    expect(screen.getByText('Mock Bash action completed in 18 ms.')).toBeInTheDocument();
    expect(screen.getByText(/Mock Bash action completed without host execution/)).toBeInTheDocument();
    expect(screen.getByText(/cron-run-bash-1/)).toHaveClass('break-all');
  });

  it('routes failed retry and successful Prompt handoff through run state', () => {
    const fixture = createCronTaskFixture();
    const http = fixture.tasks.find((task) => task.id === 'cron-http-summary');
    if (!http) throw new Error('Expected HTTP task');
    http.enabled = true;
    http.nextRunAt = '2026-07-18T09:15:00.000Z';
    const httpState = cronState({ snapshot: fixture, selectedTaskId: http.id });
    const httpRuns = cronRunState();
    const { rerender } = render(<CronTaskView state={httpState} runState={httpRuns} />);
    fireEvent.click(screen.getByRole('button', { name: '重试运行' }));
    expect(httpRuns.retryRun).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'cron-run-http-1', status: 'failed' }),
      expect.objectContaining({ id: http.id }),
      fixture.catalogRevision,
    );
    expect(screen.getByText(/without contacting the configured endpoint/)).toBeInTheDocument();

    const promptState = cronState({ selectedTaskId: 'cron-prompt-review' });
    const promptRuns = cronRunState();
    rerender(<CronTaskView state={promptState} runState={promptRuns} />);
    fireEvent.click(screen.getByRole('button', { name: '发送到工作台' }));
    expect(promptRuns.handoffRun).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'cron-run-prompt-1', status: 'succeeded' }),
    );
  });

  it('covers run loading, retained error, empty, pending, and scoped operation errors', () => {
    const state = cronState();
    const loading = cronRunState({ snapshot: null, loading: true });
    const { rerender } = render(<CronTaskView state={state} runState={loading} />);
    expect(screen.getByRole('status', { name: '' })).toHaveTextContent('正在加载运行历史');

    const retained = cronRunState({
      loadError: 'Cron 运行历史暂时无法读取',
      showingRetainedData: true,
      operations: {
        'cron-workspace-check': {
          pendingAction: 'run',
          error: null,
          retryAvailable: false,
        },
      },
    });
    rerender(<CronTaskView state={state} runState={retained} />);
    expect(screen.getByText(/当前显示上次成功的运行历史/)).toBeInTheDocument();
    expect(screen.getByText('正在模拟运行')).toBeInTheDocument();

    const failed = cronRunState({
      operations: {
        'cron-workspace-check': {
          pendingAction: null,
          error: 'Cron 运行服务暂时不可用，请重试',
          retryAvailable: false,
        },
      },
    });
    rerender(<CronTaskView state={state} runState={failed} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Cron 运行服务暂时不可用');
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: '关闭' }));
    expect(failed.clearOperation).toHaveBeenCalledWith('cron-workspace-check');
  });

  it('shows a visible notice when the bounded run history is truncated', () => {
    const state = cronState();
    const { rerender } = render(<CronTaskView state={state} runState={cronRunState()} />);
    expect(screen.queryByTestId('cron-run-history-truncated')).toBeNull();

    rerender(
      <CronTaskView
        state={state}
        runState={cronRunState({
          snapshot: { ...createCronRunFixture(), hasMore: true },
        })}
      />,
    );
    const notice = screen.getByTestId('cron-run-history-truncated');
    expect(notice).toHaveAttribute('role', 'status');
    expect(notice).toHaveTextContent('运行历史已截断');
    expect(notice).toHaveTextContent('仅加载了最新的 50 条记录');
  });

  it('covers loading, no-data error, empty, retained error, exhausted, and long-content states', () => {
    const { rerender } = render(<CronTaskView state={cronState({ snapshot: null, loading: false })} />);
    expect(screen.getByRole('status')).toHaveTextContent('正在加载 Cron 任务');

    rerender(<CronTaskView state={cronState({ snapshot: null, loading: false, loadError: 'Cron 任务目录暂时无法读取' })} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Cron 任务目录不可用');

    rerender(<CronTaskView state={cronState({
      snapshot: { catalogRevision: 1, capabilities: { ...CRON_TASK_CAPABILITIES }, tasks: [] },
      selectedTaskId: null,
    })} />);
    expect(screen.getByText('暂无 Cron 任务')).toBeInTheDocument();

    const fixture = createCronTaskFixture();
    fixture.tasks[0].name = 'Long '.repeat(30);
    if (fixture.tasks[0].action.kind !== 'bash') throw new Error('Expected Bash fixture');
    fixture.tasks[0].action.script = 'very-long-command '.repeat(100);
    rerender(<CronTaskView state={cronState({
      snapshot: fixture,
      loadError: 'Cron 任务目录暂时无法读取',
      showingRetainedData: true,
    })} />);
    expect(screen.getByRole('alert')).toHaveTextContent('当前显示上次成功数据');
    const script = screen.getByText(/very-long-command/);
    expect(script).toHaveClass('overflow-auto', 'whitespace-pre-wrap', 'break-words');

    const exhaustedButton = within(screen.getByRole('button', { name: /Review prompt handoff/ }));
    expect(exhaustedButton.getByText('已耗尽')).toBeInTheDocument();
  });

  it('describes persisted config catalogs instead of session-only Mock copy', () => {
    const fixture = createCronTaskFixture();
    const persisted: CronTaskSnapshot = {
      ...fixture,
      capabilities: { ...fixture.capabilities, adapter: 'tauri', persistence: 'config' },
    };
    const { rerender } = render(<CronTaskView state={cronState({ snapshot: fixture })} />);
    expect(screen.getByText(/Mock · 仅当前会话/)).toBeInTheDocument();

    rerender(<CronTaskView state={cronState({ snapshot: persisted })} />);
    expect(screen.getByText(/配置数据库持久化 · UTC 排期/)).toBeInTheDocument();
    expect(screen.queryByText(/Mock · 仅当前会话/)).not.toBeInTheDocument();
  });
});

function fillBaseEditor(name: string) {
  fireEvent.change(screen.getByLabelText('任务名称'), { target: { value: name } });
  fireEvent.change(screen.getByLabelText('Cron 表达式'), { target: { value: '*/20 * * * *' } });
}

function cronState(overrides: Partial<CronTaskState> = {}): CronTaskState {
  const fixture = createCronTaskFixture();
  return {
    snapshot: fixture,
    selectedTaskId: 'cron-workspace-check',
    loading: false,
    loadError: null,
    showingRetainedData: false,
    createPending: false,
    createError: null,
    targetOperations: {},
    feedback: null,
    draftResetVersion: 0,
    refresh: vi.fn().mockResolvedValue(true),
    selectTask: vi.fn(),
    createTask: vi.fn<(draft: CronTaskDraft, enabled: boolean) => Promise<boolean>>().mockResolvedValue(true),
    updateTask: vi.fn().mockResolvedValue(true),
    deleteTask: vi.fn().mockResolvedValue(true),
    setTaskEnabled: vi.fn().mockResolvedValue(true),
    retryTaskOperation: vi.fn().mockResolvedValue(true),
    clearLoadError: vi.fn(),
    clearCreateError: vi.fn(),
    clearTaskError: vi.fn(),
    clearFeedback: vi.fn(),
    ...overrides,
  };
}

function cronRunState(overrides: Partial<CronRunState> = {}): CronRunState {
  return {
    snapshot: createCronRunFixture(),
    statusFilter: null,
    loading: false,
    loadError: null,
    showingRetainedData: false,
    operations: {},
    feedback: null,
    handoffReceipt: null,
    refresh: vi.fn().mockResolvedValue(true),
    setStatusFilter: vi.fn(),
    runTask: vi.fn().mockResolvedValue(true),
    retryRun: vi.fn().mockResolvedValue(true),
    handoffRun: vi.fn().mockResolvedValue(true),
    clearOperation: vi.fn(),
    clearFeedback: vi.fn(),
    clearHandoffReceipt: vi.fn(),
    ...overrides,
  };
}
