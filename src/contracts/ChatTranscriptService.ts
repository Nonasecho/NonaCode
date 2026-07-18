import type { ChatTranscriptInput, ChatTranscriptPage } from '../domain/chatTranscript';

export interface ChatTranscriptService {
  listMessages(input: ChatTranscriptInput): Promise<ChatTranscriptPage>;
}
