import { describe, expect, it } from 'vitest';
import { tauriScmCapabilities } from '../../../domain/workspaceGit';
import { expectIpcMapperError } from '../../../test/tauriMapperTestUtils';
import {
  createGitHistorySnapshotPayload,
  createScmNoRepositorySnapshotPayload,
  createScmWorkspaceSnapshotPayload,
} from '../../../test/tauriPayloadFixtures';
import {
  mapGitHistorySnapshotIpc,
  mapScmWorkspaceSnapshotIpc,
} from './scmMapper';

describe('scmMapper', () => {
  it('maps a valid workspace snapshot into a deeply detached domain value', () => {
    const payload = createScmWorkspaceSnapshotPayload();
    const snapshot = mapScmWorkspaceSnapshotIpc(payload);

    expect(snapshot.workspacePath).toBe(payload.workspacePath);
    expect(snapshot.repositoryState).toBe('ready');
    expect(snapshot.changes).toHaveLength(2);
    expect(snapshot.counts.total).toBe(2);
    expect(snapshot).not.toBe(payload);
    expect(snapshot.branches).not.toBe(payload.branches);
    expect(snapshot.branches[0]).not.toBe(payload.branches[0]);
    expect(snapshot.changes).not.toBe(payload.changes);
    expect(snapshot.changes[0]).not.toBe(payload.changes[0]);
    expect(snapshot.counts).not.toBe(payload.counts);
  });

  it('maps a no-repository snapshot without exposing repository data', () => {
    const payload = createScmNoRepositorySnapshotPayload();
    const snapshot = mapScmWorkspaceSnapshotIpc(payload);

    expect(snapshot.repositoryState).toBe('no-repository');
    expect(snapshot.changes).toEqual([]);
    expect(snapshot.counts.total).toBe(0);
  });

  it('maps a valid history snapshot and forces commit-owned changes to area=commit', () => {
    const payload = createGitHistorySnapshotPayload();
    const history = mapGitHistorySnapshotIpc(payload);

    expect(history.branchName).toBe(payload.branchName);
    expect(history.commits).toHaveLength(2);
    expect(history.commits[0].changes[0].area).toBe('commit');
    expect(history).not.toBe(payload);
    expect(history.commits).not.toBe(payload.commits);
    expect(history.commits[0]).not.toBe(payload.commits[0]);
    expect(history.commits[0].changes).not.toBe(payload.commits[0].changes);
    expect(history.commits[0].parentHashes).not.toBe(payload.commits[0].parentHashes);
  });

  it('rejects a ready snapshot with no changes (domain invariant)', () => {
    const payload = createScmWorkspaceSnapshotPayload();
    expectIpcMapperError(
      () => mapScmWorkspaceSnapshotIpc({
        ...payload,
        changes: [],
        counts: { staged: 0, unstaged: 0, untracked: 0, conflicted: 0, total: 0 },
      }),
      { context: { context: 'SCM workspace snapshot' } },
    );
  });

  it('rejects a history snapshot whose scope does not match its commits', () => {
    const payload = createGitHistorySnapshotPayload();
    expectIpcMapperError(
      () => mapGitHistorySnapshotIpc({ ...payload, branchName: 'main' }),
      { context: { context: 'Git history snapshot' } },
    );
  });

  it('accepts commits whose author dates are not monotonic (rebases reorder them)', () => {
    // The backend walks newest-first by COMMIT time while authoredAt carries
    // the AUTHOR time; rebases and cherry-picks legitimately reorder author
    // dates, so the mapper must not reject such histories.
    const payload = createGitHistorySnapshotPayload();
    const [newer, older] = payload.commits;
    const reordered = { ...payload, commits: [older, newer] };
    const history = mapGitHistorySnapshotIpc(reordered);
    expect(history.commits.map((commit) => commit.hash)).toEqual([older.hash, newer.hash]);
  });

  it.each([
    ['repositoryState', 'invalid'],
    ['branches', null],
    ['changes', null],
    ['counts', null],
    ['generation', 'not-a-number'],
    ['generation', null],
    ['workspacePath', null],
  ])('rejects a malformed workspace snapshot field %s', (field, value) => {
    expectIpcMapperError(
      () => mapScmWorkspaceSnapshotIpc({ ...createScmWorkspaceSnapshotPayload(), [field]: value }),
      { context: { context: expect.stringContaining('SCM workspace snapshot') } },
    );
  });

  it.each([
    ['commits', null],
    ['generation', null],
    ['branchName', null],
    ['workspacePath', 42],
  ])('rejects a malformed history snapshot field %s', (field, value) => {
    expectIpcMapperError(
      () => mapGitHistorySnapshotIpc({ ...createGitHistorySnapshotPayload(), [field]: value }),
      { context: { context: expect.stringContaining('Git history snapshot') } },
    );
  });

  it('rejects an unsupported change status', () => {
    const payload = createScmWorkspaceSnapshotPayload();
    const malformed = {
      ...payload,
      changes: [{ ...payload.changes[0], status: 'unknown' }],
    };
    expectIpcMapperError(() => mapScmWorkspaceSnapshotIpc(malformed), {
      context: { context: 'SCM workspace snapshot change 0' },
    });
  });

  it('rejects a non-object payload', () => {
    expectIpcMapperError(() => mapScmWorkspaceSnapshotIpc(null), {
      context: { context: 'SCM workspace snapshot' },
    });
    expectIpcMapperError(() => mapScmWorkspaceSnapshotIpc([]), {
      context: { context: 'SCM workspace snapshot' },
    });
    expectIpcMapperError(() => mapGitHistorySnapshotIpc('nope'), {
      context: { context: 'Git history snapshot' },
    });
  });

  it('accepts the Tauri capability combination reported by the real backend', () => {
    // Capabilities are not part of the wire snapshot; this assertion keeps the
    // Tauri capability constant exercised by the mapper suite.
    expect(tauriScmCapabilities).toEqual({
      source: 'tauri-git',
      access: 'read-write',
      persistence: 'filesystem',
    });
  });
});
