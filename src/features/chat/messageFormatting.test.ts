import { describe, expect, it } from 'vitest';
import { formatChatMessageTime } from './messageFormatting';

describe('formatChatMessageTime', () => {
  it('formats a valid ISO timestamp for the transcript locale', () => {
    expect(formatChatMessageTime('2026-07-18T00:00:00.000Z')).toMatch(/7.*18/);
  });

  it('preserves an invalid timestamp for defensive rendering', () => {
    expect(formatChatMessageTime('not-a-date')).toBe('not-a-date');
  });
});
