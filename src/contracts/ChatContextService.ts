import type { ChatComposerScopeInput } from '../domain/chatComposer';
import type {
  ChatContextCompactionInput,
  ChatContextCompactionListener,
  ChatContextCompactionResult,
  ChatContextScopeState,
} from '../domain/chatContext';

export interface ChatContextService {
  getScopeState(input: ChatComposerScopeInput): Promise<ChatContextScopeState>;
  compact(
    input: ChatContextCompactionInput,
    onUpdate: ChatContextCompactionListener,
  ): Promise<ChatContextCompactionResult>;
  followScope(input: ChatComposerScopeInput): Promise<ChatContextCompactionResult | null>;
}
