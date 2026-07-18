import { Paperclip, Lightbulb, Sparkles, Hammer, Send, Loader2 } from 'lucide-react';

export function ChatComposer({
  rightCollapsed,
  draft,
  creatingPipeline,
  disabled,
  onDraftChange,
  onSubmit,
}: {
  rightCollapsed: boolean;
  draft: string;
  creatingPipeline: boolean;
  disabled: boolean;
  onDraftChange: (value: string) => void;
  onSubmit: () => void;
}) {
  const canSubmit = draft.trim().length > 0 && !creatingPipeline && !disabled;

  return (
    <div
      className={[
        'pointer-events-none absolute inset-x-0 bottom-0 flex justify-center px-8 pb-7',
        rightCollapsed ? '' : 'xl:pr-10',
      ].join(' ')}
    >
      <div className="pointer-events-auto w-full max-w-[768px] rounded-[20px] border border-slate-200 bg-white shadow-[0_18px_50px_rgba(15,23,42,0.12)]">
        <textarea
          className="h-[86px] w-full resize-none rounded-t-[20px] border-0 bg-transparent px-4 py-4 text-[14px] leading-6 text-slate-800 outline-none placeholder:text-slate-400"
          placeholder={disabled ? '请先选择可用的工作空间' : '输入任务，@ 引用文件，$ 引用 Skills'}
          value={draft}
          onChange={(event) => onDraftChange(event.target.value)}
          disabled={disabled || creatingPipeline}
        />
        <div className="flex h-12 items-center justify-between px-4">
          <div className="flex items-center gap-2">
            <button className="composer-icon" aria-label="添加附件">
              <Paperclip size={17} />
            </button>
            <button className="composer-icon" aria-label="想法">
              <Lightbulb size={17} />
            </button>
            <button className="composer-icon" aria-label="联网">
              <Sparkles size={17} />
            </button>
            <button className="ml-1 flex h-8 items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 text-[12px] font-medium text-emerald-700">
              <Hammer size={14} />
              master
            </button>
          </div>
          <button
            className={[
              'flex h-8 w-8 items-center justify-center rounded-full transition',
              canSubmit
                ? 'bg-emerald-500 text-white hover:bg-emerald-600'
                : 'cursor-not-allowed bg-slate-100 text-slate-400',
            ].join(' ')}
            onClick={onSubmit}
            disabled={!canSubmit}
            aria-label="创建任务流水线"
          >
            {creatingPipeline ? <Loader2 className="animate-spin" size={16} /> : <Send size={16} />}
          </button>
        </div>
      </div>
    </div>
  );
}
