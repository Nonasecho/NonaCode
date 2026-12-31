import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import {
  ChevronDown,
  ChevronRight,
  File,
  Folder,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Loader2,
  MessageSquarePlus,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type { Workspace } from '../../domain/workspace';
import type { WorkspaceDocument } from '../../domain/workspaceDocument';
import { toWorkspaceRelativePath } from '../../domain/composerQuickMentions';
import {
  findFileTreeNode,
  findFileTreeParent,
  type FileTreeCapabilities,
  type FileTreeNode,
  type FileTreeNodeKind,
  type FileTreeSnapshot,
} from '../../domain/fileTree';
import { WorkspaceDocumentPane } from './WorkspaceDocumentPane';
import { formatI18nDateTime, useI18n, type Translate } from '../../i18n';

export type FileTreeMutationAction = 'create' | 'rename' | 'delete';

type FileFormMode = 'create-file' | 'create-directory' | 'rename' | null;

export interface WorkspaceFilesViewState {
  workspace: Workspace | null;
  snapshot: FileTreeSnapshot | null;
  capabilities: FileTreeCapabilities;
  selectedPath: string | null;
  loading: boolean;
  mutation: FileTreeMutationAction | null;
  error: string | null;
  document: WorkspaceDocument | null;
  documentDraft: string | null;
  documentLoading: boolean;
  documentSaving: boolean;
  documentLoadError: string | null;
  documentSaveError: string | null;
}

export interface WorkspaceFilesViewActions {
  onRefresh: () => void;
  onRetry: () => void;
  onSelect: (path: string) => void;
  onCreate: (parentPath: string, kind: FileTreeNodeKind, name: string) => Promise<boolean>;
  onRename: (path: string, name: string) => Promise<boolean>;
  onDelete: (node: FileTreeNode) => Promise<boolean>;
  onDocumentRetry: () => void;
  onDocumentDraftChange: (content: string) => void;
  onDocumentSave: () => void;
  onDocumentRevert: () => void;
  onSendToChat?: (relativePath: string) => void;
}

export interface WorkspaceFilesViewProps {
  state: WorkspaceFilesViewState;
  actions: WorkspaceFilesViewActions;
}

export function WorkspaceFilesView({ state, actions }: WorkspaceFilesViewProps) {
  const {
    workspace,
    snapshot,
    capabilities,
    selectedPath,
    loading,
    mutation,
    error,
    document,
    documentDraft,
    documentLoading,
    documentSaving,
    documentLoadError,
    documentSaveError,
  } = state;
  const {
    onRefresh,
    onRetry,
    onSelect,
    onCreate,
    onRename,
    onDelete,
    onDocumentRetry,
    onDocumentDraftChange,
    onDocumentSave,
    onDocumentRevert,
    onSendToChat,
  } = actions;
  const { t, locale } = useI18n();
  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(() => new Set());
  const [formMode, setFormMode] = useState<FileFormMode>(null);
  const [formName, setFormName] = useState('');
  const [formSubmitting, setFormSubmitting] = useState(false);
  const selectedNode = useMemo(
    () => snapshot && selectedPath ? findFileTreeNode(snapshot.root, selectedPath) : null,
    [selectedPath, snapshot],
  );
  const createParent = useMemo(() => {
    if (!snapshot) return null;
    if (selectedNode?.kind === 'directory') return selectedNode;
    if (selectedNode?.parentPath) return findFileTreeNode(snapshot.root, selectedNode.parentPath);
    return snapshot.root;
  }, [selectedNode, snapshot]);
  const busy = loading || mutation !== null || formSubmitting || documentSaving;

  useEffect(() => {
    setExpandedPaths((current) => {
      if (!snapshot) return new Set();
      const next = new Set(
        [...current].filter((path) => findFileTreeNode(snapshot.root, path)?.kind === 'directory'),
      );
      next.add(snapshot.root.path);
      if (selectedNode) {
        // Reveal the selected node: expand it (if a directory) and every
        // ancestor directory so the target file is visible & selectable.
        const ancestors = new Set<string>();
        let current = findFileTreeParent(snapshot.root, selectedNode.path);
        while (current) {
          ancestors.add(current.path);
          current = findFileTreeParent(snapshot.root, current.path);
        }
        for (const path of ancestors) next.add(path);
        if (selectedNode.kind === 'directory') next.add(selectedNode.path);
      }
      return next;
    });
  }, [selectedNode?.kind, selectedNode?.path, snapshot]);

  useEffect(() => {
    setFormMode(null);
    setFormName('');
    setFormSubmitting(false);
  }, [snapshot?.workspacePath]);

  useEffect(() => {
    setFormMode(null);
    setFormName('');
  }, [selectedPath]);

  const toggleExpanded = (path: string) => {
    if (snapshot && path === snapshot.root.path) return;
    setExpandedPaths((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const openForm = (mode: Exclude<FileFormMode, null>) => {
    setFormMode(mode);
    setFormName(mode === 'rename' ? selectedNode?.name ?? '' : '');
  };

  const closeForm = () => {
    if (formSubmitting) return;
    setFormMode(null);
    setFormName('');
  };

  const submitForm = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!formMode || busy) return;
    setFormSubmitting(true);
    let succeeded = false;
    try {
      if (formMode === 'rename' && selectedNode) {
        succeeded = await onRename(selectedNode.path, formName);
      } else if (createParent) {
        succeeded = await onCreate(
          createParent.path,
          formMode === 'create-directory' ? 'directory' : 'file',
          formName,
        );
      }
    } finally {
      setFormSubmitting(false);
    }
    if (succeeded) {
      setFormMode(null);
      setFormName('');
    }
  };

  if (!workspace) {
    return <FilesUnavailable title={t('files.unavailable.noWorkspace.title')} description={t('files.unavailable.noWorkspace.description')} />;
  }
  if (workspace.status !== 'available') {
    return <FilesUnavailable title={t('files.unavailable.missing.title')} description={t('files.unavailable.missing.description', { path: workspace.path })} />;
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-6 pb-6">
      <div className="flex shrink-0 items-center justify-between gap-4 pb-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <HardDrive size={18} className="text-orange-500" />
            <h1 className="text-[17px] font-semibold text-ink-900">{t('files.title')}</h1>
            <span className="rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10px] font-medium text-sky-700">
              {capabilities.source === 'mock-scenario' ? t('files.source.mock') : capabilities.source}
            </span>
          </div>
          <p className="mt-1 break-all text-[11px] text-ink-muted-500">{workspace.path}</p>
        </div>
        <button
          className="inline-flex h-9 shrink-0 items-center gap-2 rounded-[7px] border border-line-200 bg-surface px-3 text-[12px] font-medium text-ink-700 shadow-sm hover:bg-surface-base disabled:cursor-not-allowed disabled:opacity-50"
          onClick={onRefresh}
          disabled={busy}
          aria-label={t('files.refreshAria')}
        >
          {loading ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />}
          {t('files.refresh')}
        </button>
      </div>

      {error ? (
        <div role="alert" className="mb-3 flex shrink-0 items-center gap-3 rounded-[7px] border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-700">
          <span className="min-w-0 flex-1 break-words">{error}</span>
          <button
            className="shrink-0 rounded-[5px] border border-rose-200 bg-surface px-2.5 py-1 font-medium hover:bg-rose-100 disabled:opacity-50"
            onClick={onRetry}
            disabled={busy}
          >
            {t('files.retryTree')}
          </button>
        </div>
      ) : null}

      <div className="grid min-h-0 flex-1 grid-cols-[minmax(280px,0.85fr)_minmax(320px,1.15fr)] gap-4 overflow-hidden">
        <section className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-[10px] border border-line-200 bg-surface-block-50">
          <div className="flex h-11 shrink-0 items-center justify-between border-b border-line-200 px-3">
            <h2 className="text-[12px] font-semibold text-ink-800">{t('files.tree.title')}</h2>
            {snapshot ? <span className="text-[10px] text-ink-muted-400">{t('files.tree.revision', { revision: snapshot.revision })}</span> : null}
          </div>
          <div className="min-h-0 flex-1 overflow-auto py-2" data-testid="file-tree-scroll-pane">
            {loading && !snapshot ? (
              <div className="flex h-full min-h-40 items-center justify-center gap-2 text-[12px] text-ink-muted-500">
                <Loader2 size={17} className="animate-spin" />
                {t('files.tree.loading')}
              </div>
            ) : snapshot ? (
              <div role="tree" aria-label={t('files.tree.aria', { name: workspace.name })} className="min-w-max px-2">
                <FileTreeRow
                  node={snapshot.root}
                  depth={0}
                  selectedPath={selectedPath}
                  expandedPaths={expandedPaths}
                  selectionDisabled={documentSaving}
                  onToggle={toggleExpanded}
                  onSelect={onSelect}
                />
              </div>
            ) : error ? null : (
              <div className="flex h-full min-h-40 items-center justify-center text-[12px] text-ink-muted-500">
                {t('files.tree.notLoaded')}
              </div>
            )}
          </div>
        </section>

        <section className="min-h-0 min-w-0 overflow-auto rounded-lg border border-line-200 bg-surface p-4 shadow-card" data-testid="file-details-scroll-pane">
          {selectedNode && snapshot ? (
            <div className="min-w-0">
              <div className="flex min-w-0 items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600 shadow-xs">
                  {selectedNode.kind === 'directory' ? <Folder size={18} /> : <File size={18} />}
                </div>
                <div className="min-w-0 flex-1">
                  <h2 className="break-all text-[14px] font-bold text-ink-900">{selectedNode.name}</h2>
                  <p className="mt-0.5 break-all font-mono text-[10.5px] leading-4 text-ink-muted-400">{selectedNode.path}</p>
                </div>
              </div>

              <dl className="mt-4 grid grid-cols-[100px_minmax(0,1fr)] gap-x-3 gap-y-2 border-y border-line-100 py-3 text-[11.5px]">
                <dt className="text-ink-muted-400 font-medium">{t('files.meta.type')}</dt>
                <dd className="font-semibold text-ink-800">{t(selectedNode.kind === 'directory' ? 'files.meta.directory' : 'files.meta.file')}</dd>
                <dt className="text-ink-muted-400 font-medium">{t('files.meta.nodeId')}</dt>
                <dd className="break-all font-mono text-[10.5px] text-ink-muted-600">{selectedNode.id}</dd>
                <dt className="text-ink-muted-400 font-medium">{t('files.meta.parentPath')}</dt>
                <dd className="break-all font-mono text-[10.5px] text-ink-muted-600">{selectedNode.parentPath ?? t('files.meta.workspaceRoot')}</dd>
                <dt className="text-ink-muted-400 font-medium">{t('files.meta.modifiedAt')}</dt>
                <dd className="break-all text-ink-muted-600">{formatI18nDateTime(selectedNode.modifiedAt, locale)}</dd>
                <dt className="text-ink-muted-400 font-medium">{t('files.meta.size')}</dt>
                <dd className="text-ink-muted-600">{selectedNode.sizeBytes === null ? '—' : t('files.meta.sizeBytes', { size: selectedNode.sizeBytes })}</dd>
              </dl>

              <div className="mt-3.5 flex flex-wrap gap-1.5">
                {onSendToChat && selectedNode.path !== snapshot.root.path ? (() => {
                  const relativeNodePath = toWorkspaceRelativePath(snapshot.root.path, selectedNode.path) || selectedNode.name;
                  return (
                    <button
                      type="button"
                      className="nona-sky-pill-active inline-flex h-7 items-center gap-1.5 rounded-[6px] border px-2.5 text-[11.5px] font-semibold transition hover:opacity-90 disabled:opacity-50"
                      onClick={() => onSendToChat(relativeNodePath)}
                      disabled={busy}
                      aria-label={t('files.action.sendToChatAria', { path: relativeNodePath })}
                    >
                      <MessageSquarePlus size={12.5} />
                      {t('files.action.sendToChat')}
                    </button>
                  );
                })() : null}
                <button className="file-action-button" onClick={() => openForm('create-file')} disabled={busy || !createParent}>
                  <Plus size={13} />{t('files.action.createFile')}
                </button>
                <button className="file-action-button" onClick={() => openForm('create-directory')} disabled={busy || !createParent}>
                  <FolderPlus size={13} />{t('files.action.createDirectory')}
                </button>
                <button
                  className="file-action-button"
                  onClick={() => openForm('rename')}
                  disabled={busy || selectedNode.path === snapshot.root.path}
                >
                  <Pencil size={13} />{t('files.action.rename')}
                </button>
                <button
                  className="file-action-button file-action-danger"
                  onClick={() => void onDelete(selectedNode)}
                  disabled={busy || selectedNode.path === snapshot.root.path}
                >
                  {mutation === 'delete' ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
                  {t('files.action.delete')}
                </button>
              </div>

              {formMode ? (
                <form
                  className="mt-4 rounded-[8px] border border-sky-200 bg-sky-50/60 p-3"
                  aria-label={fileFormLabel(formMode, t)}
                  onSubmit={(event) => void submitForm(event)}
                >
                  <label className="block text-[11px] font-medium text-ink-700" htmlFor="file-action-name">
                    {t(formMode === 'rename' ? 'files.form.newName' : 'files.form.name')}
                  </label>
                  <input
                    id="file-action-name"
                    className="mt-1.5 h-9 w-full rounded-[6px] border border-line-300 bg-surface px-3 text-[12px] text-ink-800 outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-100"
                    value={formName}
                    onChange={(event) => setFormName(event.target.value)}
                    autoFocus
                    disabled={formSubmitting || mutation !== null}
                  />
                  <p className="mt-1.5 break-all text-[10px] text-ink-muted-500">
                    {formMode === 'rename'
                      ? selectedNode.path
                      : t('files.form.createAt', { path: createParent?.path ?? snapshot.root.path })}
                  </p>
                  <div className="mt-3 flex justify-end gap-2">
                    <button type="button" className="rounded-[6px] px-3 py-1.5 text-[11px] text-ink-muted-600 hover:bg-surface" onClick={closeForm} disabled={formSubmitting}>
                      {t('files.form.cancel')}
                    </button>
                    <button type="submit" className="rounded-[6px] bg-sky-600 px-3 py-1.5 text-[11px] font-medium text-white hover:bg-sky-700 disabled:opacity-50" disabled={busy || !formName.trim()}>
                      {t(formSubmitting || mutation === 'create' || mutation === 'rename' ? 'files.form.submitting' : 'files.form.submit')}
                    </button>
                  </div>
                </form>
              ) : null}

              {selectedNode.kind === 'file' ? (
                <WorkspaceDocumentPane
                  node={selectedNode}
                  document={document}
                  draft={documentDraft}
                  loading={documentLoading}
                  saving={documentSaving}
                  loadError={documentLoadError}
                  saveError={documentSaveError}
                  onRetry={onDocumentRetry}
                  onDraftChange={onDocumentDraftChange}
                  onSave={onDocumentSave}
                  onRevert={onDocumentRevert}
                />
              ) : (
                <div className="mt-5 rounded-[8px] border border-dashed border-line-300 bg-surface-base px-4 py-4 text-[12px] leading-5 text-ink-muted-500">
                  {selectedNode.children.length === 0
                    ? t('files.directory.emptyDescription')
                    : t('files.directory.childCount', { count: selectedNode.children.length })}
                </div>
              )}
            </div>
          ) : (
            <div className="flex min-h-60 items-center justify-center text-center text-[12px] leading-5 text-ink-muted-500">
              {t('files.detail.selectNode')}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function FileTreeRow({
  node,
  depth,
  selectedPath,
  expandedPaths,
  selectionDisabled,
  onToggle,
  onSelect,
}: {
  node: FileTreeNode;
  depth: number;
  selectedPath: string | null;
  expandedPaths: ReadonlySet<string>;
  selectionDisabled: boolean;
  onToggle: (path: string) => void;
  onSelect: (path: string) => void;
}) {
  const { t } = useI18n();
  const isDirectory = node.kind === 'directory';
  const expanded = isDirectory && (depth === 0 || expandedPaths.has(node.path));
  const selected = node.path === selectedPath;

  return (
    <div role="treeitem" aria-selected={selected} aria-expanded={isDirectory ? expanded : undefined}>
      <div
        className={[
          'flex h-8 min-w-[250px] items-center rounded-[6px] pr-2 text-[12px]',
          selected ? 'bg-sky-100 text-sky-900' : 'text-ink-700 hover:bg-surface',
        ].join(' ')}
        style={{ paddingLeft: `${8 + depth * 16}px` }}
      >
        {isDirectory && depth === 0 ? (
          <span className="flex h-7 w-7 shrink-0 items-center justify-center text-ink-muted-400" aria-hidden="true">
            <ChevronDown size={14} />
          </span>
        ) : isDirectory ? (
          <button
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[5px] text-ink-muted-500 hover:bg-surface-block-70"
            onClick={() => onToggle(node.path)}
            aria-label={t(expanded ? 'files.tree.collapse' : 'files.tree.expand', { name: node.name })}
          >
            {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </button>
        ) : (
          <span className="h-7 w-7 shrink-0" />
        )}
        <button
          className="flex min-w-0 flex-1 items-center gap-2 py-1 text-left"
          onClick={() => onSelect(node.path)}
          disabled={selectionDisabled}
          aria-label={t('files.tree.select', { name: node.name })}
          aria-pressed={selected}
          title={node.path}
        >
          {isDirectory
            ? expanded ? <FolderOpen size={15} className="shrink-0 text-orange-500" /> : <Folder size={15} className="shrink-0 text-orange-500" />
            : <File size={15} className="shrink-0 text-ink-muted-400" />}
          <span className="whitespace-nowrap">{node.name}</span>
        </button>
      </div>
      {expanded ? (
        <div role="group">
          {node.children.length === 0 ? (
            <div className="h-7 whitespace-nowrap pr-3 text-[11px] leading-7 text-ink-muted-400" style={{ paddingLeft: `${51 + depth * 16}px` }}>
              {t('files.tree.emptyDirectory')}
            </div>
          ) : node.children.map((child) => (
            <FileTreeRow
              key={child.id}
              node={child}
              depth={depth + 1}
              selectedPath={selectedPath}
              expandedPaths={expandedPaths}
              selectionDisabled={selectionDisabled}
              onToggle={onToggle}
              onSelect={onSelect}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function FilesUnavailable({ title, description }: { title: string; description: string }) {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center px-8 pb-24 text-center">
      <div className="max-w-md">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-[10px] bg-surface-raised text-ink-muted-500">
          <HardDrive size={24} />
        </div>
        <h1 className="mt-4 text-[17px] font-semibold text-ink-900">{title}</h1>
        <p className="mt-2 break-all text-[12px] leading-5 text-ink-muted-500">{description}</p>
      </div>
    </div>
  );
}

function fileFormLabel(mode: Exclude<FileFormMode, null>, t: Translate): string {
  if (mode === 'create-file') return t('files.action.createFile');
  if (mode === 'create-directory') return t('files.action.createDirectory');
  return t('files.form.renameAria');
}