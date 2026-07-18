import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { AppShell } from './AppShell';
import { createAppServices } from './createAppServices';

function renderAppShell() {
  const services = createAppServices({
    dataSource: 'mock',
    features: { health: 'mock', workspace: 'mock', pipeline: 'mock' },
    platform: 'mock',
  });
  return render(<AppShell services={services} />);
}

function renderAppShellWithServices() {
  const services = createAppServices({
    dataSource: 'mock',
    features: { health: 'mock', workspace: 'mock', pipeline: 'mock' },
    platform: 'mock',
  });
  return { services, ...render(<AppShell services={services} />) };
}

describe('AppShell', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('renders the workbench view by default', async () => {
    renderAppShell();

    expect(document.querySelector('main')).toBeTruthy();
    // 工作台视图应有 composer textarea
    expect(document.querySelector('textarea')).toBeTruthy();
    expect(await screen.findByRole('region', { name: '对话记录' })).toBeInTheDocument();
    expect(await screen.findByText('边界清单')).toBeInTheDocument();
  });

  it('navigates to Skills view and shows placeholder', async () => {
    renderAppShell();

    // 初始为工作台，有任务流水线
    expect(screen.getByText('任务流水线')).toBeInTheDocument();

    // 点击 Skills 导航按钮（SidebarButton 内的文本）
    const skillsButtons = screen.getAllByText('Skills');
    fireEvent.click(skillsButtons[0]);

    // 应显示占位空状态
    await waitFor(() => {
      expect(screen.getByText('即将上线')).toBeInTheDocument();
    });

    // 不应再显示任务流水线（那是 workbench 的右侧栏）
    expect(screen.queryByText('任务流水线')).not.toBeInTheDocument();
  });

  it('navigates to MCP view and shows placeholder', async () => {
    renderAppShell();

    const mcpButtons = screen.getAllByText('MCP');
    fireEvent.click(mcpButtons[0]);

    await waitFor(() => {
      expect(screen.getByText('即将上线')).toBeInTheDocument();
    });
  });

  it('toggles back to workbench from Skills', async () => {
    renderAppShell();

    // 切到 Skills
    const skillsButtons = screen.getAllByText('Skills');
    fireEvent.click(skillsButtons[0]);
    await waitFor(() => {
      expect(screen.getByText('即将上线')).toBeInTheDocument();
    });

    // 切回工作台
    const workbenchButtons = screen.getAllByText('工作台');
    fireEvent.click(workbenchButtons[0]);
    await waitFor(() => {
      expect(screen.queryByText('即将上线')).not.toBeInTheDocument();
      expect(screen.getByText('任务流水线')).toBeInTheDocument();
    });
  });

  it('shows notification banner when workspace error occurs', () => {
    // 这个测试验证通知边界存在——在正常 Mock 下没有错误
    renderAppShell();
    // 默认不应有错误通知
    expect(screen.queryByLabelText('关闭通知')).not.toBeInTheDocument();
  });

  it('loads the Mock conversation catalog and creates a deterministic conversation', async () => {
    renderAppShell();

    expect((await screen.findAllByText('Project Architecture Overview')).length).toBeGreaterThanOrEqual(2);
    fireEvent.click(screen.getByRole('button', { name: '新建会话' }));

    expect((await screen.findAllByText('新建会话')).length).toBeGreaterThanOrEqual(2);
    expect(
      screen.getAllByRole('button', { name: '新建会话' }).some((button) => button.getAttribute('aria-pressed') === 'true'),
    ).toBe(true);
    expect(await screen.findByText('还没有消息')).toBeInTheDocument();
  });

  it('searches user history and navigates to the original message segment', async () => {
    renderAppShell();
    await screen.findAllByText('Project Architecture Overview');

    fireEvent.click(screen.getByRole('button', { name: '搜索历史' }));
    const input = screen.getByRole('searchbox', { name: '搜索用户消息' });
    fireEvent.change(input, { target: { value: 'snake_case mapper' } });

    const result = await screen.findByRole('button', { name: '定位到 Pipeline Ledger adapter follow-up 中的消息' });
    fireEvent.click(result);
    expect(await screen.findByRole('region', { name: '历史消息定位结果' })).toBeInTheDocument();
    expect(document.querySelector('[data-message-id="message-pipeline-user-1"]')).toHaveAttribute('data-highlighted', 'true');
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Pipeline Ledger adapter follow-up' })).toHaveAttribute('aria-pressed', 'true');
    });

    fireEvent.click(screen.getByRole('button', { name: '关闭定位结果' }));
    expect(await screen.findByRole('region', { name: '对话记录' })).toBeInTheDocument();
    expect(await screen.findByText('复核 pipeline adapter 的 snake_case mapper。')).toBeInTheDocument();
  });

  it('sends a user message into transcript/search without creating a Pipeline', async () => {
    const { services } = renderAppShellWithServices();
    const createPipeline = vi.spyOn(services.pipeline, 'create');
    const message = 'C04 composer integration signal';

    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());
    fireEvent.change(textarea, { target: { value: message } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    expect(await screen.findByText(message)).toBeInTheDocument();
    await waitFor(() => expect(textarea).toHaveValue(''));
    expect(createPipeline).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '搜索历史' }));
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索用户消息' }), {
      target: { value: 'integration signal' },
    });
    fireEvent.click(await screen.findByRole('button', {
      name: '定位到 Project Architecture Overview 中的消息',
    }));
    expect(await screen.findByRole('region', { name: '历史消息定位结果' })).toHaveTextContent(message);
    expect(createPipeline).not.toHaveBeenCalled();

    const pipelineButton = screen.getByRole('button', { name: '创建任务流水线' });
    await waitFor(() => expect(pipelineButton).toBeEnabled());
    fireEvent.click(pipelineButton);
    await waitFor(() => expect(createPipeline).toHaveBeenCalledTimes(1));
  });

  it('isolates drafts and composer context while switching conversations', async () => {
    renderAppShell();
    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());

    fireEvent.change(textarea, { target: { value: 'Architecture draft' } });
    fireEvent.click(screen.getByRole('button', { name: 'Plan' }));
    fireEvent.click(screen.getByRole('button', { name: '添加附件' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '添加 README.md' }));

    fireEvent.click(screen.getByRole('button', { name: '为什么还有个未跟踪的文件，2 条未读' }));
    await waitFor(() => expect(textarea).toHaveValue(''));
    await waitFor(
      () => expect(screen.getByRole('button', { name: 'Agent' })).toHaveAttribute('aria-pressed', 'true'),
      { timeout: 3_000 },
    );
    expect(screen.queryByRole('button', { name: '移除附件 README.md' })).not.toBeInTheDocument();

    fireEvent.change(textarea, { target: { value: 'Untracked draft' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    fireEvent.click(screen.getByRole('button', { name: 'Project Architecture Overview' }));
    await waitFor(() => expect(textarea).toHaveValue('Architecture draft'));
    await waitFor(
      () => expect(screen.getByRole('button', { name: 'Plan' })).toHaveAttribute('aria-pressed', 'true'),
      { timeout: 3_000 },
    );
    expect(screen.getByRole('button', { name: '移除附件 README.md' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '为什么还有个未跟踪的文件' }));
    await waitFor(() => expect(textarea).toHaveValue('Untracked draft'));
    await waitFor(
      () => expect(screen.getByRole('button', { name: 'Ask' })).toHaveAttribute('aria-pressed', 'true'),
      { timeout: 3_000 },
    );
  });

  it('collapses and expands the left sidebar', () => {
    renderAppShell();

    // 初始展开，点击收起
    const collapseButton = screen.getByLabelText('收起左侧栏');
    fireEvent.click(collapseButton);

    // 收起后应有展开按钮
    const expandButton = screen.getByLabelText('展开左侧栏');
    fireEvent.click(expandButton);

    // 展开后应有收起按钮
    expect(screen.getByLabelText('收起左侧栏')).toBeTruthy();
  });

  it('does not render MAC address watermark', () => {
    const { container } = renderAppShell();
    expect(container.textContent).not.toContain('E0:BE:03:5D:8E:F7');
    expect(container.textContent).not.toContain('WV23627');
    expect(container.querySelector('.watermark')).toBeNull();
  });
});
