import { invoke } from '@tauri-apps/api/core';
import type { ChatTranscriptService } from '../contracts/ChatTranscriptService';
import type { ChatTranscriptInput, ChatTranscriptPage } from '../domain/chatTranscript';
import { mapChatTranscriptPageIpc } from '../adapters/tauri/mappers/chatTranscriptMapper';
import { AppError } from '../shared/types';

export class TauriChatTranscriptService implements ChatTranscriptService {
  async listMessages(input: ChatTranscriptInput): Promise<ChatTranscriptPage> {
    try {
      const response: unknown = await invoke('chat_transcript_list_messages', {
        workspacePath: input.workspacePath,
        conversationId: input.conversationId,
        cursor: input.cursor ?? null,
        limit: input.limit ?? null,
      });
      return mapChatTranscriptPageIpc(response);
    } catch (error) {
      throw AppError.fromUnknown(error, 'IPC_ERROR');
    }
  }
}
