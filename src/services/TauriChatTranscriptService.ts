import type { ChatTranscriptService } from '../contracts/ChatTranscriptService';
import type { ChatTranscriptInput, ChatTranscriptPage } from '../domain/chatTranscript';
import { mapChatTranscriptPageIpc } from '../adapters/tauri/mappers/chatTranscriptMapper';
import { invokeAndMap } from '../adapters/tauri/invokeAndMap';

export class TauriChatTranscriptService implements ChatTranscriptService {
  async listMessages(input: ChatTranscriptInput): Promise<ChatTranscriptPage> {
    return invokeAndMap<unknown, ChatTranscriptPage>('chat_transcript_list_messages', mapChatTranscriptPageIpc, {
        workspacePath: input.workspacePath,
        conversationId: input.conversationId,
        cursor: input.cursor ?? null,
        limit: input.limit ?? null,
      });
  }
}
