import { useState } from 'react';
import { ChevronDown, FileSearch, Wrench } from 'lucide-react';
import type { ChatMessage } from '../../domain/chatTranscript';
import { useI18n } from '../../i18n';

/**
 * Developer-only request-surface inspector (item 7b).
 *
 * Renders the raw request payload (system / tools / messages / mode /
 * trigger excerpt) that was actually sent to the provider for the given
 * assistant message. It consumes the same `ChatMessage`/`requestPayload`
 * payload the user-facing summary (7c) reads — no dedicated IPC command.
 *
 * This view is temporary by design (7.1–7.5): it lives in this one directory,
 * is mounted in exactly one place under `import.meta.env.DEV`, and nothing
 * outside this directory imports it, so deleting it is just removing the
 * directory + the mount point + its i18n keys.
 */
export function ChatRequestInspectorDevPanel({ message }: { message: ChatMessage | null }) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(true);
  const payload = message?.assistant?.requestPayload;

  return (
    <section
      className="mb-2 overflow-hidden rounded-[7px] border border-amber-300 bg-amber-50/70 text-amber-950"
      aria-label={t('chat.inspector.title')}
    >
      <button
        className="flex min-h-8 w-full items-center gap-2 px-3 py-1.5 text-left text-[10.5px] font-semibold text-amber-800"
        onClick={() => setExpanded((current) => !current)}
        aria-expanded={expanded}
      >
        <FileSearch size={12} className="shrink-0" />
        <span className="min-w-0 flex-1 truncate">{t('chat.inspector.title')}</span>
        <span className="rounded bg-amber-100 px-1.5 py-0.5 font-mono text-[9px] font-medium tracking-wide uppercase">
          dev
        </span>
        <ChevronDown size={12} className={`shrink-0 transition ${expanded ? 'rotate-180' : ''}`} />
      </button>

      {expanded ? (
        payload ? (
          <div className="space-y-3 border-t border-amber-200 px-3 py-2.5">
            <section className="space-y-1">
              <h4 className="text-[9.5px] font-semibold tracking-wide text-amber-700 uppercase">
                {t('chat.inspector.system')}
              </h4>
              <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded bg-surface-panel px-2.5 py-2 font-mono text-[9.5px] leading-4 text-amber-900">
                {payload.system ?? '(none)'}
              </pre>
            </section>

            <section className="space-y-1">
              <h4 className="flex items-center gap-1 text-[9.5px] font-semibold tracking-wide text-amber-700 uppercase">
                <Wrench size={10} />
                {t('chat.inspector.tools')}
                <span className="font-mono text-amber-600">{payload.tools.length}</span>
              </h4>
              {payload.tools.length === 0 ? (
                <p className="text-[9.5px] text-amber-700">(none)</p>
              ) : (
                <ul className="space-y-1">
                  {payload.tools.map((tool) => (
                    <li
                      key={tool.name}
                      className="rounded border border-amber-200/70 bg-surface-panel px-2 py-1.5 text-[9.5px]"
                    >
                      <span className="font-mono font-semibold text-amber-900">{tool.name}</span>
                      <span className="ml-1.5 text-amber-700">{tool.description}</span>
                      <span className="ml-1.5 font-mono text-amber-500">
                        {tool.hasSchema ? 'schema' : 'no-schema'}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="space-y-1">
              <h4 className="text-[9.5px] font-semibold tracking-wide text-amber-700 uppercase">
                {t('chat.inspector.messages')}
                <span className="ml-1 font-mono text-amber-600">{payload.messages.length}</span>
              </h4>
              {payload.messages.length === 0 ? (
                <p className="text-[9.5px] text-amber-700">(none)</p>
              ) : (
                <ul className="space-y-1">
                  {payload.messages.map((messageEntry, index) => (
                    <li
                      key={index}
                      className="rounded border border-amber-200/70 bg-surface-panel px-2 py-1.5 text-[9.5px]"
                    >
                      <span className="font-mono font-semibold text-amber-900">
                        {messageEntry.role}
                      </span>
                      <span className="ml-1.5 text-amber-700">
                        {messageEntry.contentExcerpt || '(empty)'}
                      </span>
                      {messageEntry.toolCallCount > 0 ? (
                        <span className="ml-1.5 font-mono text-amber-500">
                          {messageEntry.toolCallCount} tool call
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="space-y-1">
              <h4 className="text-[9.5px] font-semibold tracking-wide text-amber-700 uppercase">
                {t('chat.inspector.mode')}
              </h4>
              <code className="rounded bg-surface-panel px-1.5 py-0.5 font-mono text-[9.5px] text-amber-900">
                {payload.mode}
              </code>
              <span className="ml-2 text-[9.5px] text-amber-700">
                {t('chat.inspector.trigger')}: {payload.triggerExcerpt || '(none)'}
              </span>
            </section>
          </div>
        ) : (
          <div className="border-t border-amber-200 px-3 py-2.5 text-[10.5px] text-amber-700">
            {t('chat.inspector.emptyForMessage')}
          </div>
        )
      ) : null}
    </section>
  );
}
