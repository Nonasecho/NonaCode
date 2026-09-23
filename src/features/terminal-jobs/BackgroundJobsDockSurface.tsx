import { useEffect, useMemo, useState } from 'react';
import { CircleStop, ListChecks, Play, RefreshCw } from 'lucide-react';
import type { Workspace } from '../../domain/workspace';
import {
  TERMINAL_COMMAND_MAX_LENGTH,
  backgroundJobIsRunning,
  type BackgroundJobStatus,
  type ProcessOutputKind,
} from '../../domain/terminalJobs';
import type { TerminalJobsState } from './useTerminalJobsState';
import { formatI18nDateTime, useI18n, type Translate } from '../../i18n';

export function BackgroundJobsDockSurface({
  workspace,
  state,
}: {
  workspace: Workspace | null;
  state: TerminalJobsState;
}) {
  const { t, locale } = useI18n();
  const [draft, setDraft] = useState('');
  const [draftError, setDraftError] = useState<string | null>(null);
  const available = Boolean(state.workspacePath && workspace?.status === 'available');
  const selectedJob = useMemo(
    () => state.jobsSnapshot?.jobs.find((job) => job.id === state.selectedBackgroundJobId) ?? null,
    [state.jobsSnapshot, state.selectedBackgroundJobId],
  );
  const canMutate = Boolean(
    available
    && state.jobsSnapshot
    && !state.jobsLoading
    && state.jobsMutationPending === null,
  );
  const selectedJobRunning = selectedJob ? backgroundJobIsRunning(selectedJob) : false;

  async function startJob() {
    const command = draft.trim();
    if (!command) {
      setDraftError(t('dock.validation.nonEmpty'));
      return;
    }
    setDraftError(null);
    const accepted = await state.startBackgroundJob(command);
    if (accepted) setDraft('');
  }

  useEffect(() => {
    setDraft('');
    setDraftError(null);
  }, [state.workspacePath]);

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      <header className="flex min-h-14 shrink-0 items-center justify-between gap-3 border-b border-line-100 px-4 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <ListChecks size={17} className="shrink-0 text-ink-muted-600" />
          <div className="min-w-0">
            <h2 className="truncate text-[14px] font-semibold text-ink-900">{t('dock.jobs.title')}</h2>
            <p className="truncate text-[10px] text-ink-muted-500">{t('dock.jobs.description')}</p>
          </div>
        </div>
        <button
          type="button"
          className="icon-button shrink-0"
          aria-label={t('dock.jobs.refresh')}
          title={t('dock.jobs.refresh')}
          disabled={!available || state.jobsLoading || state.jobsMutationPending !== null}
          onClick={() => void state.refreshJobs()}
        >
          <RefreshCw size={16} className={state.jobsLoading ? 'animate-spin' : undefined} />
        </button>
      </header>

      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto px-4 py-3">
        {!available ? (
          <div className="rounded-[8px] border border-amber-200 bg-amber-50 px-3 py-3 text-[12px] text-amber-800" role="status">
            {t('dock.jobs.unavailable')}
          </div>
        ) : null}

        {available ? (
          <form
            className="mb-3 flex min-w-0 items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void startJob();
            }}
          >
            <label className="min-w-0 flex-1 text-[10px] text-ink-muted-500">
              {t('dock.jobs.command')}
              <input
                value={draft}
                maxLength={TERMINAL_COMMAND_MAX_LENGTH}
                disabled={!canMutate}
                onChange={(event) => {
                  setDraft(event.target.value);
                  setDraftError(null);
                }}
                className="mt-1 h-9 w-full min-w-0 rounded-[6px] border border-line-200 bg-surface px-2 font-mono text-[11px] text-ink-800 outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-100 disabled:bg-surface-base disabled:text-ink-muted-400"
                placeholder={t('dock.jobs.commandPlaceholder')}
              />
            </label>
            <button
              type="submit"
              className="icon-button h-9 w-9 shrink-0"
              aria-label={t('dock.jobs.start')}
              title={t('dock.jobs.start')}
              disabled={!canMutate}
            >
              <Play size={15} />
            </button>
          </form>
        ) : null}
        {draftError ? <p className="mb-3 text-[11px] text-rose-600" role="alert">{draftError}</p> : null}

        {available && state.jobsError ? (
          <div className="mb-3 flex items-center justify-between gap-3 rounded-[8px] border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-700" role="alert">
            <span className="min-w-0 break-words">{state.jobsError}</span>
            <button type="button" className="text-[11px] font-semibold underline" onClick={() => void state.refreshJobs()}>
              {t('dock.retry')}
            </button>
          </div>
        ) : null}

        {available && state.jobsMutationError ? (
          <div className="mb-3 flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-[8px] border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700" role="alert">
            <span className="min-w-0 break-words">{state.jobsMutationError}</span>
            {draft.trim() ? (
              <button type="button" className="shrink-0 font-semibold underline" onClick={() => void startJob()}>
                {t('dock.jobs.resubmit')}
              </button>
            ) : null}
          </div>
        ) : null}

        {available && state.jobsLoading && !state.jobsSnapshot ? (
          <div className="flex min-h-32 items-center justify-center text-[12px] text-ink-muted-500" role="status">
            {t('dock.jobs.loading')}
          </div>
        ) : null}

        {available && !state.jobsLoading && state.jobsSnapshot?.jobs.length === 0 ? (
          <div className="flex min-h-44 flex-col items-center justify-center gap-2 text-center text-ink-muted-500">
            <ListChecks size={24} className="text-ink-faint" />
            <p className="text-[12px]">{t('dock.jobs.empty')}</p>
          </div>
        ) : null}

        {available && state.jobsSnapshot && state.jobsSnapshot.jobs.length > 0 ? (
          <div className="grid min-h-0 min-w-0 gap-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[11px] font-semibold text-ink-muted-600">{t('dock.jobs.task')}</h3>
              <span className="text-[10px] text-ink-muted-400">{t('dock.jobs.running', { count: state.runningJobCount })}</span>
            </div>
            <div className="max-h-44 min-w-0 space-y-1 overflow-y-auto" role="listbox" aria-label={t('dock.jobs.list')}>
              {state.jobsSnapshot.jobs.map((job) => (
                <button
                  key={job.id}
                  type="button"
                  role="option"
                  aria-selected={job.id === state.selectedBackgroundJobId}
                  className={[
                    'flex w-full min-w-0 items-center justify-between gap-2 rounded-[7px] border px-2.5 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-sky-300',
                    job.id === state.selectedBackgroundJobId
                      ? 'border-line-300 bg-surface-raised'
                      : 'border-line-200 bg-surface hover:bg-surface-base',
                  ].join(' ')}
                  onClick={() => state.selectBackgroundJob(job.id)}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-mono text-[11px] text-ink-700" title={job.command}>{job.command}</span>
                    <span className="block truncate text-[9px] text-ink-muted-400" title={job.id}>{job.id}</span>
                  </span>
                  <JobStatus status={job.status} t={t} />
                </button>
              ))}
            </div>

            {selectedJob ? (
              <section className="min-w-0 border-t border-line-100 pt-3" aria-label={t('dock.jobs.details')}>
                <div className="flex min-w-0 items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-[12px] font-semibold text-ink-800">{t('dock.jobs.detailTitle')}</h3>
                    <p className="mt-1 break-all font-mono text-[11px] text-ink-muted-600">{selectedJob.command}</p>
                  </div>
                  {selectedJobRunning ? (
                    <button
                      type="button"
                      className="icon-button shrink-0 text-rose-600"
                      aria-label={t('dock.jobs.stop')}
                      title={t('dock.jobs.stop')}
                      disabled={!canMutate}
                      onClick={() => void state.stopBackgroundJob(selectedJob.id)}
                    >
                      <CircleStop size={17} />
                    </button>
                  ) : null}
                </div>
                <dl className="mt-3 grid min-w-0 grid-cols-2 gap-x-3 gap-y-2 text-[10px]">
                  <div className="min-w-0">
                    <dt className="text-ink-muted-400">{t('dock.jobs.status')}</dt>
                    <dd className="mt-0.5 truncate text-ink-700">{localizedJobStatus(selectedJob.status, t)}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-ink-muted-400">{t('dock.jobs.exitCode')}</dt>
                    <dd className="mt-0.5 truncate text-ink-700">{selectedJob.exitCode ?? '—'}</dd>
                  </div>
                  <div className="col-span-2 min-w-0">
                    <dt className="text-ink-muted-400">{t('dock.jobs.startedAt')}</dt>
                    <dd className="mt-0.5 break-all text-ink-700">{formatI18nDateTime(selectedJob.createdAt, locale)}</dd>
                  </div>
                </dl>
                <div
                  className="mt-3 min-h-32 max-h-[30vh] min-w-0 overflow-auto rounded-[8px] border border-line-200 bg-surface-base p-2 font-mono text-[10px] leading-5 text-ink-700"
                  aria-live="polite"
                  aria-label={t('dock.jobs.logs')}
                >
                  {selectedJob.logs.map((line) => (
                    <div key={`${line.sequence}-${line.kind}`} className="flex min-w-0 gap-2">
                      <span className="w-9 shrink-0 select-none text-[9px] text-ink-muted-400">
                        {localizedOutputKind(line.kind, t)}
                      </span>
                      <span className="min-w-0 break-words whitespace-pre-wrap">{line.text}</span>
                    </div>
                  ))}
                </div>
              </section>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function JobStatus({ status, t }: { status: BackgroundJobStatus; t: Translate }) {
  const tone = {
    running: 'bg-sky-50 text-sky-700',
    succeeded: 'bg-emerald-50 text-emerald-700',
    failed: 'bg-rose-50 text-rose-700',
    stopped: 'bg-surface-raised text-ink-muted-600',
  }[status];
  return (
    <span className={`shrink-0 rounded-full px-2 py-1 text-[9px] font-semibold ${tone}`}>
      {localizedJobStatus(status, t)}
    </span>
  );
}

function localizedJobStatus(status: BackgroundJobStatus, t: Translate): string {
  return t(`dock.status.${status}`);
}

function localizedOutputKind(kind: ProcessOutputKind, t: Translate): string {
  switch (kind) {
    case 'system': return t('dock.output.system');
    case 'input': return t('dock.output.input');
    case 'stdout': return t('dock.output.output');
    case 'stderr': return t('dock.output.diagnostic');
    default: return kind;
  }
}
