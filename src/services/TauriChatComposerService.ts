import { invoke } from '@tauri-apps/api/core';
import type { ChatComposerService } from '../contracts/ChatComposerService';
import type {
  ChatComposerAttachment,
  ChatComposerConfiguration,
  ChatComposerScopeInput,
  CreateAndSendChatMessageInput,
  CreateAndSendChatMessageResult,
  SendChatMessageInput,
  SendChatMessageResult,
  StageClipboardImageInput,
} from '../domain/chatComposer';
import type {
  ChatComposerScopeIpcArgs,
  CreateAndSendMessageIpcArgs,
  SendMessageIpcArgs,
  StageClipboardImageIpcArgs,
} from '../adapters/tauri/ipc/chatComposer';
import {
  mapChatComposerAttachmentIpc,
  mapChatComposerConfigurationIpc,
  mapCreateAndSendMessageResultIpc,
  mapSendMessageResultIpc,
} from '../adapters/tauri/mappers/chatComposerMapper';
import { AppError, type AppErrorCode } from '../shared/types';
import { normalizeServiceError } from '../adapters/tauri/errorNormalization';

const CHAT_COMPOSER_ERROR_MESSAGES: Record<AppErrorCode, string> = {
  NETWORK_ERROR: 'Chat composer operation failed',
  IPC_ERROR: 'Chat composer command failed',
  VALIDATION_ERROR: 'Chat composer input is invalid',
  NOT_FOUND: 'Requested chat composer scope was not found',
  CONFLICT: 'Chat composer command conflicts with current conversation state',
  PERMISSION_DENIED: 'Chat composer command was denied by the operating system',
  IO_ERROR: 'Chat composer command could not complete an I/O operation',
  UNSUPPORTED_OPERATION: 'Chat composer operation is unavailable',
  UNKNOWN_ERROR: 'Chat composer command failed',
};

export class TauriChatComposerService implements ChatComposerService {
  async loadConfiguration(input: ChatComposerScopeInput): Promise<ChatComposerConfiguration> {
    requireScope(input.workspacePath);
    const args: ChatComposerScopeIpcArgs = { input };
    try {
      const response: unknown = await invoke('chat_composer_load_configuration', args);
      const configuration = mapChatComposerConfigurationIpc(response);
      // Guard against a backend serving a different scope than the request so a
      // mismatched workspace or conversation cannot reach the application.
      if (
        configuration.workspacePath !== input.workspacePath
        || configuration.conversationId !== input.conversationId
      ) {
        throw new AppError('IPC_ERROR', CHAT_COMPOSER_ERROR_MESSAGES.IPC_ERROR);
      }
      return configuration;
    } catch (cause) {
      throw normalizeChatComposerError(cause);
    }
  }

  async sendMessage(input: SendChatMessageInput): Promise<SendChatMessageResult> {
    requireScope(input.workspacePath);
    const args: SendMessageIpcArgs = { input };
    try {
      const response: unknown = await invoke('chat_composer_send_message', args);
      return mapSendMessageResultIpc(response, input);
    } catch (cause) {
      throw normalizeChatComposerError(cause);
    }
  }

  async createAndSendMessage(
    input: CreateAndSendChatMessageInput,
  ): Promise<CreateAndSendChatMessageResult> {
    requireScope(input.workspacePath);
    const args: CreateAndSendMessageIpcArgs = { input };
    try {
      const response: unknown = await invoke('chat_composer_create_and_send_message', args);
      return mapCreateAndSendMessageResultIpc(response, input);
    } catch (cause) {
      throw normalizeChatComposerError(cause);
    }
  }

  async stageClipboardImage(input: StageClipboardImageInput): Promise<ChatComposerAttachment> {
    requireScope(input.workspacePath);
    const args: StageClipboardImageIpcArgs = { input };
    try {
      const response: unknown = await invoke('chat_composer_stage_clipboard_image', args);
      return mapChatComposerAttachmentIpc(response);
    } catch (cause) {
      throw normalizeChatComposerError(cause);
    }
  }
}

function requireScope(workspacePath: string): void {
  if (!workspacePath.trim()) {
    throw new AppError('VALIDATION_ERROR', 'Chat composer workspace path is required');
  }
}

function normalizeChatComposerError(error: unknown): AppError {
  return normalizeServiceError(error, CHAT_COMPOSER_ERROR_MESSAGES);
}
