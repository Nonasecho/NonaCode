import type { GitRemoteOpResult } from '../../domain/workspaceGit';

/**
 * Deterministic remote-operation outcomes for the mock SCM adapter
 * (no remote is ever configured in mock scenarios, so both operations
 * report the same no-op semantics the old inline literals described).
 */
export const mockPullNoRemoteResult = (): GitRemoteOpResult => ({
  success: true,
  message: 'Mock pull: no remote configured; branch is up to date.',
});

export const mockPushNoRemoteResult = (): GitRemoteOpResult => ({
  success: true,
  message: 'Mock push: no remote configured; nothing to push.',
});
