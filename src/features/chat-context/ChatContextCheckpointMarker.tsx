import { ArchiveRestore, CheckCircle2 } from 'lucide-react';
import { chatContextCheckpointIsCompleted, type ChatContextCheckpoint } from '../../domain/chatContext';
import { useI18n } from '../../i18n';

export function ChatContextCheckpointMarker({ checkpoint }: { checkpoint: ChatContextCheckpoint }) {
  const { t } = useI18n();
  if (!chatContextCheckpointIsCompleted(checkpoint)) return null;
  return (
    <aside
      className="bg-violet-50/55 px-3 py-3"
      aria-label={`${t('chat.context.checkpoint.title')} ${t('chat.context.checkpoint.generation')} ${checkpoint.generation}`}
      data-context-checkpoint-id={checkpoint.id}
    >
      <div className="mx-auto flex max-w-[720px] min-w-0 items-start gap-3 rounded-[8px] border border-violet-200 bg-surface px-3 py-3 shadow-sm">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[7px] bg-violet-100 text-violet-700">
          <ArchiveRestore size={15} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px]">
            <span className="inline-flex items-center gap-1 font-semibold text-violet-800">
              <CheckCircle2 size={11} />
              {t('chat.context.checkpoint.title')}
            </span>
            <span className="text-ink-muted-400">{t('chat.context.checkpoint.generation')} {checkpoint.generation}</span>
            <span className="text-ink-muted-400">{t(checkpoint.trigger === 'automatic' ? 'chat.context.checkpoint.auto' : 'chat.context.checkpoint.manual')}</span>
          </div>
          <p className="mt-1.5 break-words text-[10px] leading-4 text-ink-muted-600">{checkpoint.summary}</p>
          {checkpoint.retainedFacts.length > 0 ? (
            <ul className="mt-2 max-h-24 list-disc space-y-1 overflow-y-auto pl-4 text-[9px] leading-4 text-ink-muted-500 [scrollbar-width:thin]">
              {checkpoint.retainedFacts.map((fact) => <li key={fact} className="break-words">{fact}</li>)}
            </ul>
          ) : null}
          <p className="mt-2 text-[9px] text-ink-muted-400">
            {checkpoint.beforeTokens} → {checkpoint.afterTokens} tokens · {t('chat.context.checkpoint.through', { value: `#${checkpoint.compactedThroughSequence}` })}
          </p>
        </div>
      </div>
    </aside>
  );
}
