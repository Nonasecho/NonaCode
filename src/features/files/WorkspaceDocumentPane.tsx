import { useEffect, useRef, useState, type UIEvent } from 'react';
import { AlertCircle, FileQuestion, ImageOff, Loader2, RotateCcw, Save } from 'lucide-react';
import type { FileTreeNode } from '../../domain/fileTree';
import type { WorkspaceDocument } from '../../domain/workspaceDocument';
import { StrictMarkdownContent } from '../../shared/markdown/MarkdownContent';
import { useI18n } from '../../i18n';

const MAX_VISIBLE_LINE_NUMBERS = 1_000;

export interface WorkspaceDocumentPaneProps {
  node: FileTreeNode;
  document: WorkspaceDocument | null;
  draft: string | null;
  loading: boolean;
  saving: boolean;
  loadError: string | null;
  saveError: string | null;
  onRetry: () => void;
  onDraftChange: (content: string) => void;
  onSave: () => void;
  onRevert: () => void;
}

export function WorkspaceDocumentPane({
  node,
  document,
  draft,
  loading,
  saving,
  loadError,
  saveError,
  onRetry,
  onDraftChange,
  onSave,
  onRevert,
}: WorkspaceDocumentPaneProps) {
  const { t } = useI18n();
  const [markdownMode, setMarkdownMode] = useState<'edit' | 'preview'>('preview');
  const [imageFailed, setImageFailed] = useState(false);
  const editableDraft = draft ?? document?.content ?? '';
  const dirty = Boolean(document?.editable && editableDraft !== document.content);

  useEffect(() => {
    setMarkdownMode('preview');
    setImageFailed(false);
  }, [document?.nodeId, document?.revision]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        document?.editable
        && dirty
        && !saving
        && (event.ctrlKey || event.metaKey)
        && event.key.toLocaleLowerCase() === 's'
      ) {
        event.preventDefault();
        onSave();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [dirty, document?.editable, onSave, saving]);

  if (loading && !document) {
    return (
      <div className="mt-5 flex min-h-52 items-center justify-center gap-2 rounded-[8px] border border-line-200 bg-surface-base text-[12px] text-ink-muted-500" role="status">
        <Loader2 size={16} className="animate-spin" />
        {t('files.document.loading')}
      </div>
    );
  }

  if (loadError && !document) {
    return (
      <div className="mt-5 rounded-[8px] border border-rose-200 bg-rose-50 p-4 text-[12px] text-rose-700" role="alert">
        <div className="flex items-start gap-2">
          <AlertCircle size={16} className="mt-0.5 shrink-0" />
          <span className="min-w-0 flex-1 break-words">{loadError}</span>
        </div>
        <button
          type="button"
          className="mt-3 rounded-[6px] border border-rose-200 bg-surface px-3 py-1.5 font-medium hover:bg-rose-100"
          onClick={onRetry}
        >
          {t('files.document.retry')}
        </button>
      </div>
    );
  }

  if (!document) {
    return (
      <div className="mt-5 rounded-[8px] border border-dashed border-line-300 bg-surface-base px-4 py-5 text-[12px] text-ink-muted-500">
        {t('files.document.notLoaded')}
      </div>
    );
  }

  if (document.nodeId !== node.id || document.path !== node.path) {
    return (
      <div className="mt-5 rounded-[8px] border border-amber-200 bg-amber-50 px-4 py-5 text-[12px] text-amber-700" role="alert">
        {t('files.document.mismatch')}
      </div>
    );
  }

  if (document.kind === 'image') {
    return (
      <div className="mt-5 min-w-0 overflow-hidden rounded-[8px] border border-line-200 bg-surface-base">
        <div className="border-b border-line-200 bg-surface px-3 py-2 text-[11px] text-ink-muted-500">
          {t('files.document.readonlyImage', {
            mimeType: document.mimeType,
            width: document.image?.width ?? 0,
            height: document.image?.height ?? 0,
          })}
        </div>
        {document.image && !imageFailed ? (
          <div className="flex min-h-52 items-center justify-center overflow-auto p-4">
            <img
              src={document.image.src}
              alt={document.image.alt}
              className="block max-h-[520px] max-w-full rounded-[7px] border border-line-200 object-contain shadow-sm"
              onError={() => setImageFailed(true)}
            />
          </div>
        ) : (
          <div className="flex min-h-52 items-center justify-center gap-2 p-4 text-[12px] text-ink-muted-500" role="img" aria-label={document.image?.alt ?? node.name}>
            <ImageOff size={18} />
            {t('files.document.imageFailed')}
          </div>
        )}
      </div>
    );
  }

  if (document.kind === 'unsupported') {
    return (
      <div className="mt-5 flex min-h-40 items-center gap-3 rounded-[8px] border border-dashed border-line-300 bg-surface-base p-4 text-[12px] text-ink-muted-600">
        <FileQuestion size={20} className="shrink-0 text-ink-muted-400" />
        <div>
          <p className="font-medium text-ink-700">{t('files.document.unsupported')}</p>
          <p className="mt-1 break-all text-[11px] text-ink-muted-500">{t('files.document.readonlyMeta', { mimeType: document.mimeType, size: document.sizeBytes })}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="mt-4 min-w-0 overflow-hidden rounded-lg border border-line-200 bg-surface shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-200 bg-surface-base px-3 py-2">
        <div className="flex min-w-0 items-center gap-2 text-[11px]">
          <span className="rounded border border-line-200 bg-surface px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink-700">
            {document.language ?? document.kind}
          </span>
          <span className={dirty ? 'font-semibold text-amber-600' : 'text-emerald-600 font-medium'}>
            {t(dirty ? 'files.document.dirty' : 'files.document.saved')}
          </span>
          {saving ? <span className="inline-flex items-center gap-1 text-blue-600"><Loader2 size={12} className="animate-spin" />{t('files.document.saving')}</span> : null}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            className="inline-flex h-7 items-center gap-1 rounded-md border border-line-200 bg-surface px-2.5 text-[11px] font-medium text-ink-700 hover:bg-surface-base disabled:cursor-not-allowed disabled:opacity-50"
            onClick={onRevert}
            disabled={!dirty || saving}
            aria-label={t('files.document.revertAria')}
          >
            <RotateCcw size={12} />{t('files.document.revert')}
          </button>
          <button
            type="button"
            className="inline-flex h-7 items-center gap-1 rounded-md bg-blue-600 px-2.5 text-[11px] font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 shadow-xs"
            onClick={onSave}
            disabled={!dirty || saving}
            aria-label={t('files.document.saveAria')}
          >
            <Save size={12} />{t('files.document.save')}
          </button>
        </div>
      </div>

      {saveError ? (
        <div className="border-b border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700" role="alert">
          {saveError}
        </div>
      ) : null}

      {document.kind === 'markdown' ? (
        <>
          <div className="flex items-center gap-1 border-b border-line-200 px-3 py-2" role="group" aria-label={t('files.document.markdownMode')}>
            <button
              type="button"
              className={markdownMode === 'edit' ? 'document-mode-button document-mode-active' : 'document-mode-button'}
              onClick={() => setMarkdownMode('edit')}
              aria-pressed={markdownMode === 'edit'}
            >
              {t('files.document.edit')}
            </button>
            <button
              type="button"
              className={markdownMode === 'preview' ? 'document-mode-button document-mode-active' : 'document-mode-button'}
              onClick={() => setMarkdownMode('preview')}
              aria-pressed={markdownMode === 'preview'}
            >
              {t('files.document.preview')}
            </button>
          </div>
          {markdownMode === 'preview' ? (
            <div className="max-h-[520px] min-h-52 overflow-auto p-4" data-testid="markdown-preview-scroll-pane">
              <StrictMarkdownContent content={editableDraft} />
            </div>
          ) : (
            <DocumentTextarea
              name={node.name}
              value={editableDraft}
              disabled={saving}
              onChange={onDraftChange}
              code={false}
            />
          )}
        </>
      ) : (
        <DocumentTextarea
          name={node.name}
          value={editableDraft}
          disabled={saving}
          onChange={onDraftChange}
          code={document.kind === 'code'}
        />
      )}
    </div>
  );
}

function DocumentTextarea({
  name,
  value,
  disabled,
  onChange,
  code,
}: {
  name: string;
  value: string;
  disabled: boolean;
  onChange: (content: string) => void;
  code: boolean;
}) {
  const { t } = useI18n();
  const gutterRef = useRef<HTMLDivElement>(null);
  const lineCount = Math.max(1, value.split('\n').length);
  const visibleLineCount = Math.min(lineCount, MAX_VISIBLE_LINE_NUMBERS);
  const lineNumbers = Array.from({ length: visibleLineCount }, (_, index) => index + 1);

  const synchronizeGutter = (event: UIEvent<HTMLTextAreaElement>) => {
    if (gutterRef.current) gutterRef.current.scrollTop = event.currentTarget.scrollTop;
  };

  return (
    <div className="relative min-h-52 max-h-[520px] min-w-0 overflow-hidden bg-surface">
      {value.length === 0 ? (
        <span className={`pointer-events-none absolute top-3 z-10 text-[11px] text-ink-muted-400 ${code ? 'left-16' : 'left-4'}`}>
          {t('files.document.empty')}
        </span>
      ) : null}
      <div className="flex min-h-52 max-h-[520px] min-w-0">
        {code ? (
          <div
            ref={gutterRef}
            data-testid="code-line-gutter"
            className="max-h-[520px] w-12 shrink-0 overflow-hidden border-r border-line-200 bg-surface-base py-3 pr-2 text-right font-mono text-[11px] leading-5 text-ink-muted-400"
            aria-hidden="true"
          >
            {lineNumbers.map((line) => <div key={line}>{line}</div>)}
            {lineCount > MAX_VISIBLE_LINE_NUMBERS ? <div>…</div> : null}
          </div>
        ) : null}
        <textarea
          className={code
            ? 'min-h-52 max-h-[520px] min-w-0 flex-1 resize-y overflow-auto whitespace-pre p-3 font-mono text-[12px] leading-5 text-ink-800 outline-none'
            : 'min-h-52 max-h-[520px] min-w-0 flex-1 resize-y overflow-auto p-3 text-[13px] leading-6 text-ink-800 outline-none'}
          aria-label={t('files.document.editAria', { name })}
          value={value}
          disabled={disabled}
          spellCheck={!code}
          wrap={code ? 'off' : 'soft'}
          onScroll={code ? synchronizeGutter : undefined}
          onChange={(event) => onChange(event.target.value)}
        />
      </div>
    </div>
  );
}
