import type {
  ChatResponseActionInput,
  ChatStreamingListener,
  ChatStreamingResult,
  StartChatResponseInput,
} from '../domain/chatStreaming';

export interface ChatStreamingService {
  startResponse(
    input: StartChatResponseInput,
    onUpdate: ChatStreamingListener,
  ): Promise<ChatStreamingResult>;
  stopResponse(input: ChatResponseActionInput): Promise<ChatStreamingResult>;
  retryResponse(
    input: ChatResponseActionInput,
    onUpdate: ChatStreamingListener,
  ): Promise<ChatStreamingResult>;
}
