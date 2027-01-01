import { describe, it, expect, vi } from 'vitest';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { AppShell } from './AppShell';
import { createAppServices } from './createAppServices';
import { cloneFileTreeSnapshot, type FileTreeSnapshot } from '../domain/fileTree';
import { initialFileTreeFixtures } from '../mocks/fixtures/fileTreeFixtures';
import { MockWorkspaceFileStore } from '../mocks/MockWorkspaceFileStore';
import { installAppShellTestEnvironment, renderAppShell } from '../test/appShellTestHarness';

const appShellMermaidMocks = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn(),
}));

vi.mock('mermaid', () => ({
  default: appShellMermaidMocks,
}));

describe('AppShell · Simplified read-only Files Inspector', () => {
  installAppShellTestEnvironment(appShellMermaidMocks);

  it('opens read-only Files in the Right Inspector, previews markdown/code, quotes to chat, and keeps no CRUD forms', async () => {
    renderAppShell({ rightDrawerOpen: true });

    const inspector = await screen.findByRole('complementary', { name: '代码检视与终端面板' });
    fireEvent.click(within(inspector).getByRole('tab', { name: '文件' }));
    expect(await within(inspector).findByRole('tree', { name: 'Mock Project 文件树' })).toBeInTheDocument();
    expect(within(inspector).queryByRole('button', { name: '新建文件' })).not.toBeInTheDocument();
    expect(within(inspector).queryByRole('button', { name: '重命名' })).not.toBeInTheDocument();
    expect(within(inspector).queryByRole('button', { name: '删除' })).not.toBeInTheDocument();

    fireEvent.click(await within(inspector).findByRole('button', { name: 'README.md' }));
    expect(await within(inspector).findByRole('heading', { name: 'NonaCode Mock Workspace' })).toBeInTheDocument();
    expect(within(inspector).queryByRole('button', { name: '编辑' })).not.toBeInTheDocument();

    fireEvent.click(within(inspector).getByRole('button', { name: /引用 .*README\.md/ }));
    expect(await screen.findByRole('textbox', { name: '消息内容' })).toHaveValue('@README.md ');

    fireEvent.click(within(inspector).getByRole('button', { name: 'package.json' }));
    await waitFor(() => {
      expect(within(inspector).getByTestId('file-details-scroll-pane').querySelector('pre')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: '隐藏右侧栏' }));
    await waitFor(() => {
      expect(screen.queryByRole('tree', { name: 'Mock Project 文件树' })).not.toBeInTheDocument();
    });
  });

  it('reloads per workspace and ignores a late tree from the previous workspace', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const defaultSnapshot = cloneFileTreeSnapshot(
      initialFileTreeFixtures.find((item) => item.workspacePath === '/mock/workspace')!,
    );
    const posixSnapshot = cloneFileTreeSnapshot(
      initialFileTreeFixtures.find((item) => item.workspacePath === '/home/user/projects/posix-project')!,
    );
    let resolveDefault!: (snapshot: FileTreeSnapshot) => void;
    services.fileTree.load = vi.fn(({ workspacePath }) => {
      if (workspacePath === defaultSnapshot.workspacePath) {
        return new Promise<FileTreeSnapshot>((resolve) => { resolveDefault = resolve; });
      }
      return Promise.resolve(cloneFileTreeSnapshot(posixSnapshot));
    });
    render(<AppShell initialRightDrawerOpen services={services} />);

    const inspector = await screen.findByRole('complementary', { name: '代码检视与终端面板' });
    fireEvent.click(within(inspector).getByRole('tab', { name: '文件' }));
    await waitFor(() => expect(services.fileTree.load).toHaveBeenCalledWith({ workspacePath: '/mock/workspace' }));
    fireEvent.click(screen.getByRole('button', {
      name: /posix-project.*\/home\/user\/projects\/posix-project/,
    }));

    expect(await within(inspector).findByRole('tree', { name: 'posix-project 文件树' })).toBeInTheDocument();
    fireEvent.click(await within(inspector).findByRole('button', { name: 'src' }));
    expect(await within(inspector).findByRole('button', { name: 'index.ts' })).toBeInTheDocument();
    await act(async () => {
      resolveDefault(defaultSnapshot);
      await Promise.resolve();
    });
    expect(within(inspector).getByRole('tree', { name: 'posix-project 文件树' })).toBeInTheDocument();
    expect(within(inspector).queryByRole('tree', { name: 'Mock Project 文件树' })).not.toBeInTheDocument();
  });

  it('ignores a late selected document after switching files or workspaces', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const originalLoad = services.workspaceDocument.load.bind(services.workspaceDocument);
    const fixtureStore = new MockWorkspaceFileStore();
    let resolveReadme!: (document: ReturnType<MockWorkspaceFileStore['loadDocument']>) => void;
    services.workspaceDocument.load = vi.fn((input) => {
      if (input.workspacePath === '/mock/workspace' && input.nodeId === 'file-root-readme') {
        return new Promise<ReturnType<MockWorkspaceFileStore['loadDocument']>>((resolve) => {
          resolveReadme = resolve;
        });
      }
      return originalLoad(input);
    });
    render(<AppShell initialRightDrawerOpen services={services} />);

    const inspector = await screen.findByRole('complementary', { name: '代码检视与终端面板' });
    fireEvent.click(within(inspector).getByRole('tab', { name: '文件' }));
    await within(inspector).findByRole('tree', { name: 'Mock Project 文件树' });
    fireEvent.click(within(inspector).getByRole('button', { name: 'README.md' }));
    fireEvent.click(screen.getByRole('button', {
      name: /posix-project.*\/home\/user\/projects\/posix-project/,
    }));
    expect(await within(inspector).findByRole('tree', { name: 'posix-project 文件树' })).toBeInTheDocument();

    await act(async () => {
      resolveReadme(fixtureStore.loadDocument(
        '/mock/workspace',
        'file-root-readme',
        '/mock/workspace/README.md',
      ));
      await Promise.resolve();
    });
    expect(within(inspector).queryByRole('heading', { name: 'NonaCode Mock Workspace' })).not.toBeInTheDocument();
  });
});
