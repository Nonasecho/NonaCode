import type { ConversationCatalogService } from '../../contracts/ConversationCatalogService';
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
} from '../../domain/conversation';
import { AppError } from '../../shared/types';

export class ConversationCatalogController {
  private activeWorkspacePath: string | null = null;
  private requestEpoch = 0;

  constructor(private readonly service: ConversationCatalogService) {}

  setActiveWorkspacePath(path: string | null): void {
    if (path === this.activeWorkspacePath) {
      return;
    }
    this.activeWorkspacePath = path;
    this.requestEpoch += 1;
  }

  getActiveWorkspacePath(): string | null {
    return this.activeWorkspacePath;
  }

  list(input: ConversationListInput): Promise<ConversationPage | null> {
    return this.runScoped(input.workspacePath, () => this.service.list(input));
  }

  select(input: ConversationScopedInput): Promise<ConversationSummary | null> {
    return this.runScoped(input.workspacePath, () => this.service.select(input));
  }

  create(input: CreateConversationInput): Promise<ConversationSummary | null> {
    return this.runScoped(input.workspacePath, () => this.service.create(input));
  }

  rename(input: RenameConversationInput): Promise<ConversationSummary | null> {
    return this.runScoped(input.workspacePath, () => this.service.rename(input));
  }

  delete(input: ConversationScopedInput): Promise<ConversationDeleteResult | null> {
    return this.runScoped(input.workspacePath, () => this.service.delete(input));
  }

  setPinned(input: SetConversationPinnedInput): Promise<ConversationSummary | null> {
    return this.runScoped(input.workspacePath, () => this.service.setPinned(input));
  }

  setShared(input: SetConversationSharedInput): Promise<ConversationSummary | null> {
    return this.runScoped(input.workspacePath, () => this.service.setShared(input));
  }

  getGitBinding(input: ConversationScopedInput): Promise<ConversationGitBinding | null> {
    const fn = this.service.getGitBinding;
    if (!fn) return Promise.resolve(null);
    return this.runScoped(input.workspacePath, () => fn.call(this.service, input));
  }

  provisionWorktree(input: ProvisionConversationWorktreeInput): Promise<ConversationGitBinding | null> {
    const fn = this.service.provisionWorktree;
    if (!fn) return Promise.resolve(null);
    return this.runScoped(input.workspacePath, () => fn.call(this.service, input));
  }

  releaseWorktree(input: ReleaseConversationWorktreeInput): Promise<ConversationGitBinding | null> {
    const fn = this.service.releaseWorktree;
    if (!fn) return Promise.resolve(null);
    return this.runScoped(input.workspacePath, () => fn.call(this.service, input));
  }

  mergeWorktree(input: ConversationScopedInput): Promise<ConversationGitBinding | null> {
    const fn = this.service.mergeWorktree;
    if (!fn) return Promise.resolve(null);
    return this.runScoped(input.workspacePath, () => fn.call(this.service, input));
  }

  async resetCliSession(input: ConversationScopedInput): Promise<boolean> {
    const fn = this.service.resetCliSession;
    if (!fn) return false;
    const res = await this.runScoped(input.workspacePath, async () => {
      await fn.call(this.service, input);
      return true;
    });
    return Boolean(res);
  }

  private async runScoped<T>(workspacePath: string, operation: () => Promise<T>): Promise<T | null> {
    if (this.activeWorkspacePath !== workspacePath) {
      throw new AppError('VALIDATION_ERROR', 'Conversation request is outside the active workspace', {
        expectedWorkspacePath: this.activeWorkspacePath,
        requestedWorkspacePath: workspacePath,
      });
    }

    const epoch = ++this.requestEpoch;
    try {
      const result = await operation();
      if (epoch !== this.requestEpoch || this.activeWorkspacePath !== workspacePath) {
        return null;
      }
      return result;
    } catch (error) {
      if (epoch !== this.requestEpoch || this.activeWorkspacePath !== workspacePath) {
        return null;
      }
      throw error;
    }
  }
}
