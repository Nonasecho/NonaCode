import { describe, expect, it } from 'vitest';
import {
  mapChatMessageIpc,
  mapChatTranscriptPageIpc,
} from './chatTranscriptMapper';
import {
  createChatAssistantMessagePayload,
  createChatTranscriptPagePayload,
  createChatUserMessagePayload,
} from '../../../test/tauriPayloadFixtures';

function assistantPayload(mutate: (payload: ReturnType<typeof createChatAssistantMessagePayload>) => void) {
  const payload = structuredClone(createChatAssistantMessagePayload());
  mutate(payload);
  return payload;
}

describe('chatTranscriptMapper', () => {
  it('maps a valid transcript page into detached domain data', () => {
    const payload = createChatTranscriptPagePayload();
    const page = mapChatTranscriptPageIpc(payload);

    expect(page).toEqual(createChatTranscriptPagePayload());
    expect(page).not.toBe(payload);
    expect(page.items).not.toBe(payload.items);
    expect(page.items[0]).not.toBe(payload.items[0]);
    expect(page.items[1].assistant).not.toBe(payload.items[1].assistant);
    expect(page.items[1].assistant?.usage).not.toBe(payload.items[1].assistant?.usage);
    expect(page.items[1].assistant?.toolCalls?.[0]).not.toBe(payload.items[1].assistant?.toolCalls?.[0]);
  });

  it('keeps optional assistant and toolCalls fields absent when omitted', () => {
    const user = mapChatMessageIpc(createChatUserMessagePayload());
    expect('assistant' in user).toBe(false);

    const withoutCalls = assistantPayload((payload) => {
      delete payload.assistant?.toolCalls;
    });
    const mapped = mapChatMessageIpc(withoutCalls);
    expect(mapped.assistant).toBeDefined();
    expect('toolCalls' in (mapped.assistant ?? {})).toBe(false);
  });

  it('maps dormant Auto Work audit fields in exact camelCase without affecting legacy payloads', () => {
    const payload = assistantPayload((message) => {
      Object.assign(message.assistant!, {
        taskPolicy: 'auto-work',
        taskConstraint: {
          requestedAction: 'execute',
          reviewPolicy: 'strict',
          writeAuthorization: 'explicitCommand',
        },
        startModelId: 'claude-sonnet',
        workPath: 'planExecute',
        phaseLog: [{
          attempt: 1,
          turnIndex: 0,
          phase: 'judge',
          providerId: 'anthropic',
          modelId: 'claude-sonnet',
          routeSource: 'explicitRole',
          startedAt: '2026-09-01T00:00:00Z',
          endedAt: null,
          status: 'running',
          usage: null,
          workPath: 'planExecute',
          reviewDepth: 'strict',
          decisionSource: 'exact',
          warningCode: null,
        }],
        requestPayload: {
          attempt: 1,
          turnIndex: 0,
          phase: 'judge',
          providerId: 'anthropic',
          modelId: 'claude-sonnet',
          system: null,
          mode: 'agent',
          tools: [],
          messages: [],
          triggerExcerpt: 'implement',
        },
        stopReason: 'stop',
      });
    });
    const mapped = mapChatMessageIpc(payload).assistant;
    expect(mapped).toMatchObject({
      taskPolicy: 'auto-work',
      startModelId: 'claude-sonnet',
      workPath: 'planExecute',
      requestPayload: { phase: 'judge', modelId: 'claude-sonnet' },
      stopReason: 'stop',
    });
    expect(mapped?.taskConstraint).not.toBe(payload.assistant?.taskConstraint);
    expect(mapped?.phaseLog).not.toBe(payload.assistant?.phaseLog);
    expect(mapped?.requestPayload).not.toBe(payload.assistant?.requestPayload);
  });

  it('accepts a future Auto Work assistant snapshot without legacy modeId', () => {
    const payload = assistantPayload((message) => {
      delete message.assistant?.modeId;
      Object.assign(message.assistant!, {
        taskPolicy: 'auto-work',
        taskConstraint: {
          requestedAction: 'answer',
          reviewPolicy: 'auto',
          writeAuthorization: 'notGranted',
        },
        startModelId: 'gpt-5-codex',
        workPath: 'direct',
      });
    });

    const assistant = mapChatMessageIpc(payload).assistant;
    expect(assistant?.modeId).toBeUndefined();
    expect(assistant).toMatchObject({ taskPolicy: 'auto-work', workPath: 'direct' });
  });

  it('maps attachment metadata onto user messages and keeps them absent otherwise', () => {
    const payload = createChatUserMessagePayload();
    payload.attachments = [
      { sha256: 'ab'.repeat(32), name: 'diagram.png', mediaType: 'image/png' },
      { sha256: 'cd'.repeat(32), name: 'photo.jpg', mediaType: 'image/jpeg' },
    ];
    const mapped = mapChatMessageIpc(payload);
    expect(mapped.attachments).toEqual([
      { sha256: 'ab'.repeat(32), name: 'diagram.png', mediaType: 'image/png' },
      { sha256: 'cd'.repeat(32), name: 'photo.jpg', mediaType: 'image/jpeg' },
    ]);
    expect(mapped.attachments).not.toBe(payload.attachments);
    expect(mapped.attachments?.[0]).not.toBe(payload.attachments[0]);

    const plain = mapChatMessageIpc(createChatUserMessagePayload());
    expect('attachments' in plain).toBe(false);
  });

  it('maps nullable assistant fields as nulls', () => {
    const nullable = assistantPayload((payload) => {
      payload.assistant!.usage = null;
      payload.assistant!.endedAt = null;
      payload.assistant!.error = null;
      payload.assistant!.toolCalls![0].decidedAt = null;
      payload.assistant!.toolCalls![0].startedAt = null;
      payload.assistant!.toolCalls![0].endedAt = null;
      payload.assistant!.toolCalls![0].result = null;
    });
    const mapped = mapChatMessageIpc(nullable);
    expect(mapped.assistant).toMatchObject({ usage: null, endedAt: null, error: null });
    expect(mapped.assistant?.toolCalls?.[0]).toMatchObject({
      decidedAt: null,
      startedAt: null,
      endedAt: null,
      result: null,
    });
  });

  it.each([
    ['non-object payload', () => mapChatTranscriptPageIpc('page')],
    ['missing workspacePath', () => {
      const payload = structuredClone(createChatTranscriptPagePayload());
      delete (payload as unknown as Record<string, unknown>).workspacePath;
      return mapChatTranscriptPageIpc(payload);
    }],
    ['non-array items', () => {
      const payload = { ...createChatTranscriptPagePayload(), items: {} };
      return mapChatTranscriptPageIpc(payload);
    }],
    ['non-string olderCursor', () => {
      const payload = { ...createChatTranscriptPagePayload(), olderCursor: 4 };
      return mapChatTranscriptPageIpc(payload);
    }],
    ['non-number total', () => {
      const payload = { ...createChatTranscriptPagePayload(), total: '2' };
      return mapChatTranscriptPageIpc(payload);
    }],
    ['invalid message role', () => {
      const payload = { ...createChatUserMessagePayload(), role: 'system' };
      return mapChatMessageIpc(payload);
    }],
    ['non-number sequence', () => {
      const payload = { ...createChatUserMessagePayload(), sequence: '1' };
      return mapChatMessageIpc(payload);
    }],
    ['null assistant', () => {
      const payload = { ...createChatUserMessagePayload(), assistant: null };
      return mapChatMessageIpc(payload);
    }],
    ['invalid assistant status', () => mapChatMessageIpc(assistantPayload((payload) => {
      payload.assistant!.status = 'exploded';
    }))],
    ['invalid assistant modeId', () => mapChatMessageIpc(assistantPayload((payload) => {
      payload.assistant!.modeId = 'debug';
    }))],
    ['missing assistant usage', () => mapChatMessageIpc(assistantPayload((payload) => {
      delete (payload.assistant as unknown as Record<string, unknown>).usage;
    }))],
    ['non-number usage tokens', () => mapChatMessageIpc(assistantPayload((payload) => {
      (payload.assistant!.usage as unknown as Record<string, unknown>).totalTokens = '30';
    }))],
    ['wrong assistant endedAt nullability', () => mapChatMessageIpc(assistantPayload((payload) => {
      (payload.assistant as unknown as Record<string, unknown>).endedAt = 5;
    }))],
    ['non-array toolCalls', () => mapChatMessageIpc(assistantPayload((payload) => {
      (payload.assistant as unknown as Record<string, unknown>).toolCalls = {};
    }))],
    ['invalid tool call status', () => mapChatMessageIpc(assistantPayload((payload) => {
      payload.assistant!.toolCalls![0].status = 'paused';
    }))],
    ['invalid nested tool definition', () => mapChatMessageIpc(assistantPayload((payload) => {
      (payload.assistant!.toolCalls![0] as unknown as Record<string, unknown>).tool = 'fs.read';
    }))],
    ['non-boolean input field sensitivity', () => mapChatMessageIpc(assistantPayload((payload) => {
      (payload.assistant!.toolCalls![0].inputFields[0] as unknown as Record<string, unknown>).sensitive = 'no';
    }))],
    ['invalid tool result kind', () => mapChatMessageIpc(assistantPayload((payload) => {
      payload.assistant!.toolCalls![0].result!.kind = 'partial';
    }))],
    ['missing tool result', () => mapChatMessageIpc(assistantPayload((payload) => {
      delete (payload.assistant!.toolCalls![0] as unknown as Record<string, unknown>).result;
    }))],
  ])('rejects a malformed payload: %s', (_label, action) => {
    expect(action).toThrowError(expect.objectContaining({ code: 'IPC_ERROR' }));
  });
});
