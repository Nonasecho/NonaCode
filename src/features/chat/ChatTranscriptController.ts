import type { ChatTranscriptService } from '../../contracts/ChatTranscriptService';
import type { ChatTranscriptInput, ChatTranscriptPage } from '../../domain/chatTranscript';
import { AppError } from '../../shared/types';

export class ChatTranscriptController {
  private activeWorkspacePath: string | null = null;
  private activeConversationId: string | null = null;
  private requestEpoch = 0;

  constructor(private readonly service: ChatTranscriptService) {}

  setActiveScope(workspacePath: string | null, conversationId: string | null): void {
    if (
      workspacePath === this.activeWorkspacePath &&
      conversationId === this.activeConversationId
    ) {
      return;
    }
    this.activeWorkspacePath = workspacePath;
    this.activeConversationId = conversationId;
    this.requestEpoch += 1;
  }

  cancelPending(): void {
    this.requestEpoch += 1;
  }

  async listMessages(input: ChatTranscriptInput): Promise<ChatTranscriptPage | null> {
    this.assertActiveScope(input);
    const epoch = ++this.requestEpoch;
    try {
      const page = await this.service.listMessages(input);
      if (!this.isCurrent(epoch, input)) {
        return null;
      }
      validatePage(page, input);
      return page;
    } catch (error) {
      if (!this.isCurrent(epoch, input)) {
        return null;
      }
      throw error;
    }
  }

  private assertActiveScope(input: ChatTranscriptInput): void {
    if (
      input.workspacePath !== this.activeWorkspacePath ||
      input.conversationId !== this.activeConversationId
    ) {
      throw new AppError('VALIDATION_ERROR', 'Chat transcript request is outside the active scope', {
        expectedWorkspacePath: this.activeWorkspacePath,
        expectedConversationId: this.activeConversationId,
        requestedWorkspacePath: input.workspacePath,
        requestedConversationId: input.conversationId,
      });
    }
  }

  private isCurrent(epoch: number, input: ChatTranscriptInput): boolean {
    return epoch === this.requestEpoch &&
      input.workspacePath === this.activeWorkspacePath &&
      input.conversationId === this.activeConversationId;
  }
}

function validatePage(page: ChatTranscriptPage, input: ChatTranscriptInput): void {
  const invalidScope = page.workspacePath !== input.workspacePath || page.conversationId !== input.conversationId;
  const identities = new Set<string>();
  let previousSequence = -Infinity;
  let invalidItems = false;

  for (const message of page.items) {
    const identity = `${message.workspacePath}\u0000${message.conversationId}\u0000${message.id}`;
    if (
      message.workspacePath !== input.workspacePath ||
      message.conversationId !== input.conversationId ||
      identities.has(identity) ||
      message.sequence <= previousSequence
    ) {
      invalidItems = true;
      break;
    }
    identities.add(identity);
    previousSequence = message.sequence;
  }

  if (invalidScope || invalidItems || page.total < page.items.length) {
    throw new AppError('IPC_ERROR', 'Chat transcript service returned an invalid page');
  }
}
