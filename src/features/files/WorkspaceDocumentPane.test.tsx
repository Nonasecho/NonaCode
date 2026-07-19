import { fireEvent, render, screen, within } from '@testing-library/react';
import type { FormEvent } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { findFileTreeNode } from '../../domain/fileTree';
import { MockWorkspaceFileStore } from '../../mocks/MockWorkspaceFileStore';
import { WorkspaceDocumentPane, type WorkspaceDocumentPaneProps } from './WorkspaceDocumentPane';

const store = new MockWorkspaceFileStore();
const snapshot = store.loadTree('/mock/workspace');

function renderDocument(
  nodeId: string,
  path: string,
  overrides: Partial<WorkspaceDocumentPaneProps> = {},
) {
  const node = findFileTreeNode(snapshot.root, path)!;
  const document = store.loadDocument('/mock/workspace', nodeId, path);
  const props: WorkspaceDocumentPaneProps = {
    node,
    document,
    draft: document.content,
    loading: false,
    saving: false,
    loadError: null,
    saveError: null,
    onRetry: vi.fn(),
    onDraftChange: vi.fn(),
    onSave: vi.fn(),
    onRevert: vi.fn(),
    ...overrides,
  };
  return { props, ...render(<WorkspaceDocumentPane {...props} />) };
}

describe('WorkspaceDocumentPane', () => {
  it('renders loading and load-error retry states without stale document content', () => {
    const node = findFileTreeNode(snapshot.root, '/mock/workspace/README.md')!;
    const onRetry = vi.fn();
    const { rerender } = render(<WorkspaceDocumentPane
      node={node}
      document={null}
      draft={null}
      loading
      saving={false}
      loadError={null}
      saveError={null}
      onRetry={onRetry}
      onDraftChange={vi.fn()}
      onSave={vi.fn()}
      onRevert={vi.fn()}
    />);
    expect(screen.getByRole('status')).toHaveTextContent('正在加载文档');
    expect(screen.queryByText('NonaCode Mock Workspace')).not.toBeInTheDocument();

    rerender(<WorkspaceDocumentPane
      node={node}
      document={null}
      draft={null}
      loading={false}
      saving={false}
      loadError="document unavailable"
      saveError={null}
      onRetry={onRetry}
      onDraftChange={vi.fn()}
      onSave={vi.fn()}
      onRevert={vi.fn()}
    />);
    fireEvent.click(screen.getByRole('button', { name: '重试加载文档' }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it('edits an empty text file and exposes dirty save, revert, and keyboard save', () => {
    const onDraftChange = vi.fn();
    const onSave = vi.fn();
    const onRevert = vi.fn();
    renderDocument('file-root-notes', '/mock/workspace/notes.txt', {
      draft: 'first note',
      onDraftChange,
      onSave,
      onRevert,
    });

    expect(screen.getByText('已修改，尚未保存')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: '编辑 notes.txt' }), {
      target: { value: 'next note' },
    });
    expect(onDraftChange).toHaveBeenCalledWith('next note');
    fireEvent.click(screen.getByRole('button', { name: '还原更改' }));
    expect(onRevert).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: '保存文件' }));
    expect(onSave).toHaveBeenCalledOnce();
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    expect(onSave).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(window, { key: 's', metaKey: true });
    expect(onSave).toHaveBeenCalledTimes(3);
  });

  it('intercepts keyboard save without submitting an unrelated ancestor form', () => {
    const node = findFileTreeNode(snapshot.root, '/mock/workspace/README.md')!;
    const document = store.loadDocument('/mock/workspace', 'file-root-readme', node.path);
    const onSave = vi.fn();
    const onSubmit = vi.fn((event: FormEvent) => event.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <WorkspaceDocumentPane
          node={node}
          document={document}
          draft="# Keyboard draft"
          loading={false}
          saving={false}
          loadError={null}
          saveError={null}
          onRetry={vi.fn()}
          onDraftChange={vi.fn()}
          onSave={onSave}
          onRevert={vi.fn()}
        />
      </form>,
    );
    fireEvent.keyDown(screen.getByRole('button', { name: '保存文件' }), { key: 's', ctrlKey: true });
    expect(onSave).toHaveBeenCalledOnce();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('previews the current unsaved Markdown draft through the shared strict renderer', () => {
    const { container } = renderDocument('file-root-readme', '/mock/workspace/README.md', {
      draft: '# Unsaved Preview\n\n[blocked](javascript:alert(1))\n\n<script>bad()</script>',
    });
    expect(screen.getByRole('heading', { name: 'Unsaved Preview' })).toBeInTheDocument();
    expect(screen.getByText('blocked').closest('a')).toBeNull();
    expect(container.querySelector('script')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '编辑' }));
    expect(screen.getByRole('textbox', { name: '编辑 README.md' })).toHaveValue(
      '# Unsaved Preview\n\n[blocked](javascript:alert(1))\n\n<script>bad()</script>',
    );
  });

  it('renders a bounded code editor with language metadata, line gutter, and local scrolling', () => {
    const draft = 'const first = 1;\nconst second = "' + 'x'.repeat(500) + '";';
    renderDocument(
      'file-app-shell',
      '/mock/workspace/src/app/AppShell.tsx',
      { draft },
    );
    expect(screen.getByText('typescriptreact')).toBeInTheDocument();
    const editor = screen.getByRole('textbox', { name: '编辑 AppShell.tsx' });
    expect(editor).toHaveAttribute('wrap', 'off');
    expect(editor).toHaveClass('overflow-auto', 'whitespace-pre');
    const gutter = screen.getByTestId('code-line-gutter');
    expect(gutter).toBeInTheDocument();
    expect(within(gutter as HTMLElement).getByText('2')).toBeInTheDocument();
  });

  it('renders a bounded image preview and accessible failure fallback', () => {
    renderDocument(
      'file-asset-overview',
      '/mock/workspace/assets/history-search.png',
    );
    expect(screen.getByText(/image\/png/)).toHaveTextContent('1440 × 900');
    const image = screen.getByRole('img', { name: 'NonaCode history search workspace' });
    expect(image).toHaveAttribute('src', '/mock/history-search.png');
    expect(image).toHaveClass('max-w-full', 'object-contain');
    fireEvent.error(image);
    expect(screen.getByRole('img', { name: 'NonaCode history search workspace' })).toHaveTextContent('图片无法加载');
  });

  it('renders unsupported files read-only and preserves failed drafts while save controls lock', () => {
    const { unmount } = renderDocument(
      'file-root-archive',
      '/mock/workspace/snapshot.bin',
    );
    expect(screen.getByText('暂不支持预览此文件')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    unmount();

    renderDocument('file-root-readme', '/mock/workspace/README.md', {
      draft: '# Failed draft',
      saving: true,
      saveError: 'save unavailable',
    });
    expect(screen.getByRole('alert')).toHaveTextContent('save unavailable');
    expect(screen.getByRole('button', { name: '保存文件' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '还原更改' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '编辑' }));
    expect(screen.getByRole('textbox', { name: '编辑 README.md' })).toHaveValue('# Failed draft');
    expect(screen.getByRole('textbox', { name: '编辑 README.md' })).toBeDisabled();
  });
});
