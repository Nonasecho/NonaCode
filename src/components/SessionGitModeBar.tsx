import { useCallback, useEffect, useState } from 'react';
import { FolderGit2, GitBranch, Loader2 } from 'lucide-react';
import {
  conversationScopedInput,
  isIsolatedWorktreeBinding,
  isWorktreeDirtyConflictError,
  provisionConversationWorktreeInput,
  releaseConversationWorktreeInput,
  resolveConversationGitBranch,
  type ConversationGitBinding,
} from '../domain/conversation';
import type { ConversationCatalogController } from '../features/conversations/ConversationCatalogController';
import { useI18n } from '../i18n';

export interface SessionGitModeBarProps {
  controller: ConversationCatalogController;
  workspacePath: string;
  conversationId: string;
  fallbackBranch?: string | null;
  onBindingChanged?: () => void;
}

export function SessionGitModeBar({
  controller,
  workspacePath,
  conversationId,
  fallbackBranch,
  onBindingChanged,
}: SessionGitModeBarProps) {
  const { t } = useI18n();
  const [binding, setBinding] = useState<ConversationGitBinding | null>(null);
  const [switching, setSwitching] = useState(false);
  const [confirmForceRelease, setConfirmForceRelease] = useState(false);

  useEffect(() => {
    let active = true;
    setBinding(null);
    setConfirmForceRelease(false);
    controller
      .getGitBinding(conversationScopedInput(workspacePath, conversationId))
      .then((next) => {
        if (active && next) {
          setBinding(next);
        }
      })
      .catch(() => {
        // Non-fatal: fall back to workspace git branch pill when service is unavailable.
      });
    return () => {
      active = false;
    };
  }, [controller, conversationId, workspacePath]);

  const executeRelease = useCallback(async (force: boolean) => {
    if (!binding || !isIsolatedWorktreeBinding(binding) || switching) return;
    setSwitching(true);
    try {
      const released = await controller.releaseWorktree(
        releaseConversationWorktreeInput(workspacePath, conversationId, force),
      );
      if (released) {
        setBinding(released);
        setConfirmForceRelease(false);
        onBindingChanged?.();
      }
    } catch (error) {
      if (!force && isWorktreeDirtyConflictError(error)) {
        setConfirmForceRelease(true);
      }
    } finally {
      setSwitching(false);
    }
  }, [binding, controller, conversationId, onBindingChanged, switching, workspacePath]);

  const handleSelectWorktree = useCallback(async () => {
    if (isIsolatedWorktreeBinding(binding) || switching) return;
    setSwitching(true);
    setConfirmForceRelease(false);
    try {
      const provisioned = await controller.provisionWorktree(
        provisionConversationWorktreeInput(workspacePath, conversationId),
      );
      if (provisioned) {
        setBinding(provisioned);
        onBindingChanged?.();
      }
    } catch {
      // Keep local mode if workspace is not a Git repository.
    } finally {
      setSwitching(false);
    }
  }, [binding, controller, conversationId, onBindingChanged, switching, workspacePath]);

  const resolvedBranch = resolveConversationGitBranch(binding, fallbackBranch);
  const canSwitchWorktree = binding !== null && binding.gitAvailable;
  const isWorktree = isIsolatedWorktreeBinding(binding);

  return (
    <div className="flex items-center gap-1.5">
      {confirmForceRelease ? (
        <div className="inline-flex h-[22px] items-center gap-1 rounded-[6px] border border-amber-300 bg-amber-50 px-1.5 text-[10.5px]">
          <button
            type="button"
            disabled={switching}
            onClick={() => void executeRelease(true)}
            className="font-semibold text-amber-800 hover:underline disabled:opacity-50"
            title={t('components.v4.worktreeDirtyConfirm')}
          >
            {t('components.v4.worktreeConfirmForce')}
          </button>
          <button
            type="button"
            disabled={switching}
            onClick={() => setConfirmForceRelease(false)}
            className="text-ink-muted-500 hover:text-ink-800"
          >
            ×
          </button>
        </div>
      ) : null}

      {canSwitchWorktree ? (
        <div
          role="group"
          aria-label="Git execution mode"
          title={
            isWorktree && binding
              ? t('components.v4.worktreeTooltipIsolated', { path: binding.activePath })
              : t('components.v4.worktreeTooltipLocal')
          }
          className="inline-flex h-[22px] items-center rounded-[6px] border border-line-200 bg-surface-base p-0.5 text-[10.5px]"
        >
          <button
            type="button"
            disabled={switching}
            aria-pressed={!isWorktree}
            onClick={() => void executeRelease(false)}
            className={[
              'inline-flex h-[18px] items-center rounded-[4px] px-1.5 font-medium transition disabled:opacity-50',
              !isWorktree
                ? 'bg-surface text-ink-900 shadow-xs'
                : 'text-ink-muted-500 hover:text-ink-800',
            ].join(' ')}
          >
            {t('components.v4.modeLocal')}
          </button>
          <button
            type="button"
            disabled={switching}
            aria-pressed={isWorktree}
            onClick={() => void handleSelectWorktree()}
            className={[
              'inline-flex h-[18px] items-center gap-1 rounded-[4px] px-1.5 font-medium transition disabled:opacity-50',
              isWorktree
                ? 'nona-sky-pill-active font-semibold'
                : 'text-ink-muted-500 hover:text-ink-800',
            ].join(' ')}
          >
            {switching ? (
              <Loader2 size={10} className="animate-spin" />
            ) : (
              <FolderGit2 size={10.5} />
            )}
            <span>
              {switching
                ? t('components.v4.worktreeSwitching')
                : t('components.v4.modeWorktree')}
            </span>
          </button>
        </div>
      ) : null}

      {resolvedBranch ? (
        <span className="inline-flex h-[22px] items-center gap-1 rounded-[6px] border border-line-200 bg-surface-base px-2 font-mono text-[10.5px] text-ink-muted-600">
          <GitBranch size={11} className={isWorktree ? 'text-emerald-600' : 'text-sky-600'} />
          <span>{resolvedBranch}</span>
        </span>
      ) : null}
    </div>
  );
}
