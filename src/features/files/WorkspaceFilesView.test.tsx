import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { Workspace } from '../../domain/workspace';
import { cloneFileTreeSnapshot, findFileTreeNode } from '../../domain/fileTree';
import { initialFileTreeFixtures, mockFileTreeCapabilities } from '../../mocks/fixtures/fileTreeFixtures';
import { I18nProvider } from '../../i18n';
import { WorkspaceFilesView, type WorkspaceFilesViewActions, type WorkspaceFilesViewState } from './WorkspaceFilesView';

const workspace: Workspace = {
  id: 'workspace',
  name: 'Mock Project',
  path: '/mock/workspace',
  kind: 'default',
  status: 'available',
  lastOpenedAt: '2026-07-18T00:00:00.000Z',
};

const defaultSnapshot = initialFileTreeFixtures.find((item) => item.workspacePath === workspace.path)!;

function emptyDocumentProps() {
  return {
    document: null,
    documentDraft: null,
    documentLoading: false,
    documentSaving: false,
    documentLoadError: null,
    documentSaveError: null,
    onDocumentRetry: vi.fn(),
    onDocumentDraftChange: vi.fn(),
    onDocumentSave: vi.fn(),
    onDocumentRevert: vi.fn(),
  };
}

function renderView(overrides: Partial<FlatProps> = {}) {
  const props: FlatProps = {
    workspace,
    snapshot: cloneFileTreeSnapshot(defaultSnapshot),
    capabilities: mockFileTreeCapabilities,
    selectedPath: workspace.path,
    loading: false,
    mutation: null,
    error: null,
    ...emptyDocumentProps(),
    onRefresh: vi.fn(),
    onRetry: vi.fn(),
    onSelect: vi.fn(),
    onCreate: vi.fn().mockResolvedValue(true),
    onRename: vi.fn().mockResolvedValue(true),
    onDelete: vi.fn().mockResolvedValue(true),
    ...overrides,
  };
  return { props, ...render(<FlatView {...props} />) };
}


type FlatProps = WorkspaceFilesViewState & WorkspaceFilesViewActions;

