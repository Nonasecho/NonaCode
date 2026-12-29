import { describe, it, expect, vi } from 'vitest';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { AppShell } from './AppShell';
import { createAppServices } from './createAppServices';
import { cloneFileTreeSnapshot, type FileTreeSnapshot } from '../domain/fileTree';
import { initialFileTreeFixtures } from '../mocks/fixtures/fileTreeFixtures';
import { MockPlatformPort } from '../services/MockPlatformPort';
import { workspaceDocumentUtf8Size } from '../domain/workspaceDocument';
import { MockWorkspaceFileStore } from '../mocks/MockWorkspaceFileStore';
import { installAppShellTestEnvironment, renderAppShell, renderAppShellWithServices } from '../test/appShellTestHarness';

const appShellMermaidMocks = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn(),
}));

vi.mock('mermaid', () => ({
  default: appShellMermaidMocks,
}));

describe('AppShell · Files', () => {
  installAppShellTestEnvironment(appShellMermaidMocks);

  it('opens Files in the Right Inspector from expanded and collapsed navigation while keeping the workbench mounted', async () => {
    renderAppShell();

    fireEvent.click(screen.getByRole('button', { name: '文件' }));
    expect(await screen.findByRole('heading', { name: '文件' })).toBeInTheDocument();
    expect(await screen.findByRole('tree', { name: 'Mock Project 文件树' })).toBeInTheDocument();
    expect(document.querySelector('textarea')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '隐藏右侧栏' }));
    await waitFor(() => {
      expect(screen.queryByRole('tree', { name: 'Mock Project 文件树' })).not.toBeInTheDocument();
      expect(document.querySelector('textarea')).toBeTruthy();
    });

    fireEvent.click(screen.getByLabelText('收起左侧栏'));
    fireEvent.click(screen.getByRole('button', { name: '文件' }));
    expect(await screen.findByRole('tree', { name: 'Mock Project 文件树' })).toBeInTheDocument();
    expect(document.querySelector('textarea')).toBeTruthy();
  });

  it('creates and renames a workspace-scoped Mock file from the Files view', async () => {
    renderAppShell();
    fireEvent.click(screen.getByRole('button', { name: '文件' }));
    await screen.findByRole('tree', { name: 'Mock Project 文件树' });

    const createFile = screen.getByRole('button', { name: '新建文件' });
    await waitFor(() => expect(createFile).toBeEnabled());
    fireEvent.click(createFile);
    const createForm = await screen.findByRole('form', { name: '新建文件' });
    fireEvent.change(within(createForm).getByLabelText('名称'), { target: { value: 'notes.md' } });
    fireEvent.submit(createForm);

    expect(await screen.findByRole('button', { name: '选择 notes.md' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'notes.md' })).toBeInTheDocument();
    const rename = screen.getByRole('button', { name: '重命名' });
    await waitFor(() => expect(rename).toBeEnabled());
    fireEvent.click(rename);
    const renameForm = await screen.findByRole('form', { name: '重命名节点' });
    fireEvent.change(within(renameForm).getByLabelText('新名称'), { target: { value: 'renamed-notes.md' } });
    fireEvent.submit(renameForm);

    expect(await screen.findByRole('button', { name: '选择 renamed-notes.md' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '选择 notes.md' })).not.toBeInTheDocument();
  });

  it('does not call delete after cancelled confirmation and applies confirmed recursive deletion', async () => {
    const { services } = renderAppShellWithServices();
    const platform = services.platform as MockPlatformPort;
    const deleteSpy = vi.spyOn(services.fileTree, 'delete');
    platform.configure({ confirmResult: false });

    fireEvent.click(screen.getByRole('button', { name: '文件' }));
    await screen.findByRole('tree', { name: 'Mock Project 文件树' });
    fireEvent.click(await screen.findByRole('button', { name: '选择 README.md' }));
    const deleteNode = screen.getByRole('button', { name: '删除' });
    await waitFor(() => expect(deleteNode).toBeEnabled());
    fireEvent.click(deleteNode);
    await waitFor(() => expect(deleteNode).toBeEnabled());
    expect(deleteSpy).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '选择 README.md' })).toBeInTheDocument();

    platform.configure({ confirmResult: true });
    fireEvent.click(deleteNode);
    await waitFor(() => expect(deleteSpy).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.queryByRole('button', { name: '选择 README.md' })).not.toBeInTheDocument());
    expect(await screen.findByRole('button', { name: '选择 workspace' })).toHaveAttribute('aria-pressed', 'true');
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

    fireEvent.click(screen.getByRole('button', { name: '文件' }));
    await waitFor(() => expect(services.fileTree.load).toHaveBeenCalledWith({ workspacePath: '/mock/workspace' }));
    fireEvent.click(screen.getByRole('button', {
      name: /posix-project.*\/home\/user\/projects\/posix-project/,
    }));

    expect(await screen.findByRole('tree', { name: 'posix-project 文件树' })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: '展开 src' }));
    expect(await screen.findByRole('button', { name: '选择 index.ts' })).toBeInTheDocument();
    await act(async () => {
      resolveDefault(defaultSnapshot);
      await Promise.resolve();
    });
    expect(screen.getByRole('tree', { name: 'posix-project 文件树' })).toBeInTheDocument();
    expect(screen.queryByRole('tree', { name: 'Mock Project 文件树' })).not.toBeInTheDocument();
  });

  it('restores a stable-node draft across selection, refresh, and rename, then saves tree metadata', async () => {
    renderAppShell();
    fireEvent.click(screen.getByRole('button', { name: '文件' }));
    await screen.findByRole('tree', { name: 'Mock Project 文件树' });
    fireEvent.click(screen.getByRole('button', { name: '选择 README.md' }));
    expect(await screen.findByRole('heading', { name: 'NonaCode Mock Workspace' })).toBeInTheDocument();

    await act(async () => { await Promise.resolve(); });
    fireEvent.click(screen.getByRole('button', { name: '编辑' }));
    const readmeEditor = await screen.findByRole('textbox', { name: '编辑 README.md' });
    fireEvent.change(readmeEditor, { target: { value: '# Unsaved stable draft' } });
    expect(screen.getByText('已修改，尚未保存')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '选择 package.json' }));
    expect(await screen.findByRole('textbox', { name: '编辑 package.json' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '选择 README.md' }));
    expect(await screen.findByRole('heading', { name: 'Unsaved stable draft' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '刷新文件树' }));
    await waitFor(() => expect(screen.getByRole('button', { name: '刷新文件树' })).toBeEnabled());
    expect(screen.getByRole('heading', { name: 'Unsaved stable draft' })).toBeInTheDocument();

    const rename = screen.getByRole('button', { name: '重命名' });
    await waitFor(() => expect(rename).toBeEnabled());
    fireEvent.click(rename);
    const renameForm = await screen.findByRole('form', { name: '重命名节点' });
    fireEvent.change(within(renameForm).getByLabelText('新名称'), { target: { value: 'GUIDE.md' } });
    fireEvent.submit(renameForm);
    expect(await screen.findByRole('button', { name: '选择 GUIDE.md' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Unsaved stable draft' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '保存文件' }));
    await waitFor(() => expect(screen.getByText('已保存')).toBeInTheDocument());
    expect(screen.getByText('修订 3')).toBeInTheDocument();
    expect(screen.getByText(workspaceDocumentUtf8Size('# Unsaved stable draft') + ' 字节')).toBeInTheDocument();
  });

  it('initializes created files empty and removes deleted stable-node drafts', async () => {
    renderAppShell();
    fireEvent.click(screen.getByRole('button', { name: '文件' }));
    await screen.findByRole('tree', { name: 'Mock Project 文件树' });

    const createFile = screen.getByRole('button', { name: '新建文件' });
    await waitFor(() => expect(createFile).toBeEnabled());
    fireEvent.click(createFile);
    let createForm = await screen.findByRole('form', { name: '新建文件' });
    fireEvent.change(within(createForm).getByLabelText('名称'), { target: { value: 'scratch.md' } });
    fireEvent.submit(createForm);
    expect(await screen.findByRole('button', { name: '选择 scratch.md' })).toBeInTheDocument();
    const firstScratchEdit = await screen.findByRole('button', { name: '编辑' });
    await act(async () => { await Promise.resolve(); });
    fireEvent.click(firstScratchEdit);
    fireEvent.change(await screen.findByRole('textbox', { name: '编辑 scratch.md' }), {
      target: { value: '# Draft that must be deleted' },
    });

    const deleteNode = screen.getByRole('button', { name: '删除' });
    await waitFor(() => expect(deleteNode).toBeEnabled());
    fireEvent.click(deleteNode);
    await waitFor(() => expect(screen.queryByRole('button', { name: '选择 scratch.md' })).not.toBeInTheDocument());
    const recreateFile = screen.getByRole('button', { name: '新建文件' });
    await waitFor(() => expect(recreateFile).toBeEnabled());
    fireEvent.click(recreateFile);
    createForm = await screen.findByRole('form', { name: '新建文件' });
    fireEvent.change(within(createForm).getByLabelText('名称'), { target: { value: 'scratch.md' } });
    fireEvent.submit(createForm);
    expect(await screen.findByRole('button', { name: '选择 scratch.md' })).toBeInTheDocument();
    const secondScratchEdit = await screen.findByRole('button', { name: '编辑' });
    await act(async () => { await Promise.resolve(); });
    fireEvent.click(secondScratchEdit);
    expect(screen.getByRole('textbox', { name: '编辑 scratch.md' })).toHaveValue('');
  });

  it('keeps a failed save draft intact and allows an explicit retry', async () => {
    const { services } = renderAppShellWithServices();
    const saveSpy = vi.spyOn(services.workspaceDocument, 'save')
      .mockRejectedValueOnce(new Error('save unavailable'));
    fireEvent.click(screen.getByRole('button', { name: '文件' }));
    await screen.findByRole('tree', { name: 'Mock Project 文件树' });
    fireEvent.click(screen.getByRole('button', { name: '选择 notes.txt' }));
    const editor = await screen.findByRole('textbox', { name: '编辑 notes.txt' });
    fireEvent.change(editor, { target: { value: 'preserved failed draft' } });
    fireEvent.click(screen.getByRole('button', { name: '保存文件' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('无法保存文档');
    expect(screen.getByRole('textbox', { name: '编辑 notes.txt' })).toHaveValue('preserved failed draft');
    await waitFor(() => expect(screen.getByRole('button', { name: '保存文件' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: '保存文件' }));
    await waitFor(() => expect(screen.getByText('已保存')).toBeInTheDocument());
    expect(saveSpy).toHaveBeenCalledTimes(2);
  });

  it('clears the previous document immediately and ignores a late load after file reselection', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const originalLoad = services.workspaceDocument.load.bind(services.workspaceDocument);
    const fixtureStore = new MockWorkspaceFileStore();
    let resolvePackage!: (document: ReturnType<MockWorkspaceFileStore['loadDocument']>) => void;
    services.workspaceDocument.load = vi.fn((input) => {
      if (input.nodeId === 'file-root-package') {
        return new Promise<ReturnType<MockWorkspaceFileStore['loadDocument']>>((resolve) => {
          resolvePackage = resolve;
        });
      }
      return originalLoad(input);
    });
    render(<AppShell initialRightDrawerOpen services={services} />);

    fireEvent.click(screen.getByRole('button', { name: '文件' }));
    await screen.findByRole('tree', { name: 'Mock Project 文件树' });
    fireEvent.click(screen.getByRole('button', { name: '选择 README.md' }));
    expect(await screen.findByRole('heading', { name: 'NonaCode Mock Workspace' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '选择 package.json' }));
    expect(screen.getByText('正在加载文档')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'NonaCode Mock Workspace' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '选择 README.md' }));
    expect(await screen.findByRole('heading', { name: 'NonaCode Mock Workspace' })).toBeInTheDocument();

    await act(async () => {
      resolvePackage(fixtureStore.loadDocument(
        '/mock/workspace',
        'file-root-package',
        '/mock/workspace/package.json',
      ));
      await Promise.resolve();
    });
    expect(screen.getByRole('heading', { name: 'NonaCode Mock Workspace' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: '编辑 package.json' })).not.toBeInTheDocument();
  });

  it('ignores a late selected document after switching workspaces', async () => {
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

    fireEvent.click(screen.getByRole('button', { name: '文件' }));
    await screen.findByRole('tree', { name: 'Mock Project 文件树' });
    fireEvent.click(screen.getByRole('button', { name: '选择 README.md' }));
    expect(screen.getByText('正在加载文档')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {
      name: /posix-project.*\/home\/user\/projects\/posix-project/,
    }));
    expect(await screen.findByRole('tree', { name: 'posix-project 文件树' })).toBeInTheDocument();

    await act(async () => {
      resolveReadme(fixtureStore.loadDocument(
        '/mock/workspace',
        'file-root-readme',
        '/mock/workspace/README.md',
      ));
      await Promise.resolve();
    });
    expect(screen.getByRole('tree', { name: 'posix-project 文件树' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'NonaCode Mock Workspace' })).not.toBeInTheDocument();
  });
});
