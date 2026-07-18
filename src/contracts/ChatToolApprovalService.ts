import type {
  ChatToolDecisionInput,
  ChatToolDecisionResult,
  ChatToolScopeInput,
  ChatToolScopeState,
  ChatToolFollowInput,
} from '../domain/chatTools';
import type { ChatStreamingListener, ChatStreamingResult } from '../domain/chatStreaming';

export interface ChatToolApprovalService {
  getScopeState(input: ChatToolScopeInput): Promise<ChatToolScopeState>;
  followScope(input: ChatToolFollowInput, onUpdate: ChatStreamingListener): Promise<ChatStreamingResult | null>;
  decideToolCall(input: ChatToolDecisionInput): Promise<ChatToolDecisionResult>;
}
