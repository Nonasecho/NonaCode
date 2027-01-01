import { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  File,
  FileQuestion,
  Folder,
  FolderOpen,
  ImageOff,
  Loader2,
  MessageSquarePlus,
  RefreshCw,
} from 'lucide-react';
import { toWorkspaceRelativePath } from '../domain/composerQuickMentions';
import {
  findFileTreeNode,
  findFileTreeParent,
  type FileTreeNode,
} from '../domain/fileTree';
import type { WorkspaceFilesViewProps } from '../features/files/WorkspaceFilesView';
import { useI18n } from '../i18n';
import { StrictMarkdownContent } from '../shared/markdown/MarkdownContent';

const MAX_PREVIEW_LINES = 2_000;

export function SimpleInspectorFilesPane({ state, actions }: WorkspaceFilesViewProps) {
  const { t } = useI18n();
  const {
    workspace,
    snapshot,
    selectedPath,
    loading,
    error,
    document,
    documentLoading,
    documentLoadError,
  } = state;
  const { onRetry, onSelect, onDocumentRetry, onSendToChat } = actions;

  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(() => new Set());
  const [imageFailed, setImageFailed] = useState(false);

  const selectedNode = useMemo(
    () => (snapshot && selectedPath ? findFileTreeNode(snapshot.root, selectedPath) : null),
    [selectedPath, snapshot],
  );

  useEffect(() => {
    setImageFailed(false);
  }, [document?.nodeId, document?.revision]);

  useEffect(() => {
    setExpandedPaths((current) => {
      if (!snapshot) return new Set();
      const next = new Set(
        [...current].filter((path) => findFileTreeNode(snapshot.root, path)?.kind === 'directory'),
      );
      next.add(snapshot.root.path);
      if (selectedNode) {
        let ancestor = findFileTreeParent(snapshot.root, selectedNode.path);
        while (ancestor) {
          next.add(ancestor.path);
          ancestor = findFileTreeParent(snapshot.root, ancestor.path);
        }
        if (selectedNode.kind === 'directory') next.add(selectedNode.path);
      }
      return next;
    });
  }, [selectedNode?.kind, selectedNode?.path, snapshot]);

  const toggleExpanded = (path: string) => {
    if (snapshot && path === snapshot.root.path) return;
    setExpandedPaths((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  if (!workspace || workspace.status !== 'available') {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center p-4 text-center text-[12px] text-ink-muted-500">
        {t('files.unavailable.noWorkspace.title')}
      </div>
    );
  }

  const relativePath = selectedNode && snapshot
    ? toWorkspaceRelativePath(snapshot.root.path, selectedNode.path) || selectedNode.name
    : '';
  const canQuote = Boolean(onSendToChat && selectedNode && snapshot && selectedNode.path !== snapshot.root.path);

  return (
    <div className="grid min-h-0 flex-1 grid-cols-[176px_minmax(0,1fr)] overflow-hidden bg-surface">
      <div className="flex min-h-0 min-w-0 flex-col border-r border-line-200 bg-surface-canvas">
        {error ? (
          <div role="alert" className="m-2 rounded-[6px] border border-rose-200 bg-rose-50 p-2 text-[11px] text-rose-700">
            <p className="break-words">{error}</p>
            <button
              type="button"
              onClick={onRetry}
              className="mt-1.5 inline-flex items-center gap-1 rounded border border-rose-200 bg-surface px-2 py-0.5 text-[10.5px] font-medium hover:bg-rose-100"
            >
              <RefreshCw size={10} />
              {t('files.retryTree')}
            </button>
          </div>
        ) : null}

        <div className="min-h-0 flex-1 overflow-auto py-1.5" data-testid="file-tree-scroll-pane">
          {loading && !snapshot ? (
            <div className="flex h-24 items-center justify-center text-ink-muted-400">
              <Loader2 size={15} className="animate-spin" />
            </div>
          ) : snapshot ? (
            <div role="tree" aria-label={t('files.tree.aria', { name: workspace.name })} className="min-w-max px-1.5">
              <SimpleTreeRow
                node={snapshot.root}
                depth={0}
                selectedPath={selectedPath}
                expandedPaths={expandedPaths}
                onToggle={toggleExpanded}
                onSelect={onSelect}
              />
            </div>
          ) : null}
        </div>
      </div>

      <div className="flex min-h-0 min-w-0 flex-col overflow-hidden bg-surface">
        {selectedNode ? (
          <>
            <div className="flex h-[32px] shrink-0 items-center justify-between gap-2 border-b border-line-200 bg-surface-base px-2.5">
              <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-ink-700" title={relativePath}>
                {relativePath}
              </span>
              {canQuote ? (
                <button
                  type="button"
                  onClick={() => onSendToChat?.(relativePath)}
                  aria-label={t('files.action.sendToChatAria', { path: relativePath })}
                  className="inline-flex h-[22px] shrink-0 items-center gap-1 rounded-[5px] border border-line-200 bg-surface px-2 text-[10.5px] font-medium text-ink-700 transition hover:border-sky-300 hover:text-sky-700"
                >
                  <MessageSquarePlus size={11} />
                  <span>{t('components.v4.quoteShort')}</span>
                </button>
              ) : null}
            </div>

            <div className="min-h-0 flex-1 overflow-auto p-3" data-testid="file-details-scroll-pane">
              {selectedNode.kind === 'directory' ? (
                <div className="rounded-[8px] border border-dashed border-line-300 bg-surface-base px-3 py-4 text-[11.5px] text-ink-muted-500">
                  {selectedNode.children.length === 0
                    ? t('files.directory.emptyDescription')
                    : t('files.directory.childCount', { count: selectedNode.children.length })}
                </div>
              ) : documentLoading && !document ? (
                <div className="flex h-32 items-center justify-center text-ink-muted-400" role="status">
                  <Loader2 size={15} className="animate-spin" />
                </div>
              ) : documentLoadError && !document ? (
                <div role="alert" className="rounded-[8px] border border-rose-200 bg-rose-50 p-3 text-[11.5px] text-rose-700">
                  <p className="break-words">{documentLoadError}</p>
                  <button
                    type="button"
                    onClick={onDocumentRetry}
                    className="mt-2 rounded-[5px] border border-rose-200 bg-surface px-2.5 py-1 text-[11px] font-medium hover:bg-rose-100"
                  >
                    {t('files.document.retry')}
                  </button>
                </div>
              ) : !document ? (
                <div className="text-[11.5px] text-ink-muted-500">{t('files.document.notLoaded')}</div>
              ) : document.kind === 'image' ? (
                document.image && !imageFailed ? (
                  <div className="flex items-center justify-center p-2">
                    <img
                      src={document.image.src}
                      alt={document.image.alt}
                      className="block max-h-[520px] max-w-full rounded-[6px] border border-line-200 object-contain"
                      onError={() => setImageFailed(true)}
                    />
                  </div>
                ) : (
                  <div className="flex h-32 items-center justify-center gap-2 text-[11.5px] text-ink-muted-500">
                    <ImageOff size={16} />
                    <span>{t('files.document.imageFailed')}</span>
                  </div>
                )
              ) : document.kind === 'unsupported' ? (
                <div className="flex items-center gap-2.5 rounded-[8px] border border-dashed border-line-300 bg-surface-base p-3 text-[11.5px] text-ink-muted-600">
                  <FileQuestion size={17} className="shrink-0 text-ink-muted-400" />
                  <span>{t('files.document.unsupported')}</span>
                </div>
              ) : document.kind === 'markdown' ? (
                <div className="min-w-0 text-[12.5px]">
                  <StrictMarkdownContent content={document.content ?? ''} />
                </div>
              ) : (
                <ReadOnlyCodePreview content={document.content ?? ''} />
              )}
            </div>
          </>
        ) : (
          <div className="flex min-h-0 flex-1 items-center justify-center p-4 text-center text-[11.5px] text-ink-muted-400">
            {t('components.v4.selectFileHint')}
          </div>
        )}
      </div>
    </div>
  );
}

function ReadOnlyCodePreview({ content }: { content: string }) {
  const lines = useMemo(() => {
    const split = content.split('\n');
    return split.slice(0, MAX_PREVIEW_LINES);
  }, [content]);
  const truncated = content.split('\n').length > MAX_PREVIEW_LINES;

  return (
    <pre className="overflow-x-auto font-mono text-[11px] leading-5 text-ink-800">
      {lines.map((line, index) => (
        <div key={index} className="flex">
          <span className="w-9 shrink-0 select-none pr-3 text-right text-[10px] text-ink-muted-400">
            {index + 1}
          </span>
          <span className="whitespace-pre">{line || ' '}</span>
        </div>
      ))}
      {truncated ? (
        <div className="pt-2 pl-9 text-[10.5px] text-ink-muted-400">…</div>
      ) : null}
    </pre>
  );
}

function SimpleTreeRow({
  node,
  depth,
  selectedPath,
  expandedPaths,
  onToggle,
  onSelect,
}: {
  node: FileTreeNode;
  depth: number;
  selectedPath: string | null;
  expandedPaths: ReadonlySet<string>;
  onToggle: (path: string) => void;
  onSelect: (path: string) => void;
}) {
  const isDirectory = node.kind === 'directory';
  const expanded = isDirectory && (depth === 0 || expandedPaths.has(node.path));
  const selected = selectedPath === node.path;

  return (
    <div role="treeitem" aria-expanded={isDirectory ? expanded : undefined} aria-selected={selected}>
      <button
        type="button"
        onClick={() => {
          onSelect(node.path);
          if (isDirectory) onToggle(node.path);
        }}
        style={{ paddingLeft: `${8 + depth * 12}px` }}
        className={[
          'flex h-[26px] w-full items-center gap-1.5 rounded-[5px] pr-2 text-left text-[11.5px] transition',
          selected
            ? 'nona-sky-pill-active font-semibold'
            : 'text-ink-700 hover:bg-surface-raised hover:text-ink-900',
        ].join(' ')}
      >
        {isDirectory ? (
          expanded ? (
            <ChevronDown size={11} className="shrink-0 text-ink-muted-400" />
          ) : (
            <ChevronRight size={11} className="shrink-0 text-ink-muted-400" />
          )
        ) : (
          <span className="w-[11px] shrink-0" />
        )}
        {isDirectory ? (
          expanded ? (
            <FolderOpen size={12.5} className="shrink-0 text-sky-600" />
          ) : (
            <Folder size={12.5} className="shrink-0 text-sky-600" />
          )
        ) : (
          <File size={12} className="shrink-0 text-ink-muted-400" />
        )}
        <span className="truncate">{node.name}</span>
      </button>

      {isDirectory && expanded && node.children.length > 0 ? (
        <div role="group">
          {node.children.map((child) => (
            <SimpleTreeRow
              key={child.id}
              node={child}
              depth={depth + 1}
              selectedPath={selectedPath}
              expandedPaths={expandedPaths}
              onToggle={onToggle}
              onSelect={onSelect}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}
