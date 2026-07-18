import { describe, expect, it } from 'vitest';
import {
  chatComposerScopeInput,
  chatComposerScopeKey,
  sendChatMessageInput,
  type ChatComposerContext,
} from './chatComposer';

describe('chat composer domain helpers', () => {
  it('creates unambiguous workspace/conversation scope values', () => {
    expect(chatComposerScopeInput('/workspace/a', 'conversation-1')).toEqual({
      workspacePath: '/workspace/a',
      conversationId: 'conversation-1',
    });
    expect(chatComposerScopeKey('/workspace/a', 'bc')).not.toBe(
      chatComposerScopeKey('/workspace/ab', 'c'),
    );
  });

  it('detaches attachment context when creating a send input', () => {
    const context: ChatComposerContext = {
      workingDirectory: '/workspace/a',
      modelId: 'model-1',
      modeId: 'agent',
      attachments: [{
        id: 'attachment-1',
        name: 'README.md',
        path: '/workspace/a/README.md',
        mimeType: 'text/markdown',
        sizeBytes: 1_024,
      }],
    };

    const input = sendChatMessageInput('/workspace/a', 'conversation-1', 'message', context);
    input.context.attachments[0].name = 'mutated.md';
    expect(context.attachments[0].name).toBe('README.md');
  });
});
