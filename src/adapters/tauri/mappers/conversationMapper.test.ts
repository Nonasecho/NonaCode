import { describe, expect, it } from 'vitest';
import { expectIpcMapperError } from '../../../test/tauriMapperTestUtils';
import {
  createConversationDeleteResultPayload,
  createConversationPagePayload,
  createConversationSummaryPayload,
} from '../../../test/tauriPayloadFixtures';
import {
  mapConversationDeleteResultIpc,
  mapConversationPageIpc,
  mapConversationSummaryIpc,
} from './conversationMapper';

describe('conversationMapper', () => {
  it('maps summary payloads into detached domain summaries', () => {
    const payload = createConversationSummaryPayload();
    const summary = mapConversationSummaryIpc(payload);

    expect(summary).toEqual(payload);
    expect(summary).not.toBe(payload);
  });

  it('maps page payloads into a detached domain page', () => {
    const payload = createConversationPagePayload();
    const page = mapConversationPageIpc(payload);

    expect(page).toEqual(payload);
    expect(page).not.toBe(payload);
    expect(page.items).not.toBe(payload.items);
    expect(page.items[0]).not.toBe(payload.items[0]);
  });

  it('maps delete result payloads', () => {
    const payload = createConversationDeleteResultPayload();
    expect(mapConversationDeleteResultIpc(payload)).toEqual(payload);
    expect(mapConversationDeleteResultIpc({
      removedConversationId: 'conversation-1',
      activeConversationId: 'conversation-2',
    })).toEqual({ removedConversationId: 'conversation-1', activeConversationId: 'conversation-2' });
  });

  it.each([
    ['id', 42],
    ['title', null],
    ['preview', undefined],
    ['createdAt', 7],
    ['updatedAt', false],
    ['unreadCount', 'many'],
    ['unreadCount', Number.NaN],
  ])('rejects malformed scalar field %s', (field, value) => {
    const payload: Record<string, unknown> = { ...createConversationSummaryPayload(), [field]: value };
    expectIpcMapperError(() => mapConversationSummaryIpc(payload), {
      context: { context: 'conversation summary', field },
    });
  });

  it('rejects a non-boolean pinned flag', () => {
    expectIpcMapperError(
      () => mapConversationSummaryIpc({ ...createConversationSummaryPayload(), pinned: 1 }),
      { context: { context: 'conversation summary', field: 'pinned' } },
    );
  });

  it('rejects unsupported share states', () => {
    expectIpcMapperError(
      () => mapConversationSummaryIpc({ ...createConversationSummaryPayload(), shareState: 'public' }),
      { context: { field: 'shareState', value: 'public' } },
    );
  });

  it('rejects wrong nullability on page fields', () => {
    expectIpcMapperError(
      () => mapConversationPageIpc({ ...createConversationPagePayload(), activeConversationId: 0 }),
      { context: { context: 'conversation page', field: 'activeConversationId' } },
    );
    expectIpcMapperError(
      () => mapConversationPageIpc({ ...createConversationPagePayload(), nextCursor: 4 }),
      { context: { context: 'conversation page', field: 'nextCursor' } },
    );
  });

  it.each([
    [{ ...createConversationPagePayload(), items: {} }, { context: 'conversation page', field: 'items' }],
    [{ ...createConversationPagePayload(), items: [null] }, { context: 'conversation page item 0', field: 'payload' }],
    [{
      ...createConversationPagePayload(),
      items: [{ ...createConversationSummaryPayload(), shareState: 'unknown' }],
    }, { context: 'conversation page item 0', field: 'shareState' }],
  ])('rejects invalid arrays, nested objects and nested enums', (payload, context) => {
    expectIpcMapperError(() => mapConversationPageIpc(payload), { context });
  });

  it('rejects non-object payloads', () => {
    expectIpcMapperError(() => mapConversationSummaryIpc('not-a-record'), {
      context: { context: 'conversation summary', field: 'payload' },
    });
    expectIpcMapperError(() => mapConversationDeleteResultIpc(null), {
      context: { context: 'conversation delete result', field: 'payload' },
    });
  });

  it('rejects missing delete result fields', () => {
    expectIpcMapperError(() => mapConversationDeleteResultIpc({ removedConversationId: 'x' }), {
      context: { context: 'conversation delete result', field: 'activeConversationId' },
    });
  });
});
