import { ArchiveRestore, CheckCircle2 } from 'lucide-react';
import { chatContextCheckpointIsCompleted, type ChatContextCheckpoint } from '../../domain/chatContext';

export function ChatContextCheckpointMarker({ checkpoint }: { checkpoint: ChatContextCheckpoint }) {
  if (!chatContextCheckpointIsCompleted(checkpoint)) return null;
  return (
    <aside
      className="bg-violet-50/55 px-3 py-3"
      aria-label={`Context checkpoint generation ${checkpoint.generation}`}
      data-context-checkpoint-id={checkpoint.id}
    >
      <div className="mx-auto flex max-w-[720px] min-w-0 items-start gap-3 rounded-[8px] border border-violet-200 bg-white px-3 py-3 shadow-sm">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[7px] bg-violet-100 text-violet-700">
          <ArchiveRestore size={15} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px]">
            <span className="inline-flex items-center gap-1 font-semibold text-violet-800">
              <CheckCircle2 size={11} />
              Context checkpoint
            </span>
            <span className="text-slate-400">Generation {checkpoint.generation}</span>
            <span className="text-slate-400">{checkpoint.trigger === 'automatic' ? '自动压缩' : '手动压缩'}</span>
          </div>
          <p className="mt-1.5 break-words text-[10px] leading-4 text-slate-600">{checkpoint.summary}</p>
          {checkpoint.retainedFacts.length > 0 ? (
            <ul className="mt-2 max-h-24 list-disc space-y-1 overflow-y-auto pl-4 text-[9px] leading-4 text-slate-500 [scrollbar-width:thin]">
              {checkpoint.retainedFacts.map((fact) => <li key={fact} className="break-words">{fact}</li>)}
            </ul>
          ) : null}
          <p className="mt-2 text-[9px] text-slate-400">
            {checkpoint.beforeTokens} → {checkpoint.afterTokens} tokens · compacted through #{checkpoint.compactedThroughSequence}
          </p>
        </div>
      </div>
    </aside>
  );
}
