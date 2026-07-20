import type {
  LoadMessageBusInput,
  MessageBusSnapshot,
  SendMessageInput,
} from '../domain/messageBus';

export interface MessageBusService {
  loadMessages(input: LoadMessageBusInput): Promise<MessageBusSnapshot>;
  sendMessage(input: SendMessageInput): Promise<MessageBusSnapshot>;
}
