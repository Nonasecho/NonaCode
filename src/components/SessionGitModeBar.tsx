import { useCallback, useEffect, useState } from 'react';
import { Check, FolderGit2, GitBranch, GitMerge, Loader2, RotateCcw } from 'lucide-react';
import {
  conversationScopedInput,
  isIsolatedWorktreeBinding,
  isLocalCheckoutDirtyConflictError,
  isWorktreeDirtyConflictError,
  isWorktreeMergeConflictError,
  provisionConversationWorktreeInput,
  releaseConversationWorktreeInput,
  resolveConversationBaseBranch,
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
  refreshVersion?: number;
  onBindingChanged?: () => void;
}

type MergeNoticeKind = 'conflict' | 'local-dirty';

export function SessionGitModeBar({
  controller,
  workspacePath,
  conversationId,
  fallbackBranch,
  refreshVersion = 0,
  onBindingChanged,
}: SessionGitModeBarProps) {
  const { t } = useI18n();
  const [binding, setBinding] = useState<ConversationGitBinding | null>(null);
  const [switching, setSwitching] = useState(false);
  const [merging, setMerging] = useState(false);
  const [resettingCli, setResettingCli] = useState(false);
  const [cliResetDone, setCliResetDone] = useState(false);
  const [confirmForceRelease, setConfirmForceRelease] = useState(false);
  const [mergeNotice, setMergeNotice] = useState<MergeNoticeKind | null>(null);

  useEffect(() => {
    let active = true;
    setBinding(null);
    setConfirmForceRelease(false);
    setMergeNotice(null);
    setCliResetDone(false);
    return () => {
      active = false;
      void active;
    };
  }, [conversationId, workspacePath]);

  useEffect(() => {
    if (!cliResetDone) return undefined;
    const timer = window.setTimeout(() => setCliResetDone(false), 1800);
    return () => window.clearTimeout(timer);
  }, [cliResetDone]);

  useEffect(() => {
    let active = true;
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
  }, [controller, conversationId, refreshVersion, workspacePath]);

  const busy = switching || merging || resettingCli;

  const executeRelease = useCallback(async (force: boolean) => {
    if (!binding || !isIsolatedWorktreeBinding(binding) || busy) return;
    setSwitching(true);
    setMergeNotice(null);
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
  }, [binding, busy, controller, conversationId, onBindingChanged, workspacePath]);

  const handleSelectWorktree = useCallback(async () => {
    if (isIsolatedWorktreeBinding(binding) || busy) return;
    setSwitching(true);
    setConfirmForceRelease(false);
    setMergeNotice(null);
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
  }, [binding, busy, controller, conversationId, onBindingChanged, workspacePath]);

  const handleMergeWorktree = useCallback(async () => {
    if (!binding || !isIsolatedWorktreeBinding(binding) || busy) return;
    setMerging(true);
    setConfirmForceRelease(false);
    setMergeNotice(null);
    try {
      const merged = await controller.mergeWorktree(
        conversationScopedInput(workspacePath, conversationId),
      );
      if (merged) {
        setBinding(merged);
        onBindingChanged?.();
      }
    } catch (error) {
      if (isLocalCheckoutDirtyConflictError(error)) {
        setMergeNotice('local-dirty');
      } else if (isWorktreeMergeConflictError(error)) {
        setMergeNotice('conflict');
      } else {
        setMergeNotice('conflict');
      }
    } finally {
      setMerging(false);
    }
  }, [binding, busy, controller, conversationId, onBindingChanged, workspacePath]);

  const handleResetCliSession = useCallback(async () => {
    if (busy) return;
    setResettingCli(true);
    try {
      const ok = await controller.resetCliSession(
        conversationScopedInput(workspacePath, conversationId),
      );
      if (ok) {
        setCliResetDone(true);
      }
    } catch {
      // Non-fatal
    } finally {
      setResettingCli(false);
    }
  }, [busy, controller, conversationId, workspacePath]);

  const resolvedBranch = resolveConversationGitBranch(binding, fallbackBranch);
  const baseBranch = resolveConversationBaseBranch(binding);
  const canSwitchWorktree = binding !== null && binding.gitAvailable;
  const isWorktree = isIsolatedWorktreeBinding(binding);
  const dirtyCount = binding?.dirtyCount ?? 0;

  return (
    <div className="flex items-center gap-1.5">
      {mergeNotice ? (
        <div className="inline-flex h-[22px] items-center gap-1 rounded-[6px] border border-rose-300 bg-rose-50 px-1.5 text-[10.5px] text-rose-800">
          <span className="max-w-[240px] truncate font-medium">
            {mergeNotice === 'local-dirty'
              ? t('components.v4.worktreeMergeLocalDirty')
              : t('components.v4.worktreeMergeConflict')}
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={() => setMergeNotice(null)}
            className="text-ink-muted-500 hover:text-ink-800"
          >
            ×
          </button>
        </div>
      ) : null}

      {confirmForceRelease ? (
        <div className="inline-flex h-[22px] items-center gap-1 rounded-[6px] border border-amber-300 bg-amber-50 px-1.5 text-[10.5px]">
          <button
            type="button"
            disabled={busy}
            onClick={() => void executeRelease(true)}
            className="font-semibold text-amber-800 hover:underline disabled:opacity-50"
            title={t('components.v4.worktreeDirtyConfirm')}
          >
            {t('components.v4.worktreeConfirmForce')}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => setConfirmForceRelease(false)}
            className="text-ink-muted-500 hover:text-ink-800"
          >
            ×
          </button>
        </div>
      ) : null}

      <button
        type="button"
        disabled={busy}
        onClick={() => void handleResetCliSession()}
        title={t('components.v4.resetCliTooltip')}
        aria-label={t('components.v4.resetCliBtn')}
        className={[
          'inline-flex h-[22px] items-center gap-1 rounded-[6px] border px-2 text-[10.5px] font-medium transition disabled:opacity-50',
          cliResetDone
            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
            : 'border-line-200 bg-surface-base text-ink-muted-600 hover:border-line-300 hover:text-ink-900',
        ].join(' ')}
      >
        {resettingCli ? (
          <Loader2 size={10} className="animate-spin" />
        ) : cliResetDone ? (
          <Check size={10.5} />
        ) : (
          <RotateCcw size={10} />
        )}
        <span>
          {cliResetDone ? t('components.v4.resetCliDone') : t('components.v4.resetCliBtn')}
        </span>
      </button>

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
            disabled={busy}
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
            disabled={busy}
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

      {isWorktree ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleMergeWorktree()}
          title={t('components.v4.worktreeMergeTooltip', { branch: baseBranch })}
          className="inline-flex h-[22px] items-center gap-1 rounded-[6px] border border-emerald-500/35 bg-emerald-500/10 px-2 text-[10.5px] font-semibold text-emerald-700 transition hover:bg-emerald-500/15 disabled:opacity-50"
        >
          {merging ? (
            <Loader2 size={10.5} className="animate-spin" />
          ) : (
            <GitMerge size={10.5} />
          )}
          <span>
            {merging
              ? t('components.v4.worktreeMerging')
              : t('components.v4.worktreeMergeBtn', { branch: baseBranch })}
          </span>
        </button>
      ) : null}

      {resolvedBranch ? (
        <span className="inline-flex h-[22px] items-center gap-1 rounded-[6px] border border-line-200 bg-surface-base px-2 font-mono text-[10.5px] text-ink-muted-600">
          <GitBranch size={11} className={isWorktree ? 'text-emerald-600' : 'text-sky-600'} />
          <span>{resolvedBranch}</span>
          {isWorktree && dirtyCount > 0 ? (
            <span className="ml-0.5 rounded bg-amber-500/15 px-1 font-sans text-[9.5px] font-semibold text-amber-700">
              +{dirtyCount}
            </span>
          ) : null}
        </span>
      ) : null}
    </div>
  );
}

