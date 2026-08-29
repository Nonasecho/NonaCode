import { describe, expect, it } from 'vitest';
import {
  CONVERSATION_TITLE_MAX_CHARS,
  conversationMarqueeText,
  conversationTitleFromFirstMessage,
  DEFAULT_CONVERSATION_PREVIEW,
  DEFAULT_CONVERSATION_TITLE,
} from './conversation';

describe('conversationTitleFromFirstMessage', () => {
  it('trims and collapses whitespace from the first message', () => {
    expect(conversationTitleFromFirstMessage('  移除右侧边栏重复的工具选项  ')).toBe(
      '移除右侧边栏重复的工具选项',
    );
    expect(conversationTitleFromFirstMessage('hello\n\nworld')).toBe('hello world');
  });

  it('falls back to the default title when the message is empty', () => {
    expect(conversationTitleFromFirstMessage('   ')).toBe(DEFAULT_CONVERSATION_TITLE);
  });

  it('truncates long messages with an ellipsis', () => {
    const content = `围绕当前功能继续头脑风暴，收敛到可实现的 MVP 步骤并且补充更多细节${'。'.repeat(20)}`;
    const title = conversationTitleFromFirstMessage(content);
    expect(Array.from(title).length).toBe(CONVERSATION_TITLE_MAX_CHARS + 1);
    expect(title.endsWith('…')).toBe(true);
    expect(title.startsWith('围绕当前功能继续头脑风暴')).toBe(true);
  });
});

describe('conversationMarqueeText', () => {
  it('uses the first-message preview when it is real user input', () => {
    expect(conversationMarqueeText({
      title: '缩略标题',
      preview: '  移除右侧边栏重复的工具选项\n并继续说明  ',
    })).toBe('移除右侧边栏重复的工具选项 并继续说明');
  });

  it('falls back to the title when preview is the empty-conversation placeholder', () => {
    expect(conversationMarqueeText({
      title: '新建会话',
      preview: DEFAULT_CONVERSATION_PREVIEW,
    })).toBe('新建会话');
  });
});
