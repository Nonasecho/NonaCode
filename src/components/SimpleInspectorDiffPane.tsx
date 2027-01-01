import { useState } from 'react';
import {
  Binary,
  CheckCheck,
  FolderOpen,
  Loader2,
  MessageSquarePlus,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import {
  gitChangePresentation,
  type GitFileDiff,
} from '../domain/workspaceGit';
import type { GitViewState } from '../features/git/gitViewState';
import { useI18n } from '../i18n';

type DiffLayoutMode = 'unified' | 'split';

interface SplitDiffPair {
  left: GitFileDiff['hunks'][number]['lines'][number] | null;
  right: GitFileDiff['hunks'][number]['lines'][number] | null;
}

export function SimpleInspectorDiffPane({ state }: { state: GitViewState }) {
  const { t } = useI18n();
  const [diffMode, setDiffMode] = useState<DiffLayoutMode>('unified');

  const {
    workspace,
    capabilities,
    repository,
    selectedChangeId,
    diff,
    loading,
    errors,
    actions,
  } = state;

  if (!workspace || workspace.status !== 'available') {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center p-4 text-center text-[12px] text-ink-muted-500">
        {t('git.unavailable.noWorkspace.title')}
      </div>
    );
  }

  if (loading.repository && !repository) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center text-ink-muted-400" role="status">
        <Loader2 size={16} className="animate-spin" />
      </div>
    );
  }

  if (errors.repository && !repository) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-5 text-center" role="alert">
        <p className="max-w-sm break-words text-[12px] text-rose-700">{errors.repository}</p>
        <button
          type="button"
          onClick={actions.onRetryRepository}
          className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-line-200 bg-surface px-2.5 text-[11.5px] font-medium text-ink-700 hover:bg-surface-base"
        >
          <RefreshCw size={12} />
          <span>{t('git.repository.retry')}</span>
        </button>
      </div>
    );
  }

  const changes = repository?.changes ?? [];
  if (changes.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-ink-muted-500">
        <CheckCheck size={20} className="text-emerald-500" />
        <p className="text-[12px] font-medium">{t('components.v4.cleanDiff')}</p>
      </div>
    );
  }

  const selectedChange = changes.find((item) => item.id === selectedChangeId) ?? changes[0] ?? null;
  const canDiscard = selectedChange !== null
    && (selectedChange.area === 'unstaged' || selectedChange.area === 'untracked')
    && capabilities.scm.access === 'read-write';
  const showDiffContent = selectedChange && diff && diff.changeId === selectedChange.id;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-surface">
      <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-line-200 bg-surface-canvas px-2.5 py-2 [scrollbar-width:none]">
        {changes.map((change) => {
          const active = selectedChange?.id === change.id;
          const presentation = gitChangePresentation(change.status);
          const displayPath = change.path;
          const basename = displayPath.split(/[/\\]/).pop() || displayPath;
          return (
            <button
              key={change.id}
              type="button"
              onClick={() => actions.onSelectChange(change.id)}
              title={displayPath}
              aria-pressed={active}
              className={[
                'inline-flex h-[26px] shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-[11px] transition',
                active
                  ? 'nona-sky-pill-active font-semibold'
                  : 'border-line-200 bg-surface text-ink-700 hover:border-line-300 hover:text-ink-900',
              ].join(' ')}
            >
              <span className={['font-mono text-[10px] font-bold', statusCodeClass(presentation.tone)].join(' ')}>
                {presentation.code}
              </span>
              <span className="max-w-[140px] truncate font-mono text-[11px]">{basename}</span>
              {(change.additions > 0 || change.deletions > 0) ? (
                <span className="inline-flex items-center gap-1 font-mono text-[10px]">
                  <span className="text-emerald-600">+{change.additions}</span>
                  <span className="text-rose-600">-{change.deletions}</span>
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {selectedChange ? (
        <div className="flex h-[36px] shrink-0 items-center justify-between gap-2 border-b border-line-200 bg-surface-base px-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <div className="inline-flex shrink-0 items-center rounded-[6px] border border-line-200 bg-surface p-0.5 text-[10.5px]">
              <button
                type="button"
                onClick={() => setDiffMode('unified')}
                aria-pressed={diffMode === 'unified'}
                className={[
                  'rounded-[4px] px-1.5 py-0.5 font-medium transition',
                  diffMode === 'unified'
                    ? 'nona-sky-pill-active font-semibold'
                    : 'text-ink-muted-500 hover:text-ink-900',
                ].join(' ')}
              >
                {t('git.diff.modeUnified')}
              </button>
              <button
                type="button"
                onClick={() => setDiffMode('split')}
                aria-pressed={diffMode === 'split'}
                className={[
                  'rounded-[4px] px-1.5 py-0.5 font-medium transition',
                  diffMode === 'split'
                    ? 'nona-sky-pill-active font-semibold'
                    : 'text-ink-muted-500 hover:text-ink-900',
                ].join(' ')}
              >
                {t('git.diff.modeSplit')}
              </button>
            </div>
            <span className="min-w-0 truncate font-mono text-[11px] text-ink-700" title={selectedChange.path}>
              {selectedChange.path}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => actions.onShowInFiles(selectedChange.path)}
              aria-label={t('git.showInFiles.aria', { path: selectedChange.path })}
              className="inline-flex h-[24px] items-center gap-1 rounded-[5px] border border-line-200 bg-surface px-2 text-[10.5px] font-medium text-ink-700 transition hover:border-line-300 hover:text-ink-900"
            >
              <FolderOpen size={11} />
              <span>{t('components.v4.openFileShort')}</span>
            </button>
            {actions.onSendToChat ? (
              <button
                type="button"
                onClick={() => actions.onSendToChat?.(selectedChange.path)}
                aria-label={t('git.sendToChat.aria', { path: selectedChange.path })}
                className="inline-flex h-[24px] items-center gap-1 rounded-[5px] border border-line-200 bg-surface px-2 text-[10.5px] font-medium text-ink-700 transition hover:border-sky-300 hover:text-sky-700"
              >
                <MessageSquarePlus size={11} />
                <span>{t('components.v4.quoteShort')}</span>
              </button>
            ) : null}
            {canDiscard ? (
              <button
                type="button"
                onClick={actions.onDiscardChange}
                disabled={loading.discard}
                aria-label={t('git.discard.aria', { path: selectedChange.path })}
                className="inline-flex h-[24px] items-center gap-1 rounded-[5px] border border-line-200 bg-surface px-2 text-[10.5px] font-medium text-rose-600 transition hover:border-rose-200 hover:bg-rose-50 disabled:opacity-50"
              >
                <RotateCcw size={11} />
                <span>{t('components.v4.discardShort')}</span>
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-auto bg-surface-sunken" data-testid="git-diff-scroll-pane">
        {loading.diff && !showDiffContent ? (
          <div className="flex h-40 items-center justify-center text-ink-muted-400" role="status">
            <Loader2 size={16} className="animate-spin" />
          </div>
        ) : errors.diff ? (
          <div className="flex h-40 flex-col items-center justify-center gap-2 p-4 text-center" role="alert">
            <p className="max-w-sm break-words text-[11.5px] text-rose-700">{errors.diff}</p>
            <button
              type="button"
              onClick={actions.onRetryDiff}
              className="rounded-[5px] border border-line-200 bg-surface px-2.5 py-1 text-[11px] font-medium text-ink-700 hover:bg-surface-base"
            >
              {t('git.diff.retry')}
            </button>
          </div>
        ) : !showDiffContent ? (
          <div className="flex h-40 items-center justify-center text-[11.5px] text-ink-muted-400">
            {t('components.v4.noDiffLines')}
          </div>
        ) : diff.binary || diff.truncated ? (
          <div className="flex h-48 flex-col items-center justify-center gap-2 p-6 text-center text-ink-muted-500">
            <Binary size={22} className="text-ink-muted-400" />
            <p className="text-[12px] font-medium text-ink-800">
              {diff.binary ? t('git.diff.binaryTitle') : t('git.diff.truncatedTitle')}
            </p>
            <p className="max-w-sm break-words text-[11px]">
              {diff.truncated ? t('git.diff.truncatedMessage') : diff.message}
            </p>
          </div>
        ) : diff.hunks.length === 0 ? (
          <div className="flex h-40 items-center justify-center text-[11.5px] text-ink-muted-500">
            {t('components.v4.noDiffLines')}
          </div>
        ) : diffMode === 'split' ? (
          <table
            className="w-max min-w-full table-fixed border-collapse font-mono text-[11px] leading-5"
            aria-label={t('git.diff.splitTableAria', { path: diff.path })}
          >
            <tbody>
              {diff.hunks.flatMap((hunk, hunkIndex) => {
                const pairs = buildSplitHunkPairs(hunk.lines);
                return [
                  <tr
                    key={`hunk:${hunkIndex}`}
                    className="group border-y border-sky-100 bg-sky-50 text-sky-700"
                  >
                    <td colSpan={4} className="px-3 py-1">
                      <div className="flex items-center justify-between gap-3">
                        <span className="whitespace-pre">{hunk.header}</span>
                        {actions.onSendToChat ? (
                          <button
                            type="button"
                            onClick={() => actions.onSendToChat?.(diff.path, hunk.header)}
                            aria-label={t('git.sendToChat.hunkAria', { path: diff.path })}
                            className="inline-flex items-center gap-1 rounded border border-sky-300/70 bg-surface px-1.5 py-0.5 font-sans text-[10px] font-medium text-sky-700 opacity-0 transition focus:opacity-100 group-hover:opacity-100"
                          >
                            <MessageSquarePlus size={10} />
                            <span>{t('git.sendToChat.hunkLabel')}</span>
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>,
                  ...pairs.map((pair, pairIndex) => (
                    <tr key={`pair:${hunkIndex}:${pairIndex}`} className="border-b border-line-100/60">
                      <td className="w-10 select-none border-r border-line-100 px-1.5 text-right text-[10px] text-ink-muted-400">
                        {pair.left?.oldLine ?? ''}
                      </td>
                      <td
                        className={[
                          'w-1/2 whitespace-pre border-r border-line-200 px-2 text-[11px]',
                          pair.left ? diffLineClass(pair.left.kind) : 'bg-surface-raised/40',
                        ].join(' ')}
                      >
                        {pair.left ? `${diffLinePrefix(pair.left.kind)} ${pair.left.text || ' '}` : ' '}
                      </td>
                      <td className="w-10 select-none border-r border-line-100 px-1.5 text-right text-[10px] text-ink-muted-400">
                        {pair.right?.newLine ?? ''}
                      </td>
                      <td
                        className={[
                          'w-1/2 whitespace-pre px-2 text-[11px]',
                          pair.right ? diffLineClass(pair.right.kind) : 'bg-surface-raised/40',
                        ].join(' ')}
                      >
                        {pair.right ? `${diffLinePrefix(pair.right.kind)} ${pair.right.text || ' '}` : ' '}
                      </td>
                    </tr>
                  )),
                ];
              })}
            </tbody>
          </table>
        ) : (
          <table
            className="w-max min-w-full border-collapse font-mono text-[11px] leading-5"
            aria-label={t('git.diff.tableAria', { path: diff.path })}
          >
            <tbody>
              {diff.hunks.flatMap((hunk, hunkIndex) => [
                <tr
                  key={`hunk:${hunkIndex}`}
                  className="group border-y border-sky-100 bg-sky-50 text-sky-700"
                >
                  <td colSpan={4} className="px-3 py-1">
                    <div className="flex items-center justify-between gap-3">
                      <span className="whitespace-pre">{hunk.header}</span>
                      {actions.onSendToChat ? (
                        <button
                          type="button"
                          onClick={() => actions.onSendToChat?.(diff.path, hunk.header)}
                          aria-label={t('git.sendToChat.hunkAria', { path: diff.path })}
                          className="inline-flex items-center gap-1 rounded border border-sky-300/70 bg-surface px-1.5 py-0.5 font-sans text-[10px] font-medium text-sky-700 opacity-0 transition focus:opacity-100 group-hover:opacity-100"
                        >
                          <MessageSquarePlus size={10} />
                          <span>{t('git.sendToChat.hunkLabel')}</span>
                        </button>
                      ) : null}
                    </div>
                  </td>
                </tr>,
                ...hunk.lines.map((line, lineIndex) => (
                  <tr key={`line:${hunkIndex}:${lineIndex}`} className={diffLineClass(line.kind)}>
                    <td className="w-11 select-none border-r border-line-100 px-2 text-right font-mono text-[10.5px] text-ink-muted-400">
                      {line.oldLine ?? ''}
                    </td>
                    <td className="w-11 select-none border-r border-line-100 px-2 text-right font-mono text-[10.5px] text-ink-muted-400">
                      {line.newLine ?? ''}
                    </td>
                    <td className="w-6 select-none px-1 text-center font-mono text-[11px] font-bold text-ink-muted-400">
                      {diffLinePrefix(line.kind)}
                    </td>
                    <td className="whitespace-pre pr-6 font-mono text-[11.5px]">{line.text || ' '}</td>
                  </tr>
                )),
              ])}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function buildSplitHunkPairs(
  lines: readonly GitFileDiff['hunks'][number]['lines'][number][],
): SplitDiffPair[] {
  const pairs: SplitDiffPair[] = [];
  let index = 0;
  while (index < lines.length) {
    const current = lines[index];
    if (current.kind === 'context') {
      pairs.push({ left: current, right: current });
      index += 1;
      continue;
    }
    const deletions: GitFileDiff['hunks'][number]['lines'][number][] = [];
    const additions: GitFileDiff['hunks'][number]['lines'][number][] = [];
    while (index < lines.length && lines[index].kind === 'deletion') {
      deletions.push(lines[index]);
      index += 1;
    }
    while (index < lines.length && lines[index].kind === 'addition') {
      additions.push(lines[index]);
      index += 1;
    }
    const span = Math.max(deletions.length, additions.length);
    for (let offset = 0; offset < span; offset += 1) {
      pairs.push({
        left: deletions[offset] ?? null,
        right: additions[offset] ?? null,
      });
    }
  }
  return pairs;
}

function statusCodeClass(tone: ReturnType<typeof gitChangePresentation>['tone']): string {
  if (tone === 'emerald') return 'text-emerald-600';
  if (tone === 'sky') return 'text-sky-600';
  if (tone === 'amber') return 'text-amber-600';
  if (tone === 'rose') return 'text-rose-600';
  if (tone === 'violet') return 'text-violet-600';
  return 'text-ink-muted-500';
}

function diffLineClass(kind: 'context' | 'addition' | 'deletion'): string {
  if (kind === 'addition') return 'bg-emerald-50/80 text-emerald-950';
  if (kind === 'deletion') return 'bg-rose-50/80 text-rose-950';
  return 'text-ink-700';
}

function diffLinePrefix(kind: 'context' | 'addition' | 'deletion'): string {
  if (kind === 'addition') return '+';
  if (kind === 'deletion') return '-';
  return ' ';
}
