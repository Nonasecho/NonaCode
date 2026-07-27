import { invoke } from '@tauri-apps/api/core';
import type { ConversationCatalogService } from '../contracts/ConversationCatalogService';
import type {
  ConversationDeleteResult,
  ConversationListInput,
  ConversationPage,
  ConversationScopedInput,
  ConversationSummary,
  CreateConversationInput,
  RenameConversationInput,
  SetConversationPinnedInput,
  SetConversationSharedInput,
} from '../domain/conversation';
import {
  mapConversationDeleteResultIpc,
  mapConversationPageIpc,
  mapConversationSummaryIpc,
} from '../adapters/tauri/mappers/conversationMapper';
import { AppError } from '../shared/types';

export class TauriConversationCatalogService implements ConversationCatalogService {
  async list(input: ConversationListInput): Promise<ConversationPage> {
    try {
      const response: unknown = await invoke('conversation_list', {
        workspacePath: input.workspacePath,
        cursor: input.cursor ?? null,
        limit: input.limit ?? null,
      });
      return mapConversationPageIpc(response);
    } catch (error) {
      throw AppError.fromUnknown(error, 'IPC_ERROR');
    }
  }

  async select(input: ConversationScopedInput): Promise<ConversationSummary> {
    return this.readSummary('conversation_select', {
      workspacePath: input.workspacePath,
      conversationId: input.conversationId,
    });
  }

  async create(input: CreateConversationInput): Promise<ConversationSummary> {
    return this.readSummary('conversation_create', {
      workspacePath: input.workspacePath,
      title: input.title ?? null,
    });
  }

  async rename(input: RenameConversationInput): Promise<ConversationSummary> {
    return this.readSummary('conversation_rename', {
      workspacePath: input.workspacePath,
      conversationId: input.conversationId,
      title: input.title,
    });
  }

  async delete(input: ConversationScopedInput): Promise<ConversationDeleteResult> {
    try {
      const response: unknown = await invoke('conversation_delete', {
        workspacePath: input.workspacePath,
        conversationId: input.conversationId,
      });
      return mapConversationDeleteResultIpc(response);
    } catch (error) {
      throw AppError.fromUnknown(error, 'IPC_ERROR');
    }
  }

  async setPinned(input: SetConversationPinnedInput): Promise<ConversationSummary> {
    return this.readSummary('conversation_set_pinned', {
      workspacePath: input.workspacePath,
      conversationId: input.conversationId,
      pinned: input.pinned,
    });
  }

  async setShared(input: SetConversationSharedInput): Promise<ConversationSummary> {
    return this.readSummary('conversation_set_shared', {
      workspacePath: input.workspacePath,
      conversationId: input.conversationId,
      shared: input.shared,
    });
  }

  private async readSummary(
    command: string,
    args: Record<string, unknown>,
  ): Promise<ConversationSummary> {
    try {
      const response: unknown = await invoke(command, args);
      return mapConversationSummaryIpc(response);
    } catch (error) {
      throw AppError.fromUnknown(error, 'IPC_ERROR');
    }
  }
}
