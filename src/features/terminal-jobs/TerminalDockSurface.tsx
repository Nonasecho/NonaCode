import { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  CircleStop,
  Plus,
  RefreshCw,
  Send,
  Terminal as TerminalIcon,
  X,
} from 'lucide-react';
import type { Workspace } from '../../domain/workspace';
import {
  TERMINAL_COLUMNS_MAX,
  TERMINAL_COLUMNS_MIN,
  TERMINAL_COMMAND_MAX_LENGTH,
  TERMINAL_ROWS_MAX,
  TERMINAL_ROWS_MIN,
  processOutputKindLabel,
  terminalSessionIsRunning,
  terminalSessionStatusLabel,
} from '../../domain/terminalJobs';
import type { TerminalJobsState } from './useTerminalJobsState';

export function TerminalDockSurface({
  workspace,
  state,
}: {
  workspace: Workspace | null;
  state: TerminalJobsState;
}) {
  const [draft, setDraft] = useState('');
  const [draftError, setDraftError] = useState<string | null>(null);
  const [columns, setColumns] = useState('100');
  const [rows, setRows] = useState('28');
  const available = Boolean(state.workspacePath && workspace?.status === 'available');
  const selectedSession = useMemo(
    () => state.terminalSnapshot?.sessions.find(
      (session) => session.id === state.selectedTerminalSessionId,
    ) ?? null,
    [state.selectedTerminalSessionId, state.terminalSnapshot],
  );

  useEffect(() => {
    if (!selectedSession) return;
    setColumns(String(selectedSession.columns));
    setRows(String(selectedSession.rows));
  }, [selectedSession]);

  useEffect(() => {
    setDraft('');
    setDraftError(null);
  }, [state.workspacePath]);

  async function submitDraft() {
    const input = draft.trim();
    if (!input) {
      setDraftError('请输入非空内容');
      return;
    }
    setDraftError(null);
    const accepted = await state.submitTerminalInput(selectedSession?.id ?? '', input);
    if (accepted) setDraft('');
  }

  async function resize() {
    if (!selectedSession) return;
    const nextColumns = Number(columns);
    const nextRows = Number(rows);
    if (!Number.isInteger(nextColumns) || !Number.isInteger(nextRows)) {
      setDraftError('行列必须是整数');
      return;
    }
    setDraftError(null);
    await state.resizeTerminalSession(selectedSession.id, nextColumns, nextRows);
  }

  const canCreate = Boolean(
    available
    && state.terminalSnapshot
    && !state.terminalLoading
    && state.terminalMutationPending === null,
  );
  const canMutate = canCreate && Boolean(selectedSession);
  const selectedSessionRunning = selectedSession ? terminalSessionIsRunning(selectedSession) : false;

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      <header className="flex min-h-14 shrink-0 items-center justify-between gap-3 border-b border-slate-100 px-4 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <TerminalIcon size={17} className="shrink-0 text-slate-600" />
          <div className="min-w-0">
            <h2 className="truncate text-[14px] font-semibold text-slate-900">Terminal</h2>
            <p className="truncate text-[10px] text-slate-500">Mock · session-only · no host execution</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            className="icon-button"
            aria-label="刷新 Terminal 会话"
            title="刷新 Terminal 会话"
            disabled={!available || state.terminalLoading || state.terminalMutationPending !== null}
            onClick={() => void state.refreshTerminal()}
          >
            <RefreshCw size={16} className={state.terminalLoading ? 'animate-spin' : undefined} />
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label="新建 Terminal 会话"
            title="新建 Terminal 会话"
            disabled={!canCreate}
            onClick={() => void state.createTerminalSession()}
          >
            <Plus size={17} />
          </button>
        </div>
      </header>

      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto px-4 py-3">
        {!available ? (
          <div className="rounded-[8px] border border-amber-200 bg-amber-50 px-3 py-3 text-[12px] text-amber-800" role="status">
            当前工作空间不可用，Terminal 仅在可用工作空间中提供会话内 Mock 状态。
          </div>
        ) : null}

        {available && state.terminalError ? (
          <div className="mb-3 flex items-center justify-between gap-3 rounded-[8px] border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-700" role="alert">
            <span className="min-w-0 break-words">{state.terminalError}</span>
            <button type="button" className="text-[11px] font-semibold underline" onClick={() => void state.refreshTerminal()}>
              重试
            </button>
          </div>
        ) : null}

        {available && state.terminalLoading && !state.terminalSnapshot ? (
          <div className="flex min-h-32 items-center justify-center text-[12px] text-slate-500" role="status">
            正在加载 Terminal 会话…
          </div>
        ) : null}

        {available && !state.terminalLoading && state.terminalSnapshot?.sessions.length === 0 ? (
          <div className="flex min-h-44 flex-col items-center justify-center gap-3 text-center text-slate-500">
            <TerminalIcon size={24} className="text-slate-300" />
            <p className="text-[12px]">还没有会话</p>
            <button
              type="button"
              className="file-action-button"
              disabled={!canCreate}
              onClick={() => void state.createTerminalSession()}
            >
              <Plus size={14} />
              新建会话
            </button>
          </div>
        ) : null}

        {available && state.terminalSnapshot && state.terminalSnapshot.sessions.length > 0 ? (
          <div className="flex min-h-0 min-w-0 flex-col gap-3">
            <div className="flex min-w-0 gap-1 overflow-x-auto pb-1" role="listbox" aria-label="Terminal 会话">
              {state.terminalSnapshot.sessions.map((session) => (
                <div
                  key={session.id}
                  className={[
                    'flex min-w-0 shrink-0 items-center rounded-[7px] border',
                    session.id === state.selectedTerminalSessionId
                      ? 'border-slate-300 bg-slate-100'
                      : 'border-slate-200 bg-white',
                  ].join(' ')}
                >
                  <button
                    type="button"
                    role="option"
                    aria-selected={session.id === state.selectedTerminalSessionId}
                    className="min-w-0 max-w-32 truncate px-2 py-1.5 text-left text-[11px] font-medium text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
                    onClick={() => state.selectTerminalSession(session.id)}
                  >
                    <span className="block truncate">{session.label}</span>
                    <span className="block text-[9px] text-slate-400">{terminalSessionStatusLabel(session.status)}</span>
                  </button>
                  <button
                    type="button"
                    className="mr-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] text-slate-400 hover:bg-white hover:text-slate-800"
                    aria-label={`关闭${session.label}`}
                    title={`关闭${session.label}`}
                    disabled={!canCreate}
                    onClick={() => void state.closeTerminalSession(session.id)}
                  >
                    <X size={12} />
                  </button>
                </div>
              ))}
            </div>

            {selectedSession ? (
              <section className="flex min-h-0 min-w-0 flex-col gap-3" aria-label={`${selectedSession.label} 详情`}>
                <div className="flex min-w-0 items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="truncate text-[13px] font-semibold text-slate-800">{selectedSession.label}</h3>
                    <p className="truncate text-[10px] text-slate-500" title={selectedSession.id}>
                      {terminalSessionStatusLabel(selectedSession.status)} · {selectedSession.columns}×{selectedSession.rows}
                    </p>
                  </div>
                  {selectedSessionRunning ? (
                    <button
                      type="button"
                      className="icon-button shrink-0 text-rose-600"
                      aria-label="停止 Terminal 会话"
                      title="停止 Terminal 会话"
                      disabled={!canMutate}
                      onClick={() => void state.stopTerminalSession(selectedSession.id)}
                    >
                      <CircleStop size={17} />
                    </button>
                  ) : null}
                </div>

                <div className="grid grid-cols-2 gap-2 rounded-[8px] border border-slate-200 bg-slate-50/70 p-2">
                  <label className="min-w-0 text-[10px] text-slate-500">
                    列
                    <span className="mt-1 flex items-center gap-1">
                      <input
                        type="number"
                        min={TERMINAL_COLUMNS_MIN}
                        max={TERMINAL_COLUMNS_MAX}
                        value={columns}
                        aria-label="Terminal 列数"
                        disabled={!canMutate || !selectedSessionRunning}
                        onChange={(event) => setColumns(event.target.value)}
                        className="h-8 min-w-0 flex-1 rounded-[6px] border border-slate-200 bg-white px-2 text-[11px] text-slate-800 outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-100 disabled:bg-slate-50 disabled:text-slate-400"
                      />
                      <ChevronUp size={13} className="text-slate-400" />
                    </span>
                  </label>
                  <label className="min-w-0 text-[10px] text-slate-500">
                    行
                    <span className="mt-1 flex items-center gap-1">
                      <input
                        type="number"
                        min={TERMINAL_ROWS_MIN}
                        max={TERMINAL_ROWS_MAX}
                        value={rows}
                        aria-label="Terminal 行数"
                        disabled={!canMutate || !selectedSessionRunning}
                        onChange={(event) => setRows(event.target.value)}
                        className="h-8 min-w-0 flex-1 rounded-[6px] border border-slate-200 bg-white px-2 text-[11px] text-slate-800 outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-100 disabled:bg-slate-50 disabled:text-slate-400"
                      />
                      <ChevronDown size={13} className="text-slate-400" />
                    </span>
                  </label>
                  <button
                    type="button"
                    className="file-action-button col-span-2 justify-center"
                    disabled={!canMutate || !selectedSessionRunning}
                    onClick={() => void resize()}
                  >
                    调整尺寸
                  </button>
                </div>

                <div
                  className="min-h-44 max-h-[34vh] min-w-0 overflow-auto rounded-[8px] border border-slate-800 bg-slate-950 p-3 font-mono text-[11px] leading-5 text-slate-200"
                  aria-live="polite"
                  aria-label="Terminal 输出"
                >
                  {selectedSession.lines.map((line) => (
                    <div key={`${line.sequence}-${line.kind}`} className="flex min-w-0 gap-2">
                      <span className="w-9 shrink-0 select-none text-[9px] uppercase text-slate-500">
                        {processOutputKindLabel(line.kind)}
                      </span>
                      <span className="min-w-0 break-words whitespace-pre-wrap">{line.text}</span>
                    </div>
                  ))}
                </div>

                {state.terminalMutationError ? (
                  <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-[8px] border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700" role="alert">
                    <span className="min-w-0 break-words">{state.terminalMutationError}</span>
                    {draft.trim() ? (
                      <button type="button" className="shrink-0 font-semibold underline" onClick={() => void submitDraft()}>
                        重试输入
                      </button>
                    ) : null}
                  </div>
                ) : null}

                <form
                  className="flex min-w-0 items-end gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void submitDraft();
                  }}
                >
                  <label className="min-w-0 flex-1 text-[10px] text-slate-500">
                    输入
                    <input
                      id="terminal-input"
                      value={draft}
                      maxLength={TERMINAL_COMMAND_MAX_LENGTH}
                      disabled={!canMutate || !selectedSessionRunning}
                      onChange={(event) => {
                        setDraft(event.target.value);
                        setDraftError(null);
                      }}
                      className="mt-1 h-9 w-full min-w-0 rounded-[6px] border border-slate-200 bg-white px-2 font-mono text-[11px] text-slate-800 outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-100 disabled:bg-slate-50 disabled:text-slate-400"
                      placeholder={selectedSessionRunning ? '输入 Mock recipe' : '会话已结束'}
                    />
                  </label>
                  <button
                    type="submit"
                    className="icon-button h-9 w-9 shrink-0"
                    aria-label="提交 Terminal 输入"
                    title="提交 Terminal 输入"
                    disabled={!canMutate || !selectedSessionRunning}
                  >
                    <Send size={15} />
                  </button>
                </form>
                {draftError ? <p className="text-[11px] text-rose-600" role="alert">{draftError}</p> : null}
              </section>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
