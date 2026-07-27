import { describe, expect, it } from 'vitest';
import { AppError } from '../../../shared/types';
import { mapHistoryMessageSegment, mapHistorySearchPage } from './historySearchMapper';

describe('historySearchMapper', () => {
  describe('mapHistorySearchPage', () => {
    it('maps valid payload', () => {
      const payload = {
        workspacePath: '/test/workspace',
        query: 'test query',
        conversationId: 'conv1',
        items: [
          {
            messageId: 'msg1',
            conversationId: 'conv1',
            conversationTitle: 'Test Conversation',
            role: 'user',
            createdAt: '2024-01-01T00:00:00Z',
            snippet: {
              text: 'Hello world',
              matchStart: 6,
              matchEnd: 11,
            },
            locator: {
              conversationId: 'conv1',
              messageId: 'msg1',
              sequence: 0,
            },
          },
        ],
        nextCursor: '3',
        total: 10,
      };

      const result = mapHistorySearchPage(payload);

      expect(result.workspacePath).toBe('/test/workspace');
      expect(result.query).toBe('test query');
      expect(result.conversationId).toBe('conv1');
      expect(result.items).toHaveLength(1);
      expect(result.items[0].messageId).toBe('msg1');
      expect(result.items[0].snippet.text).toBe('Hello world');
      expect(result.items[0].snippet.matchStart).toBe(6);
      expect(result.items[0].snippet.matchEnd).toBe(11);
      expect(result.nextCursor).toBe('3');
      expect(result.total).toBe(10);
    });

    it('maps null conversationId and nextCursor', () => {
      const payload = {
        workspacePath: '/test',
        query: 'test',
        conversationId: null,
        items: [],
        nextCursor: null,
        total: 0,
      };

      const result = mapHistorySearchPage(payload);

      expect(result.conversationId).toBeNull();
      expect(result.nextCursor).toBeNull();
      expect(result.items).toHaveLength(0);
    });

    it('throws on missing workspacePath', () => {
      const payload = {
        query: 'test',
        conversationId: null,
        items: [],
        nextCursor: null,
        total: 0,
      };

      expect(() => mapHistorySearchPage(payload)).toThrow(AppError);
      expect(() => mapHistorySearchPage(payload)).toThrow('Expected string at workspacePath');
    });

    it('throws on missing query', () => {
      const payload = {
        workspacePath: '/test',
        conversationId: null,
        items: [],
        nextCursor: null,
        total: 0,
      };

      expect(() => mapHistorySearchPage(payload)).toThrow(AppError);
      expect(() => mapHistorySearchPage(payload)).toThrow('Expected string at query');
    });

    it('throws on non-array items', () => {
      const payload = {
        workspacePath: '/test',
        query: 'test',
        conversationId: null,
        items: 'not an array',
        nextCursor: null,
        total: 0,
      };

      expect(() => mapHistorySearchPage(payload)).toThrow(AppError);
      expect(() => mapHistorySearchPage(payload)).toThrow('Expected array at items');
    });

    it('throws on non-number total', () => {
      const payload = {
        workspacePath: '/test',
        query: 'test',
        conversationId: null,
        items: [],
        nextCursor: null,
        total: '0',
      };

      expect(() => mapHistorySearchPage(payload)).toThrow(AppError);
      expect(() => mapHistorySearchPage(payload)).toThrow('Expected number at total');
    });

    it('throws on invalid role', () => {
      const payload = {
        workspacePath: '/test',
        query: 'test',
        conversationId: null,
        items: [
          {
            messageId: 'msg1',
            conversationId: 'conv1',
            conversationTitle: 'Test',
            role: 'system',
            createdAt: '2024-01-01T00:00:00Z',
            snippet: {
              text: 'test',
              matchStart: 0,
              matchEnd: 4,
            },
            locator: {
              conversationId: 'conv1',
              messageId: 'msg1',
              sequence: 0,
            },
          },
        ],
        nextCursor: null,
        total: 1,
      };

      expect(() => mapHistorySearchPage(payload)).toThrow(AppError);
      expect(() => mapHistorySearchPage(payload)).toThrow("Invalid role at items[0].role");
    });

    it('throws on missing snippet.text', () => {
      const payload = {
        workspacePath: '/test',
        query: 'test',
        conversationId: null,
        items: [
          {
            messageId: 'msg1',
            conversationId: 'conv1',
            conversationTitle: 'Test',
            role: 'user',
            createdAt: '2024-01-01T00:00:00Z',
            snippet: {
              matchStart: 0,
              matchEnd: 4,
            },
            locator: {
              conversationId: 'conv1',
              messageId: 'msg1',
              sequence: 0,
            },
          },
        ],
        nextCursor: null,
        total: 1,
      };

      expect(() => mapHistorySearchPage(payload)).toThrow(AppError);
      expect(() => mapHistorySearchPage(payload)).toThrow('Expected string at items[0].snippet.text');
    });

    it('throws on non-number snippet.matchStart', () => {
      const payload = {
        workspacePath: '/test',
        query: 'test',
        conversationId: null,
        items: [
          {
            messageId: 'msg1',
            conversationId: 'conv1',
            conversationTitle: 'Test',
            role: 'user',
            createdAt: '2024-01-01T00:00:00Z',
            snippet: {
              text: 'test',
              matchStart: '0',
              matchEnd: 4,
            },
            locator: {
              conversationId: 'conv1',
              messageId: 'msg1',
              sequence: 0,
            },
          },
        ],
        nextCursor: null,
        total: 1,
      };

      expect(() => mapHistorySearchPage(payload)).toThrow(AppError);
      expect(() => mapHistorySearchPage(payload)).toThrow('Expected number at items[0].snippet.matchStart');
    });

    it('throws on missing locator.sequence', () => {
      const payload = {
        workspacePath: '/test',
        query: 'test',
        conversationId: null,
        items: [
          {
            messageId: 'msg1',
            conversationId: 'conv1',
            conversationTitle: 'Test',
            role: 'user',
            createdAt: '2024-01-01T00:00:00Z',
            snippet: {
              text: 'test',
              matchStart: 0,
              matchEnd: 4,
            },
            locator: {
              conversationId: 'conv1',
              messageId: 'msg1',
            },
          },
        ],
        nextCursor: null,
        total: 1,
      };

      expect(() => mapHistorySearchPage(payload)).toThrow(AppError);
      expect(() => mapHistorySearchPage(payload)).toThrow('Expected number at items[0].locator.sequence');
    });
  });

  describe('mapHistoryMessageSegment', () => {
    it('maps valid payload', () => {
      const payload = {
        workspacePath: '/test',
        conversationId: 'conv1',
        conversationTitle: 'Test Conversation',
        targetMessageId: 'msg2',
        messages: [
          {
            id: 'msg1',
            workspacePath: '/test',
            conversationId: 'conv1',
            role: 'user',
            content: 'Hello',
            createdAt: '2024-01-01T00:00:00Z',
            sequence: 0,
          },
          {
            id: 'msg2',
            workspacePath: '/test',
            conversationId: 'conv1',
            role: 'assistant',
            content: 'Hi',
            createdAt: '2024-01-01T00:01:00Z',
            sequence: 1,
          },
        ],
      };

      const result = mapHistoryMessageSegment(payload);

      expect(result.workspacePath).toBe('/test');
      expect(result.conversationId).toBe('conv1');
      expect(result.conversationTitle).toBe('Test Conversation');
      expect(result.targetMessageId).toBe('msg2');
      expect(result.messages).toHaveLength(2);
      expect(result.messages[0].id).toBe('msg1');
      expect(result.messages[0].role).toBe('user');
      expect(result.messages[1].id).toBe('msg2');
      expect(result.messages[1].role).toBe('assistant');
    });

    it('throws on missing workspacePath', () => {
      const payload = {
        conversationId: 'conv1',
        conversationTitle: 'Test',
        targetMessageId: 'msg1',
        messages: [],
      };

      expect(() => mapHistoryMessageSegment(payload)).toThrow(AppError);
      expect(() => mapHistoryMessageSegment(payload)).toThrow('Expected string at workspacePath');
    });

    it('throws on missing conversationTitle', () => {
      const payload = {
        workspacePath: '/test',
        conversationId: 'conv1',
        targetMessageId: 'msg1',
        messages: [],
      };

      expect(() => mapHistoryMessageSegment(payload)).toThrow(AppError);
      expect(() => mapHistoryMessageSegment(payload)).toThrow('Expected string at conversationTitle');
    });

    it('throws on non-array messages', () => {
      const payload = {
        workspacePath: '/test',
        conversationId: 'conv1',
        conversationTitle: 'Test',
        targetMessageId: 'msg1',
        messages: 'not an array',
      };

      expect(() => mapHistoryMessageSegment(payload)).toThrow(AppError);
      expect(() => mapHistoryMessageSegment(payload)).toThrow('Expected array at messages');
    });

    it('throws on invalid message role', () => {
      const payload = {
        workspacePath: '/test',
        conversationId: 'conv1',
        conversationTitle: 'Test',
        targetMessageId: 'msg1',
        messages: [
          {
            id: 'msg1',
            workspacePath: '/test',
            conversationId: 'conv1',
            role: 'invalid',
            content: 'test',
            createdAt: '2024-01-01T00:00:00Z',
            sequence: 0,
          },
        ],
      };

      expect(() => mapHistoryMessageSegment(payload)).toThrow(AppError);
      expect(() => mapHistoryMessageSegment(payload)).toThrow('Invalid role at messages[0].role');
    });

    it('throws on missing message.content', () => {
      const payload = {
        workspacePath: '/test',
        conversationId: 'conv1',
        conversationTitle: 'Test',
        targetMessageId: 'msg1',
        messages: [
          {
            id: 'msg1',
            workspacePath: '/test',
            conversationId: 'conv1',
            role: 'user',
            createdAt: '2024-01-01T00:00:00Z',
            sequence: 0,
          },
        ],
      };

      expect(() => mapHistoryMessageSegment(payload)).toThrow(AppError);
      expect(() => mapHistoryMessageSegment(payload)).toThrow('Expected string at messages[0].content');
    });

    it('throws on non-number message.sequence', () => {
      const payload = {
        workspacePath: '/test',
        conversationId: 'conv1',
        conversationTitle: 'Test',
        targetMessageId: 'msg1',
        messages: [
          {
            id: 'msg1',
            workspacePath: '/test',
            conversationId: 'conv1',
            role: 'user',
            content: 'test',
            createdAt: '2024-01-01T00:00:00Z',
            sequence: '0',
          },
        ],
      };

      expect(() => mapHistoryMessageSegment(payload)).toThrow(AppError);
      expect(() => mapHistoryMessageSegment(payload)).toThrow('Expected number at messages[0].sequence');
    });
  });
});
