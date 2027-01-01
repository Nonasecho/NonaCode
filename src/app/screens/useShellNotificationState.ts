import { useCallback } from 'react';

/**
 * State for the shell's aggregated error banner (`ShellNotificationBanner`).
 *
 * The notification cluster of the `AppShell` split, and the smallest one: it owns no state
 * and no ref, so the hook is a pure projection over error slots that live elsewhere. The
 * shell keeps every slot it owns and injects it here; the hook only decides which message
 * wins and what a single dismissal has to clear.
 *
 * The banner is a priority list, not a queue: the first non-null message is shown, so the
 * surface closest to the failure reports ahead of the shell's catch-all. **The field order
 * of `ShellNotificationStateInput` is that priority and is behaviour** - reordering it
 * silently changes which message the user sees.
 *
 * Dismissal clears every slot rather than only the visible one: the others are already
 * pending behind it and would surface on the next render, so the button has to mean "close
 * the banner", not "close this message".
 */
export interface ShellNotificationStateInput {
  /** Screen hooks, read for their `error` and cleared through their own dismiss action. */
  providerScreen: { error: string | null; dismissErrors: () => void };
  agentScreen?: { error: string | null; dismissErrors: () => void };
  stageScreen?: { error: string | null; dismissErrors: () => void };
  executionScreen?: { error: string | null; dismissErrors: () => void };
  /** `filesScreen` and `conversationCatalog` spell the same action in the singular. */
  filesScreen: { error: string | null; dismissError: () => void };
  pipelineScreen?: { error: string | null; dismissErrors: () => void };
  /** Read for `conversationError`; the catalog's other slots have their own surfaces. */
  conversationCatalog: { state: { conversationError: string | null }; dismissError: () => void };
  /** Shell-local slots: the state stays in `AppShell`, only the setter is injected. */
  workspaceError: string | null;
  setWorkspaceError: (message: string | null) => void;
  chatStreamingError: string | null;
  setChatStreamingError: (message: string | null) => void;
  /** The shell's catch-all slot, currently the health check. */
  error: string | null;
  setError: (message: string | null) => void;
}

export interface ShellNotificationState {
  /** The highest-priority pending error, or null when nothing is wrong. */
  notification: string | null;
  onDismissNotification: () => void;
}

export function useShellNotificationState({
  providerScreen,
  agentScreen,
  stageScreen,
  executionScreen,
  filesScreen,
  pipelineScreen,
  conversationCatalog,
  workspaceError,
  setWorkspaceError,
  chatStreamingError,
  setChatStreamingError,
  error,
  setError,
}: ShellNotificationStateInput): ShellNotificationState {
  const notification = providerScreen.error
    ?? agentScreen?.error
    ?? stageScreen?.error
    ?? executionScreen?.error
    ?? workspaceError
    ?? filesScreen.error
    ?? pipelineScreen?.error
    ?? conversationCatalog.state.conversationError
    ?? chatStreamingError
    ?? error;
  const onDismissNotification = useCallback(() => {
    providerScreen.dismissErrors();
    agentScreen?.dismissErrors();
    stageScreen?.dismissErrors();
    executionScreen?.dismissErrors();
    if (workspaceError) setWorkspaceError(null);
    filesScreen.dismissError();
    pipelineScreen?.dismissErrors();
    conversationCatalog.dismissError();
    if (chatStreamingError) setChatStreamingError(null);
    if (error) setError(null);
  }, [agentScreen?.dismissErrors, chatStreamingError, conversationCatalog.dismissError, error, executionScreen?.dismissErrors, filesScreen.dismissError, pipelineScreen?.dismissErrors, providerScreen.dismissErrors, stageScreen?.dismissErrors, workspaceError]);

  return { notification, onDismissNotification };
}
