import { withTimeout } from '../../shared/withTimeout';

/**
 * Remote Git operations can hang on an unreachable host, so the shell bounds
 * them instead of leaving the workspace stuck in a pending state.
 */
export const GIT_REMOTE_OP_TIMEOUT_MS = 30_000;

export function withGitRemoteTimeout<T>(promise: Promise<T>, timeoutMessage: string): Promise<T> {
  return withTimeout(promise, GIT_REMOTE_OP_TIMEOUT_MS, timeoutMessage);
}