function FlatView(flat: FlatProps) {
  const {
    onRefresh, onRetry, onSelect, onCreate, onRename, onDelete,
    onDocumentRetry, onDocumentDraftChange, onDocumentSave, onDocumentRevert, onSendToChat,
    ...state
  } = flat;
  return (
    <WorkspaceFilesView
      state={state}
      actions={{ onRefresh, onRetry, onSelect, onCreate, onRename, onDelete, onDocumentRetry, onDocumentDraftChange, onDocumentSave, onDocumentRevert, onSendToChat }}
    />
  );
}
describe('WorkspaceFilesView', () => {
  it('renders an accessible recursive tree and selects nested files', () => {
    const onSelect = vi.fn();
    const { props, rerender } = renderView({ onSelect });

    expect(screen.getByRole('tree', { name: 'Mock Project 文件树' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '展开 src' }));
    fireEvent.click(screen.getByRole('button', { name: '展开 app' }));
    fireEvent.click(screen.getByRole('button', { name: '选择 AppShell.tsx' }));
    expect(onSelect).toHaveBeenCalledWith('/mock/workspace/src/app/AppShell.tsx');

    rerender(<FlatView {...props} selectedPath="/mock/workspace/src/app/AppShell.tsx" />);
    expect(screen.getByRole('heading', { name: 'AppShell.tsx' })).toBeInTheDocument();
    expect(screen.getByText('文档尚未加载。')).toBeInTheDocument();
  });

  it('auto-expands ancestor directories when selecting a nested file', () => {
    renderView({ selectedPath: '/mock/workspace/src/app/AppShell.tsx' });

    // Selecting a deeply-nested file reveals the whole ancestor chain without
    // manual expansion, so the target becomes visible and selectable.
    expect(screen.getByRole('button', { name: '收起 src' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '收起 app' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '选择 AppShell.tsx' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'AppShell.tsx' })).toBeInTheDocument();
  });

  it('shows loading, error/retry, unavailable, and empty-directory states', () => {
    const onRetry = vi.fn();
    const { rerender } = renderView({ snapshot: null, loading: true, onRetry });
    expect(screen.getByText('正在加载文件树')).toBeInTheDocument();

    rerender(<FlatView
      {...emptyDocumentProps()}
      workspace={workspace}
      snapshot={null}
      capabilities={mockFileTreeCapabilities}
      selectedPath={null}
      loading={false}
      mutation={null}
      error="load failed"
      onRefresh={vi.fn()}
      onRetry={onRetry}
      onSelect={vi.fn()}
      onCreate={vi.fn().mockResolvedValue(false)}
      onRename={vi.fn().mockResolvedValue(false)}
      onDelete={vi.fn().mockResolvedValue(false)}
    />);
    fireEvent.click(screen.getByRole('button', { name: '重试加载文件树' }));
    expect(onRetry).toHaveBeenCalledOnce();

    const missing = { ...workspace, status: 'missing' as const };
    rerender(<FlatView
      {...emptyDocumentProps()}
      workspace={missing}
      snapshot={null}
      capabilities={mockFileTreeCapabilities}
      selectedPath={null}
      loading={false}
      mutation={null}
      error={null}
      onRefresh={vi.fn()}
      onRetry={vi.fn()}
      onSelect={vi.fn()}
      onCreate={vi.fn().mockResolvedValue(false)}
      onRename={vi.fn().mockResolvedValue(false)}
      onDelete={vi.fn().mockResolvedValue(false)}
    />);
    expect(screen.getByRole('heading', { name: '工作空间不可用' })).toBeInTheDocument();

    const empty = cloneFileTreeSnapshot(initialFileTreeFixtures.find((item) => item.workspacePath === '/home/user/projects/legacy-project')!);
    const emptyWorkspace = { ...workspace, id: 'legacy', name: 'legacy-project', path: empty.workspacePath, kind: 'history' as const };
    rerender(<FlatView
      {...emptyDocumentProps()}
      workspace={emptyWorkspace}
      snapshot={empty}
      capabilities={mockFileTreeCapabilities}
      selectedPath={empty.root.path}
      loading={false}
      mutation={null}
      error={null}
      onRefresh={vi.fn()}
      onRetry={vi.fn()}
      onSelect={vi.fn()}
      onCreate={vi.fn().mockResolvedValue(true)}
      onRename={vi.fn().mockResolvedValue(true)}
      onDelete={vi.fn().mockResolvedValue(true)}
    />);
    expect(screen.getByText('空文件夹')).toBeInTheDocument();
    expect(screen.getByText('这是一个空文件夹，可以在此创建文件或子文件夹。')).toBeInTheDocument();
  });

  it('submits create and rename forms with explicit cancel behavior', async () => {
    const onCreate = vi.fn().mockResolvedValue(true);
    const onRename = vi.fn().mockResolvedValue(true);
    const { props, rerender } = renderView({ onCreate, onRename });

    fireEvent.click(screen.getByRole('button', { name: '新建文件' }));
    const createForm = screen.getByRole('form', { name: '新建文件' });
    fireEvent.change(within(createForm).getByLabelText('名称'), { target: { value: 'notes.md' } });
    fireEvent.submit(createForm);
    await waitFor(() => expect(onCreate).toHaveBeenCalledWith('/mock/workspace', 'file', 'notes.md'));
    await waitFor(() => expect(screen.queryByRole('form', { name: '新建文件' })).not.toBeInTheDocument());

    rerender(<FlatView {...props} selectedPath="/mock/workspace/README.md" onCreate={onCreate} onRename={onRename} />);
    fireEvent.click(screen.getByRole('button', { name: '重命名' }));
    const renameForm = screen.getByRole('form', { name: '重命名节点' });
    const renameInput = within(renameForm).getByLabelText('新名称');
    expect(renameInput).toHaveValue('README.md');
    fireEvent.change(renameInput, { target: { value: 'GUIDE.md' } });
    fireEvent.submit(renameForm);
    await waitFor(() => expect(onRename).toHaveBeenCalledWith('/mock/workspace/README.md', 'GUIDE.md'));

    fireEvent.click(screen.getByRole('button', { name: '新建文件夹' }));
    expect(screen.getByRole('form', { name: '新建文件夹' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(screen.queryByRole('form', { name: '新建文件夹' })).not.toBeInTheDocument();
  });

  it('delegates delete and locks repeated actions while a mutation is pending', () => {
    const selected = findFileTreeNode(defaultSnapshot.root, '/mock/workspace/README.md')!;
    const onDelete = vi.fn().mockResolvedValue(false);
    const { rerender } = renderView({ selectedPath: selected.path, onDelete });
    fireEvent.click(screen.getByRole('button', { name: '删除' }));
    expect(onDelete).toHaveBeenCalledWith(expect.objectContaining({ path: selected.path }));

    rerender(<FlatView
      {...emptyDocumentProps()}
      workspace={workspace}
      snapshot={cloneFileTreeSnapshot(defaultSnapshot)}
      capabilities={mockFileTreeCapabilities}
      selectedPath={selected.path}
      loading={false}
      mutation="delete"
      error={null}
      onRefresh={vi.fn()}
      onRetry={vi.fn()}
      onSelect={vi.fn()}
      onCreate={vi.fn().mockResolvedValue(false)}
      onRename={vi.fn().mockResolvedValue(false)}
      onDelete={onDelete}
    />);
    expect(screen.getByRole('button', { name: '刷新文件树' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '新建文件' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '新建文件夹' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '重命名' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '删除' })).toBeDisabled();
  });

  it('locks selection and tree mutations while an explicit document save is pending', () => {
    renderView({
      selectedPath: '/mock/workspace/README.md',
      documentSaving: true,
    });
    expect(screen.getByRole('button', { name: '选择 package.json' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '刷新文件树' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '新建文件' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '重命名' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '删除' })).toBeDisabled();
  });

  it('bounds long Windows paths inside local scrolling panes', () => {
    const windows = cloneFileTreeSnapshot(initialFileTreeFixtures.find((item) => item.separator === '\\')!);
    const longPath = 'D:\\code\\WindowsProject\\src\\features\\workspace-management\\components\\WorkspaceSelectionAndRecoveryPanelWithLongName.tsx';
    const windowsWorkspace: Workspace = {
      ...workspace,
      id: 'windows',
      name: 'WindowsProject',
      path: windows.workspacePath,
      kind: 'managed',
    };
    renderView({ workspace: windowsWorkspace, snapshot: windows, selectedPath: longPath });

    expect(screen.getByText(longPath)).toHaveClass('break-all');
    expect(screen.getByTestId('file-tree-scroll-pane')).toHaveClass('overflow-auto');
    expect(screen.getByTestId('file-details-scroll-pane')).toHaveClass('overflow-auto');
  });

  it('renders the file surface in en-US while preserving workspace data', () => {
    render(
      <I18nProvider initialLocale="en-US">
        <FlatView
          workspace={workspace}
          snapshot={cloneFileTreeSnapshot(defaultSnapshot)}
          capabilities={mockFileTreeCapabilities}
          selectedPath={workspace.path}
          loading={false}
          mutation={null}
          error={null}
          {...emptyDocumentProps()}
          onRefresh={vi.fn()}
          onRetry={vi.fn()}
          onSelect={vi.fn()}
          onCreate={vi.fn().mockResolvedValue(true)}
          onRename={vi.fn().mockResolvedValue(true)}
          onDelete={vi.fn().mockResolvedValue(true)}
        />
      </I18nProvider>,
    );

    expect(screen.getByRole('heading', { name: 'Files' })).toBeInTheDocument();
    expect(screen.getByRole('tree', { name: 'Mock Project file tree' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Refresh file tree' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New file' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New folder' })).toBeInTheDocument();
    expect(screen.getAllByText('/mock/workspace').length).toBeGreaterThan(0);
  });

  it('quotes the selected file relative path into chat when Mention in Chat is clicked', () => {
    const onSendToChat = vi.fn();
    renderView({
      selectedPath: '/mock/workspace/src/app/AppShell.tsx',
      onSendToChat,
    });

    const quoteButton = screen.getByRole('button', { name: '在对话中引用 src/app/AppShell.tsx' });
    fireEvent.click(quoteButton);
    expect(onSendToChat).toHaveBeenCalledWith('src/app/AppShell.tsx');
  });
});
