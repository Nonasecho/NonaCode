import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Brain,
  Folder,
  GitBranch,
  History,
  ListChecks,
  MessageSquarePlus,
  MessageSquareText,
  Moon,
  Search,
  Settings,
  Sparkles,
  Terminal,
  Zap,
} from 'lucide-react';
import type { ConversationSummary } from '../domain/conversation';
import { useI18n } from '../i18n';
import {
  COMMAND_PALETTE_ACTIONS,
  type CommandPaletteActionId,
} from './commandPalettePresentation';

export interface CommandPaletteState {
  open: boolean;
  conversations: readonly ConversationSummary[];
}

export interface CommandPaletteActions {
  onClose: () => void;
  onExecuteAction: (actionId: CommandPaletteActionId) => void;
  onSelectConversation: (conversation: ConversationSummary) => void;
}

export interface CommandPaletteModalProps {
  state: CommandPaletteState;
  actions: CommandPaletteActions;
}

export function CommandPaletteModal({ state, actions }: CommandPaletteModalProps) {
  const { open, conversations } = state;
  const { onClose, onExecuteAction, onSelectConversation } = actions;
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    const timer = window.setTimeout(() => inputRef.current?.focus(), 10);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, open]);

  const normalizedQuery = query.trim().toLowerCase();

  const matchingActions = useMemo(() => (
    COMMAND_PALETTE_ACTIONS.filter((spec) => {
      if (!normalizedQuery) return true;
      const label = t(spec.labelKey).toLowerCase();
      return label.includes(normalizedQuery) || (spec.shortcut?.toLowerCase().includes(normalizedQuery) ?? false);
    })
  ), [normalizedQuery, t]);

  const matchingConversations = useMemo(() => (
    conversations
      .filter((conversation) => !normalizedQuery || conversation.title.toLowerCase().includes(normalizedQuery))
      .slice(0, 6)
  ), [conversations, normalizedQuery]);

  if (!open) {
    return null;
  }

  const hasResults = matchingActions.length > 0 || matchingConversations.length > 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-overlay px-4 pt-16"
      role="dialog"
      aria-modal="true"
      aria-label={t('components.cmdk.aria')}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-[540px] overflow-hidden rounded-2xl border border-line-200 bg-surface shadow-2xl">
        <div className="flex items-center gap-2.5 border-b border-line-200 px-3.5 py-2.5">
          <Search size={16} className="shrink-0 text-ink-muted-400" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('components.cmdk.placeholder')}
            aria-label={t('components.cmdk.placeholder')}
            className="min-w-0 flex-1 bg-transparent text-[13.5px] text-ink-900 outline-none placeholder:text-ink-muted-400"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label={t('components.cmdk.close')}
            className="rounded-md border border-line-200 bg-surface-raised px-1.5 py-0.5 font-mono text-[11px] text-ink-muted-500 transition hover:text-ink-900"
          >
            ESC
          </button>
        </div>

        <div className="max-h-[360px] space-y-3 overflow-y-auto p-2">
          {!hasResults ? (
            <p className="py-6 text-center text-[12.5px] text-ink-muted-500">
              {t('components.cmdk.empty')}
            </p>
          ) : null}

          {matchingActions.length > 0 ? (
            <div>
              <p className="px-2.5 pb-1 text-[11px] font-semibold text-ink-muted-400">
                {t('components.cmdk.groupActions')}
              </p>
              <div className="space-y-0.5">
                {matchingActions.map((spec) => {
                  const Icon = actionIcon(spec.id);
                  return (
                    <button
                      key={spec.id}
                      type="button"
                      onClick={() => {
                        onClose();
                        onExecuteAction(spec.id);
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-[12.5px] text-ink-800 transition hover:bg-surface-raised"
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <Icon size={14} className="shrink-0 text-ink-muted-500" />
                        <span className="truncate font-medium">{t(spec.labelKey)}</span>
                      </span>
                      {spec.shortcut ? (
                        <kbd className="shrink-0 rounded border border-line-200 bg-surface-base px-1.5 py-0.5 font-mono text-[10.5px] text-ink-muted-500">
                          {spec.shortcut}
                        </kbd>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {matchingConversations.length > 0 ? (
            <div>
              <p className="px-2.5 pb-1 text-[11px] font-semibold text-ink-muted-400">
                {t('components.cmdk.groupConversations')}
              </p>
              <div className="space-y-0.5">
                {matchingConversations.map((conversation) => (
                  <button
                    key={conversation.id}
                    type="button"
                    onClick={() => {
                      onClose();
                      onSelectConversation(conversation);
                    }}
                    className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[12.5px] text-ink-800 transition hover:bg-surface-raised"
                  >
                    <MessageSquareText size={14} className="shrink-0 text-blue-600" />
                    <span className="min-w-0 flex-1 truncate">{conversation.title}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function actionIcon(actionId: CommandPaletteActionId) {
  switch (actionId) {
    case 'newChat':
      return MessageSquarePlus;
    case 'searchHistory':
      return History;
    case 'openGit':
      return GitBranch;
    case 'openFiles':
      return Folder;
    case 'openTerminal':
      return Terminal;
    case 'openTasks':
      return ListChecks;
    case 'openSkills':
      return Sparkles;
    case 'openMcp':
      return Zap;
    case 'openMemory':
      return Brain;
    case 'openSettings':
      return Settings;
    case 'toggleTheme':
      return Moon;
  }
}
