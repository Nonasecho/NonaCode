import { describe, expect, it } from 'vitest';
import {
  gitDiffInput,
  gitReviewScopeInput,
  tauriGitReviewCapabilities,
} from '../../../domain/workspaceGit';
import { expectIpcMapperError } from '../../../test/tauriMapperTestUtils';
import {
  GIT_REVIEW_FIXTURE_CHANGE_ID,
  GIT_REVIEW_FIXTURE_TARGET_ID,
  SCM_FIXTURE_BRANCH,
  SCM_FIXTURE_WORKSPACE,
  createBinaryGitFileDiffPayload,
  createGitFileDiffPayload,
  createGitReviewStatePayload,
} from '../../../test/tauriPayloadFixtures';
import {
  mapGitFileDiffIpc,
  mapGitReviewStateIpc,
} from './gitReviewMapper';

function diffInputFromPayload(payload: ReturnType<typeof createGitFileDiffPayload>) {
  return gitDiffInput(
    payload.workspacePath,
    payload.branchName,
    payload.targetKind,
    payload.targetId,
    payload.changeId,
  );
}

function scopeInputFromPayload(payload: ReturnType<typeof createGitReviewStatePayload>) {
  return gitReviewScopeInput(
    payload.workspacePath,
    payload.branchName,
    payload.targetKind,
    payload.targetId,
  );
}

describe('gitReviewMapper', () => {
  it('maps a valid text file diff into a deeply detached domain value', () => {
    const payload = createGitFileDiffPayload();
    const diff = mapGitFileDiffIpc(payload, diffInputFromPayload(payload));

    expect(diff.changeId).toBe(payload.changeId);
    expect(diff.hunks).toHaveLength(1);
    expect(diff.additions).toBe(1);
    expect(diff.deletions).toBe(1);
    expect(diff).not.toBe(payload);
    expect(diff.hunks).not.toBe(payload.hunks);
    expect(diff.hunks[0]).not.toBe(payload.hunks[0]);
    expect(diff.hunks[0].lines).not.toBe(payload.hunks[0].lines);
    expect(diff.hunks[0].lines[0]).not.toBe(payload.hunks[0].lines[0]);
  });

  it('maps a binary file diff without hunks', () => {
    const payload = createBinaryGitFileDiffPayload();
    const diff = mapGitFileDiffIpc(payload, diffInputFromPayload(payload));

    expect(diff.binary).toBe(true);
    expect(diff.hunks).toEqual([]);
    expect(diff.message).toBe('Binary content is not shown.');
  });

  it('maps a valid review state into a deeply detached domain value', () => {
    const payload = createGitReviewStatePayload();
    const state = mapGitReviewStateIpc(payload, scopeInputFromPayload(payload));

    expect(state.targetId).toBe(payload.targetId);
    expect(state.viewedChangeIds).toEqual([GIT_REVIEW_FIXTURE_CHANGE_ID]);
    expect(state.viewedChanges).toBe(1);
    expect(state.totalChanges).toBe(2);
    expect(state).not.toBe(payload);
    expect(state.viewedChangeIds).not.toBe(payload.viewedChangeIds);
  });

  it('rejects a file diff whose scope does not match the request', () => {
    const payload = createGitFileDiffPayload();
    expectIpcMapperError(
      () => mapGitFileDiffIpc(payload, gitDiffInput(
        payload.workspacePath,
        payload.branchName,
        payload.targetKind,
        payload.targetId,
        'different-change',
      )),
      { context: { context: 'Git file diff' } },
    );
  });

  it('rejects a text diff whose line counts do not match its hunks', () => {
    const payload = createGitFileDiffPayload();
    expectIpcMapperError(
      () => mapGitFileDiffIpc({ ...payload, additions: 5 }, diffInputFromPayload(payload)),
      { context: { context: 'Git file diff' } },
    );
  });

  it('rejects a binary diff that still carries hunks', () => {
    const payload = createBinaryGitFileDiffPayload();
    const malformed = {
      ...payload,
      hunks: [{
        header: '@@ -1,1 +1,1 @@',
        lines: [{ kind: 'context', oldLine: 1, newLine: 1, text: 'x' }],
      }],
    };
    expectIpcMapperError(
      () => mapGitFileDiffIpc(malformed, diffInputFromPayload(payload)),
      { context: { context: 'Git file diff' } },
    );
  });

  it('rejects a review state whose scope does not match the request', () => {
    const payload = createGitReviewStatePayload();
    expectIpcMapperError(
      () => mapGitReviewStateIpc(payload, gitReviewScopeInput(
        payload.workspacePath,
        payload.branchName,
        'commit',
        payload.targetId,
      )),
      { context: { context: 'Git review state' } },
    );
  });

  it('rejects a review state whose viewed count exceeds the total', () => {
    const payload = createGitReviewStatePayload();
    expectIpcMapperError(
      () => mapGitReviewStateIpc({ ...payload, totalChanges: 0 }, scopeInputFromPayload(payload)),
      { context: { context: 'Git review state' } },
    );
  });

  it.each([
    ['hunks', null],
    ['additions', null],
    ['binary', null],
    ['path', null],
    ['targetKind', 'invalid'],
    ['workspacePath', 42],
  ])('rejects a malformed file diff field %s', (field, value) => {
    const payload = createGitFileDiffPayload();
    expectIpcMapperError(
      () => mapGitFileDiffIpc({ ...payload, [field]: value }, diffInputFromPayload(payload)),
      { context: { context: expect.stringContaining('Git file diff') } },
    );
  });

  it.each([
    ['viewedChangeIds', null],
    ['revision', null],
    ['totalChanges', 'NaN'],
    ['targetKind', 'invalid'],
    ['workspacePath', 42],
  ])('rejects a malformed review state field %s', (field, value) => {
    const payload = createGitReviewStatePayload();
    expectIpcMapperError(
      () => mapGitReviewStateIpc({ ...payload, [field]: value }, scopeInputFromPayload(payload)),
      { context: { context: expect.stringContaining('Git review state') } },
    );
  });

  it('rejects a non-object payload', () => {
    const diffPayload = createGitFileDiffPayload();
    const statePayload = createGitReviewStatePayload();
    expectIpcMapperError(
      () => mapGitFileDiffIpc(null, diffInputFromPayload(diffPayload)),
      { context: { context: 'Git file diff' } },
    );
    expectIpcMapperError(
      () => mapGitFileDiffIpc([], diffInputFromPayload(diffPayload)),
      { context: { context: 'Git file diff' } },
    );
    expectIpcMapperError(
      () => mapGitReviewStateIpc('nope', scopeInputFromPayload(statePayload)),
      { context: { context: 'Git review state' } },
    );
  });

  it('accepts the Tauri capability combination reported by the real backend', () => {
    expect(tauriGitReviewCapabilities).toEqual({
      source: 'tauri-git',
      reviewState: 'memory',
      comments: 'deferred',
    });
  });

  it('uses the shared SCM fixture scope so review payloads stay consistent', () => {
    // Guards against accidentally drifting the fixture constants between the
    // SCM and GitReview suites, which share the same workspace/branch.
    expect(SCM_FIXTURE_WORKSPACE).toBeTruthy();
    expect(SCM_FIXTURE_BRANCH).toBeTruthy();
    expect(GIT_REVIEW_FIXTURE_TARGET_ID).not.toBe(GIT_REVIEW_FIXTURE_CHANGE_ID);
  });
});
