import { invoke } from '@tauri-apps/api/core';
import type { ConversationCatalogService } from '../contracts/ConversationCatalogService';
import type {
  ConversationDeleteResult,
  ConversationGitBinding,
  ConversationListInput,
  ConversationPage,
  ConversationScopedInput,
  ConversationSummary,
  CreateConversationInput,
  ProvisionConversationWorktreeInput,
  ReleaseConversationWorktreeInput,
  RenameConversationInput,
  SetConversationPinnedInput,
  SetConversationSharedInput,
} from '../domain/conversation';
import {
  mapConversationDeleteResultIpc,
  mapConversationGitBindingIpc,
  mapConversationPageIpc,
  mapConversationSummaryIpc,
} from '../adapters/tauri/mappers/conversationMapper';
import { toIpcError } from '../adapters/tauri/invokeAndMap';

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
      throw toIpcError(error);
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
      throw toIpcError(error);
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

  async getGitBinding(input: ConversationScopedInput): Promise<ConversationGitBinding> {
    try {
      const response: unknown = await invoke('conversation_git_binding_get', {
        workspacePath: input.workspacePath,
        conversationId: input.conversationId,
      });
      return mapConversationGitBindingIpc(response);
    } catch (error) {
      throw toIpcError(error);
    }
  }

  async provisionWorktree(input: ProvisionConversationWorktreeInput): Promise<ConversationGitBinding> {
    try {
      const response: unknown = await invoke('conversation_worktree_provision', {
        workspacePath: input.workspacePath,
        conversationId: input.conversationId,
        branchName: input.branchName ?? null,
      });
      return mapConversationGitBindingIpc(response);
    } catch (error) {
      throw toIpcError(error);
    }
  }

  async releaseWorktree(input: ReleaseConversationWorktreeInput): Promise<ConversationGitBinding> {
    try {
      const response: unknown = await invoke('conversation_worktree_release', {
        workspacePath: input.workspacePath,
        conversationId: input.conversationId,
        force: input.force ?? false,
      });
      return mapConversationGitBindingIpc(response);
    } catch (error) {
      throw toIpcError(error);
    }
  }

  async mergeWorktree(input: ConversationScopedInput): Promise<ConversationGitBinding> {
    try {
      const response: unknown = await invoke('conversation_worktree_merge', {
        workspacePath: input.workspacePath,
        conversationId: input.conversationId,
      });
      return mapConversationGitBindingIpc(response);
    } catch (error) {
      throw toIpcError(error);
    }
  }

  async resetCliSession(input: ConversationScopedInput): Promise<void> {
    try {
      await invoke('conversation_reset_cli_session', {
        workspacePath: input.workspacePath,
        conversationId: input.conversationId,
      });
    } catch (error) {
      throw toIpcError(error);
    }
  }

  private async readSummary(
    command: string,
    args: Record<string, unknown>,
  ): Promise<ConversationSummary> {
    try {
      const response: unknown = await invoke(command, args);
      return mapConversationSummaryIpc(response);
    } catch (error) {
      throw toIpcError(error);
    }
  }
}

