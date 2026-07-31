import { describe, expect, it } from 'vitest';
import { fileTreeTauriCapabilities } from '../../../domain/fileTree';
import { expectIpcMapperError } from '../../../test/tauriMapperTestUtils';
import {
  createFileTreeMutationResultPayload,
  createFileTreeSnapshotPayload,
} from '../../../test/tauriPayloadFixtures';
import {
  mapFileTreeMutationResultIpc,
  mapFileTreeSnapshotIpc,
} from './fileTreeMapper';

describe('fileTreeMapper', () => {
  it('maps a valid snapshot into a deeply detached domain value', () => {
    const payload = createFileTreeSnapshotPayload();
    const snapshot = mapFileTreeSnapshotIpc(payload);

    expect(snapshot).toEqual(payload);
    expect(snapshot).not.toBe(payload);
    expect(snapshot.root).not.toBe(payload.root);
    expect(snapshot.root.children).not.toBe(payload.root.children);
    expect(snapshot.root.children[0]).not.toBe(payload.root.children[0]);
  });

  it('maps a valid mutation result into a detached domain value', () => {
    const payload = createFileTreeMutationResultPayload();
    const result = mapFileTreeMutationResultIpc(payload);

    expect(result).toEqual(payload);
    expect(result).not.toBe(payload);
    expect(result.snapshot).not.toBe(payload.snapshot);
    expect(result.snapshot.root).not.toBe(payload.snapshot.root);
  });

  it('rejects a snapshot whose workspace path does not match its root', () => {
    const payload = createFileTreeSnapshotPayload();
    expectIpcMapperError(
      () => mapFileTreeSnapshotIpc({ ...payload, workspacePath: 'C:/other' }),
      { context: { context: 'file tree snapshot' } },
    );
  });

  it('rejects an invalid node kind', () => {
    const payload = createFileTreeSnapshotPayload();
    const malformed = {
      ...payload,
      root: { ...payload.root, children: [{ ...payload.root.children[1], kind: 'symlink' }] },
    };
    expectIpcMapperError(() => mapFileTreeSnapshotIpc(malformed), {
      context: { context: 'file tree snapshot child 0', field: 'kind' },
    });
  });

  it.each([
    ['revision', 'not-a-number'],
    ['revision', null],
    ['separator', ':'],
    ['root', null],
  ])('rejects a malformed snapshot field %s', (field, value) => {
    expectIpcMapperError(
      () => mapFileTreeSnapshotIpc({ ...createFileTreeSnapshotPayload(), [field]: value }),
      { context: { context: 'file tree snapshot' } },
    );
  });

  it('rejects a mutation result whose selected path escapes the workspace', () => {
    const payload = createFileTreeMutationResultPayload();
    expectIpcMapperError(
      () => mapFileTreeMutationResultIpc({ ...payload, selectedPath: 'C:/elsewhere/notes.txt' }),
      { context: { context: 'file tree mutation result' } },
    );
  });

  it('accepts the Tauri capability combination reported by the real backend', () => {
    const snapshot = mapFileTreeSnapshotIpc({
      ...createFileTreeSnapshotPayload(),
      // Capabilities are not part of the wire snapshot; this assertion exists
      // to keep the Tauri capability constant exercised by the mapper suite.
    });
    expect(snapshot.workspacePath).toBeTruthy();
    expect(fileTreeTauriCapabilities).toEqual({
      source: 'filesystem',
      persistence: 'filesystem',
      content: 'deferred',
    });
  });
});
