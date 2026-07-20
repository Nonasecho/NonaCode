import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useMemo } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { Workspace } from '../../domain/workspace';
import { MockTerminalJobsStore } from '../../mocks/MockTerminalJobsStore';
import { createTerminalJobsFixture } from '../../mocks/fixtures/terminalJobsFixtures';
import { ScenarioRuntime } from '../../mocks/scenarioRuntime';
import { MockTerminalJobsService } from '../../services/MockTerminalJobsService';
import { TerminalDockSurface } from './TerminalDockSurface';
import { useTerminalJobsState } from './useTerminalJobsState';

const defaultWorkspace: Workspace = {
  id: 'mock-default',
  name: 'Mock Project',
  path: '/mock/workspace',
  kind: 'default',
  status: 'available',
  lastOpenedAt: null,
};

describe('TerminalDockSurface', () => {
  it('renders an explicit loading state until the scoped read completes', async () => {
    const runtime = new ScenarioRuntime();
    let releaseDelay!: () => void;
    const delayed = new Promise<void>((resolve) => {
      releaseDelay = resolve;
    });
    vi.spyOn(runtime, 'delay').mockReturnValue(delayed);

    render(<Harness runtime={runtime} workspace={defaultWorkspace} />);

    expect(await screen.findByRole('status')).toHaveTextContent('正在加载 Terminal 会话');
    expect(screen.getByRole('button', { name: '刷新 Terminal 会话' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '新建 Terminal 会话' })).toBeDisabled();

    releaseDelay();
    expect(await screen.findByRole('option', { name: /Terminal 1/ })).toBeInTheDocument();
  });

  it('creates, submits deterministic output, resizes, stops, and closes with selection fallback', async () => {
    const fixture = renderTerminal();
    expect(await screen.findByRole('option', { name: /Terminal 1/ })).toHaveAttribute('aria-selected', 'true');
    const create = screen.getByRole('button', { name: '新建 Terminal 会话' });
    await waitFor(() => expect(create).toBeEnabled());
    fireEvent.click(create);

    const created = await screen.findByRole('option', { name: /Terminal 3/ });
    await waitFor(() => expect(created).toHaveAttribute('aria-selected', 'true'));
    const input = screen.getByRole('textbox', { name: '输入' });
    fireEvent.change(input, { target: { value: 'unknown command' } });
    fireEvent.click(screen.getByRole('button', { name: '提交 Terminal 输入' }));
    expect(await screen.findByText(/No deterministic Mock recipe matched/)).toBeInTheDocument();
    expect(input).toHaveValue('');

    fireEvent.change(screen.getByRole('spinbutton', { name: 'Terminal 列数' }), { target: { value: '140' } });
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Terminal 行数' }), { target: { value: '40' } });
    fireEvent.click(screen.getByRole('button', { name: '调整尺寸' }));
    expect(await screen.findByText(/运行中 · 140×40/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '停止 Terminal 会话' }));
    expect(await screen.findByText(/已退出 · 140×40/)).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '输入' })).toBeDisabled();
    expect(screen.getByLabelText('Terminal 输出')).toHaveTextContent('130');

    fireEvent.click(screen.getByRole('button', { name: '关闭Terminal 3' }));
    await waitFor(() => expect(screen.queryByRole('option', { name: /Terminal 3/ })).not.toBeInTheDocument());
    expect(screen.getByRole('option', { name: /Terminal 1/ })).toHaveAttribute('aria-selected', 'true');
    expect(fixture.runtime.getEvents()).not.toContain('unknown command');
  });

  it('keeps authored input after a failure and resubmits explicitly', async () => {
    const fixture = renderTerminal();
    await screen.findByRole('option', { name: /Terminal 1/ });
    fixture.runtime.injectError('terminal.submit-input', new Error('terminal submit failed'));
    const input = screen.getByRole('textbox', { name: '输入' });
    fireEvent.change(input, { target: { value: 'help' } });
    fireEvent.click(screen.getByRole('button', { name: '提交 Terminal 输入' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('terminal submit failed');
    expect(input).toHaveValue('help');

    fixture.runtime.clearError('terminal.submit-input');
    fireEvent.click(screen.getByRole('button', { name: '重试输入' }));
    expect(await screen.findByText(/Available Mock recipes/)).toBeInTheDocument();
    expect(input).toHaveValue('');
  });

  it('shows focused load recovery and a valid empty state', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    runtime.injectError('terminal.load', new Error('terminal load failed'));
    const failed = render(<Harness runtime={runtime} workspace={defaultWorkspace} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('terminal load failed');
    runtime.clearError('terminal.load');
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(await screen.findByRole('option', { name: /Terminal 1/ })).toBeInTheDocument();
    failed.unmount();

    const emptyWorkspace = { ...defaultWorkspace, id: 'empty', name: 'Empty', path: '/workspace/empty' };
    renderTerminal(emptyWorkspace);
    expect(await screen.findByText('还没有会话')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: '新建会话' }).at(-1)!);
    expect(await screen.findByRole('option', { name: /Terminal 1/ })).toBeInTheDocument();
  });

  it('renders an unavailable workspace without starting host-facing work', () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    render(<Harness runtime={runtime} workspace={{ ...defaultWorkspace, status: 'missing' }} />);
    expect(screen.getByText(/当前工作空间不可用/)).toBeInTheDocument();
    expect(runtime.getEvents()).toEqual([]);
  });

  it('keeps long output inside the locally scrollable transcript', async () => {
    const longOutput = `long-output-${'x'.repeat(512)}`;
    const store = new MockTerminalJobsStore((workspacePath) => {
      const fixture = createTerminalJobsFixture(workspacePath);
      fixture.terminal.sessions[0]?.lines.push({
        sequence: 3,
        kind: 'stdout',
        text: longOutput,
        timestamp: '2026-07-17T23:58:00.000Z',
      });
      return fixture;
    });

    renderTerminal(defaultWorkspace, store);

    await screen.findByRole('option', { name: /Terminal 1/ });
    expect(screen.getByLabelText('Terminal 输出')).toHaveClass('overflow-auto');
    expect(screen.getByText(longOutput)).toHaveClass('break-words', 'whitespace-pre-wrap');
  });

  it('clears authored input when the workspace scope changes', async () => {
    const store = new MockTerminalJobsStore(() => createTerminalJobsFixture('/mock/workspace'));
    const fixture = renderTerminal(defaultWorkspace, store);
    await screen.findByRole('option', { name: /Terminal 1/ });
    fireEvent.change(screen.getByRole('textbox', { name: '输入' }), {
      target: { value: 'workspace-one draft' },
    });

    fixture.rerender(
      <Harness
        runtime={fixture.runtime}
        workspace={{ ...defaultWorkspace, id: 'other', name: 'Other', path: '/workspace/other' }}
        store={store}
      />,
    );

    await screen.findByRole('option', { name: /Terminal 1/ });
    expect(screen.getByRole('textbox', { name: '输入' })).toHaveValue('');
  });
});

function renderTerminal(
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
  const service = useMemoService(runtime, store);
  const state = useTerminalJobsState(
    service,
    service,
    workspace.status === 'available' ? workspace.path : null,
  );
  return <TerminalDockSurface workspace={workspace} state={state} />;
}

function useMemoService(runtime: ScenarioRuntime, store?: MockTerminalJobsStore) {
  return useMemo(
    () => new MockTerminalJobsService(runtime, store ?? new MockTerminalJobsStore()),
    [runtime, store],
  );
}
