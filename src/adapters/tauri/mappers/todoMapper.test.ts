import { describe, expect, it } from 'vitest';
import { expectIpcMapperError } from '../../../test/tauriMapperTestUtils';
import { mapTodoSnapshotIpc } from './todoMapper';

function createSnapshotPayload() {
  return {
    workspacePath: '/workspace/alpha',
    revision: 4,
    capabilities: {
      mutations: 'simulated',
      execution: 'unavailable',
      persistence: 'config',
      scope: 'workspace',
    },
    items: [
      {
        id: 'todo-1',
        title: 'Review policy',
        description: 'Confirm the boundary stays simulated.',
        status: 'pending',
        createdAt: '2026-07-18T00:00:00.000Z',
        updatedAt: '2026-07-18T00:00:00.000Z',
      },
      {
        id: 'todo-2',
        title: 'Inspect state',
        description: '',
        status: 'in-progress',
        createdAt: '2026-07-18T00:01:00.000Z',
        updatedAt: '2026-07-18T00:02:00.000Z',
      },
    ],
  };
}

describe('todoMapper', () => {
  it('maps a valid snapshot into a deeply detached domain value', () => {
    const payload = createSnapshotPayload();
    const snapshot = mapTodoSnapshotIpc(payload);

    expect(snapshot).toEqual(payload);
    expect(snapshot).not.toBe(payload);
    expect(snapshot.capabilities).not.toBe(payload.capabilities);
    expect(snapshot.items[0]).not.toBe(payload.items[0]);
  });

  it('accepts the Mock session-only persistence so both routes share one mapper', () => {
    const payload = createSnapshotPayload();
    const snapshot = mapTodoSnapshotIpc({
      ...payload,
      capabilities: { ...payload.capabilities, persistence: 'session-only' },
    });

    expect(snapshot.capabilities.persistence).toBe('session-only');
  });

  it.each([
    ['workspacePath', 7],
    ['workspacePath', null],
    ['revision', '3'],
    ['revision', null],
    ['items', {}],
    ['items', null],
  ])('rejects malformed snapshot field %s', (field, value) => {
    expectIpcMapperError(
      () => mapTodoSnapshotIpc({ ...createSnapshotPayload(), [field]: value }),
      { context: { context: 'todo snapshot', field } },
    );
  });

  it.each([[null], ['config'], [[]]])('rejects a non-record capabilities payload %s', (value) => {
    expectIpcMapperError(
      () => mapTodoSnapshotIpc({ ...createSnapshotPayload(), capabilities: value }),
      { context: { context: 'todo snapshot capabilities', field: 'payload' } },
    );
  });

  it.each([
    ['mutations', 'persisted'],
    ['execution', 'simulated'],
    ['persistence', 'database'],
    ['scope', 'application'],
  ])('rejects unsupported capability enum %s', (field, value) => {
    const payload = createSnapshotPayload();
    expectIpcMapperError(
      () => mapTodoSnapshotIpc({
        ...payload,
        capabilities: { ...payload.capabilities, [field]: value },
      }),
      { context: { context: 'todo snapshot capabilities', field, value } },
    );
  });

  it('rejects a capability record missing a required field', () => {
    const payload = createSnapshotPayload();
    const { scope: _scope, ...partial } = payload.capabilities;
    expectIpcMapperError(
      () => mapTodoSnapshotIpc({ ...payload, capabilities: partial }),
      { context: { context: 'todo snapshot capabilities', field: 'scope' } },
    );
  });

  it.each([
    ['id', 7],
    ['id', null],
    ['title', 12],
    ['description', null],
    ['status', 'blocked'],
    ['createdAt', 0],
    ['updatedAt', false],
  ])('rejects malformed item field %s', (field, value) => {
    const payload = createSnapshotPayload();
    expectIpcMapperError(
      () => mapTodoSnapshotIpc({
        ...payload,
        items: [{ ...payload.items[0], [field]: value }, payload.items[1]],
      }),
      { context: { context: 'todo snapshot item 0', field } },
    );
  });

  it('rejects a non-record item entry and a non-record snapshot payload', () => {
    const payload = createSnapshotPayload();
    expectIpcMapperError(
      () => mapTodoSnapshotIpc({ ...payload, items: [null] }),
      { context: { context: 'todo snapshot item 0', field: 'payload' } },
    );
    expectIpcMapperError(() => mapTodoSnapshotIpc('tauri'), {
      context: { context: 'todo snapshot', field: 'payload' },
    });
  });

  it('rejects domain invariants that survive field-level decoding', () => {
    const payload = createSnapshotPayload();
    expectIpcMapperError(
      () => mapTodoSnapshotIpc({ ...payload, revision: 0 }),
      { context: { context: 'todo snapshot' }, message: 'Invalid todo snapshot payload' },
    );
    // Items must remain in creation order.
    const items = [payload.items[1], payload.items[0]];
    expectIpcMapperError(
      () => mapTodoSnapshotIpc({ ...payload, items }),
    );
    // updatedAt preceding createdAt violates the domain rules.
    expectIpcMapperError(
      () => mapTodoSnapshotIpc({
        ...payload,
        items: [{
          ...payload.items[0],
          createdAt: '2026-07-18T00:02:00.000Z',
          updatedAt: '2026-07-18T00:01:00.000Z',
        }, payload.items[1]],
      }),
    );
    // Untrimmed title survives field decoding but violates the domain rules.
    expectIpcMapperError(
      () => mapTodoSnapshotIpc({
        ...payload,
        items: [{ ...payload.items[0], title: '  ' }, payload.items[1]],
      }),
    );
  });
});
