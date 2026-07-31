import { describe, expect, it } from 'vitest';
import { workspaceDocumentTauriCapabilities } from '../../../domain/workspaceDocument';
import { expectIpcMapperError } from '../../../test/tauriMapperTestUtils';
import {
  createSaveWorkspaceDocumentResultPayload,
  createTextWorkspaceDocumentPayload,
  createUnsupportedWorkspaceDocumentPayload,
} from '../../../test/tauriPayloadFixtures';
import {
  mapSaveWorkspaceDocumentResultIpc,
  mapWorkspaceDocumentIpc,
} from './workspaceDocumentMapper';

describe('workspaceDocumentMapper', () => {
  it('maps a valid editable document into a detached domain value', () => {
    const payload = createTextWorkspaceDocumentPayload();
    const document = mapWorkspaceDocumentIpc(payload);

    expect(document).toEqual({ ...payload, image: null });
    expect(document).not.toBe(payload);
    expect(document.editable).toBe(true);
    expect(document.encoding).toBe('utf-8');
  });

  it('maps an unsupported binary document as read-only with no content', () => {
    const document = mapWorkspaceDocumentIpc(createUnsupportedWorkspaceDocumentPayload());

    expect(document.kind).toBe('unsupported');
    expect(document.editable).toBe(false);
    expect(document.content).toBeNull();
    expect(document.encoding).toBeNull();
  });

  it('maps a valid save result into a detached domain value', () => {
    const payload = createSaveWorkspaceDocumentResultPayload();
    const result = mapSaveWorkspaceDocumentResultIpc(payload);

    expect(result).toEqual(payload);
    expect(result).not.toBe(payload);
    expect(result.document).not.toBe(payload.document);
    expect(result.snapshot).not.toBe(payload.snapshot);
    expect(result.document.revision).toBe(2);
  });

  it('rejects a save result whose document size does not match its content', () => {
    const payload = createSaveWorkspaceDocumentResultPayload();
    const malformed = {
      ...payload,
      document: { ...payload.document, sizeBytes: 999 },
    };
    expectIpcMapperError(() => mapSaveWorkspaceDocumentResultIpc(malformed), {
      context: { context: 'workspace document' },
    });
  });

  it('rejects a save result whose snapshot node metadata was not updated', () => {
    const payload = createSaveWorkspaceDocumentResultPayload();
    const staleNode = payload.snapshot.root.children[1];
    const malformed = {
      ...payload,
      snapshot: {
        ...payload.snapshot,
        root: {
          ...payload.snapshot.root,
          children: [
            payload.snapshot.root.children[0],
            { ...staleNode, sizeBytes: 7 },
          ],
        },
      },
    };
    expectIpcMapperError(() => mapSaveWorkspaceDocumentResultIpc(malformed), {
      context: { context: 'workspace document save result' },
    });
  });

  it.each([
    ['content', 123, 'workspace document'],
    ['encoding', 'latin-1', 'workspace document'],
    ['kind', 'binary', 'workspace document'],
    ['revision', null, 'workspace document'],
  ])('rejects a malformed document field %s', (field, value, context) => {
    expectIpcMapperError(
      () => mapWorkspaceDocumentIpc({ ...createTextWorkspaceDocumentPayload(), [field]: value }),
      { context: { context } },
    );
  });

  it('reports the Tauri capability combination', () => {
    expect(workspaceDocumentTauriCapabilities).toEqual({
      source: 'filesystem',
      persistence: 'filesystem',
      save: 'explicit',
    });
  });
});
