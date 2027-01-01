import { describe, it, expect, vi } from 'vitest';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { AppShell } from './AppShell';
import { createAppServices } from './createAppServices';
import { MockWorkspaceFileStore } from '../mocks/MockWorkspaceFileStore';
import { MockGitRepositoryStore } from '../mocks/MockGitRepositoryStore';
import { gitDiffInput, scmScopeInput, type GitFileDiff, type ScmWorkspaceSnapshot } from '../domain/workspaceGit';
import { installAppShellTestEnvironment, renderAppShell, renderAppShellWithServices } from '../test/appShellTestHarness';

const appShellMermaidMocks = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn(),
}));

vi.mock('mermaid', () => ({
  default: appShellMermaidMocks,
}));

describe('AppShell · Simplified Git Diff Inspector', () => {
  installAppShellTestEnvironment(appShellMermaidMocks);

  it('opens Diff in the Right Inspector, switches Unified/Split, opens file in Files tab, and quotes to chat', async () => {
    renderAppShell();

    fireEvent.click(screen.getByRole('button', { name: '展开右侧栏' }));
    const inspector = await screen.findByRole('complementary', { name: '代码检视与终端面板' });
    expect(within(inspector).getByRole('tab', { name: /Diff/ })).toHaveAttribute('aria-selected', 'true');

    expect(await within(inspector).findByRole('table', { name: /统一差异 .*README\.md/ })).toBeInTheDocument();
    fireEvent.click(within(inspector).getByRole('button', { name: 'Split' }));
    expect(await within(inspector).findByRole('table', { name: /双栏差异 .*README\.md/ })).toBeInTheDocument();
    fireEvent.click(within(inspector).getByRole('button', { name: 'Unified' }));
    expect(await within(inspector).findByRole('table', { name: /统一差异 .*README\.md/ })).toBeInTheDocument();

    fireEvent.click(within(inspector).getByRole('button', { name: /将 .*README\.md 发送到对话修改/ }));
    expect(await screen.findByRole('textbox', { name: '消息内容' })).toHaveValue('@README.md ');

    fireEvent.click(within(inspector).getByRole('button', { name: /在文件树中展示 .*README\.md/ }));
    expect(await within(inspector).findByRole('tab', { name: '文件' })).toHaveAttribute('aria-selected', 'true');
    expect(await within(inspector).findByRole('heading', { name: 'NonaCode Mock Workspace' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '隐藏右侧栏' }));
    expect(screen.queryByRole('complementary', { name: '代码检视与终端面板' })).not.toBeInTheDocument();
  });

  it('keeps the newest selected Git change when an older diff resolves late', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const fixtureStore = new MockGitRepositoryStore(new MockWorkspaceFileStore());
    const repository = fixtureStore.load(scmScopeInput('/mock/workspace'));
    const firstChange = repository.changes[0];
    const originalDiff = services.gitReview.diff.bind(services.gitReview);
    let resolveFirst!: (diff: GitFileDiff) => void;
    let holdFirst = true;
    services.gitReview.diff = vi.fn((input) => {
      if (holdFirst && input.changeId === firstChange.id) {
        holdFirst = false;
        return new Promise<GitFileDiff>((resolve) => { resolveFirst = resolve; });
      }
      return originalDiff(input);
    });
    render(<AppShell services={services} />);

    fireEvent.click(screen.getByRole('button', { name: '展开右侧栏' }));
    const inspector = await screen.findByRole('complementary', { name: '代码检视与终端面板' });
    const binaryButton = await within(inspector).findByRole('button', { name: /snapshot\.bin/ });
    fireEvent.click(binaryButton);
    expect(await within(inspector).findByText('二进制差异不可按文本渲染')).toBeInTheDocument();

    await act(async () => {
      resolveFirst(fixtureStore.diff(gitDiffInput(
        '/mock/workspace',
        repository.inspectedBranch!,
        'working-tree',
        String(repository.generation),
        firstChange.id,
      )));
      await Promise.resolve();
    });
    expect(within(inspector).getByText('二进制差异不可按文本渲染')).toBeInTheDocument();
    expect(within(inspector).queryByRole('table', { name: /统一差异 .*README\.md/ })).not.toBeInTheDocument();
  });

  it('reloads Git per workspace and ignores a late repository from the previous workspace', async () => {
    const { services } = renderAppShellWithServices();
    const fixtureStore = new MockGitRepositoryStore(new MockWorkspaceFileStore());
    const defaultRepository = fixtureStore.load(scmScopeInput('/mock/workspace'));
    const posixRepository = fixtureStore.load(scmScopeInput('/home/user/projects/posix-project'));
    let resolveDefault!: (snapshot: ScmWorkspaceSnapshot) => void;
    services.scm.load = vi.fn(({ workspacePath }) => {
      if (workspacePath === '/mock/workspace') {
        return new Promise<ScmWorkspaceSnapshot>((resolve) => { resolveDefault = resolve; });
      }
      return Promise.resolve(posixRepository);
    });

    fireEvent.click(screen.getByRole('button', { name: '展开右侧栏' }));
    await waitFor(() => expect(services.scm.load).toHaveBeenCalledWith({
      workspacePath: '/mock/workspace',
      branchName: null,
    }));
    fireEvent.click(screen.getByRole('button', {
      name: /posix-project.*\/home\/user\/projects\/posix-project/,
    }));

    expect(await screen.findByText('当前工作区暂无未提交变更')).toBeInTheDocument();
    await act(async () => {
      resolveDefault(defaultRepository);
      await Promise.resolve();
    });
    expect(screen.getByText('当前工作区暂无未提交变更')).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: /统一差异 .*README\.md/ })).not.toBeInTheDocument();
  });
});
