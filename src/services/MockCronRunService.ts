import type { ChatComposerService } from '../contracts/ChatComposerService';
import type { ConversationCatalogService } from '../contracts/ConversationCatalogService';
import type { CronRunService } from '../contracts/CronRunService';
import {
  chatComposerScopeInput,
  sendChatMessageInput,
  type ChatComposerConfiguration,
  type SendChatMessageResult,
} from '../domain/chatComposer';
import {
  conversationScopedInput,
  createConversationInput,
  type ConversationSummary,
} from '../domain/conversation';
import {
  cloneCronRunHandoffInput,
  cloneCronRunHandoffResult,
  cloneCronRunMutationInput,
  cloneCronRunMutationResult,
  createCronRunFilter,
  cronRunCorrespondenceError,
  cronRunFilterValidationError,
  cronRunHandoffCorrespondenceError,
  cronRunHandoffInputValidationError,
  cronRunHandoffResultValidationError,
  cronRunInputValidationError,
  cronRunMutationResultValidationError,
  cronRunSnapshotValidationError,
  type CronRunHandoffInput,
  type CronRunInput,
  type CronRunMutationInput,
  type CronRunMutationResult,
  type CronRunRetryInput,
  type CronRunSnapshot,
} from '../domain/cronRun';
import { MockConversationCatalogService } from './MockConversationCatalogService';
import { MockChatComposerService } from './MockChatComposerService';
import { MockCronTaskStore, type CronRunStoreTransaction } from '../mocks/MockCronTaskStore';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { AppError } from '../shared/types';

const LOAD_DELAY_MS = 45;
const RUN_DELAY_MS = 80;
const RETRY_DELAY_MS = 85;

export class MockCronRunService implements CronRunService {
  constructor(
    private readonly runtime: ScenarioRuntimeLike,
    private readonly store: MockCronTaskStore = new MockCronTaskStore(runtime),
    private readonly conversationCatalog: ConversationCatalogService = new MockConversationCatalogService(runtime),
    private readonly chatComposer: ChatComposerService = new MockChatComposerService(runtime),
  ) {}

  async load(taskId: string | null = null, status: 'succeeded' | 'failed' | null = null): Promise<CronRunSnapshot> {
    const filter = createCronRunFilter(taskId, status);
    const generation = this.store.getGeneration();
    this.runtime.logEvent('cronRun.load');
    await this.runtime.delay(LOAD_DELAY_MS);
    this.maybeThrowRuntimeFailure('cronRun.load');
    this.store.assertGeneration(generation);
    const snapshot = this.store.readRuns(filter);
    const error = cronRunSnapshotValidationError(snapshot);
    if (error) throw new AppError('IPC_ERROR', 'Cron run service returned invalid data');
    return snapshot;
  }

  async run(input: CronRunInput): Promise<CronRunMutationResult> {
    return this.mutate(input, 'cronRun.run', RUN_DELAY_MS);
  }

  async retry(input: CronRunRetryInput): Promise<CronRunMutationResult> {
    return this.mutate(input, 'cronRun.retry', RETRY_DELAY_MS);
  }

  async handoff(input: CronRunHandoffInput) {
    const validationError = cronRunHandoffInputValidationError(input);
    if (validationError) throw new AppError('VALIDATION_ERROR', validationError);
    const detached = cloneCronRunHandoffInput(input);
    this.runtime.logEvent('cronRun.handoff');
    let transaction: ReturnType<MockCronTaskStore['beginHandoff']> | null = null;
    try {
      transaction = this.store.beginHandoff(detached, this.runtime.nextId('cron-handoff'));
      this.maybeThrowRuntimeFailure('cronRun.handoff');
      const conversation = detached.conversationId === null
        ? await this.conversationCatalog.create(createConversationInput(
          detached.workspacePath,
          'Cron Prompt handoff',
        ))
        : await this.conversationCatalog.select(conversationScopedInput(
          detached.workspacePath,
          detached.conversationId,
        ));
      const configuration = await this.chatComposer.loadConfiguration(
        chatComposerScopeInput(detached.workspacePath, conversation.id),
      );
      const compositionError = handoffCompositionError(
        detached,
        transaction.prompt,
        conversation,
        configuration,
        null,
      );
      if (compositionError) throw new AppError('IPC_ERROR', 'Cron run handoff returned invalid data');
      const sent = await this.chatComposer.sendMessage(sendChatMessageInput(
        detached.workspacePath,
        conversation.id,
        transaction.prompt,
        configuration.defaultContext,
      ));
      if (handoffCompositionError(detached, transaction.prompt, conversation, configuration, sent)) {
        throw new AppError('IPC_ERROR', 'Cron run handoff returned invalid data');
      }
      const result = this.store.completeHandoff(transaction, {
        workspacePath: detached.workspacePath,
        conversationId: sent.conversationId,
        messageId: sent.message.id,
        acceptedAt: this.runtime.isoNow(),
      });
      const error = cronRunHandoffResultValidationError(result)
        ?? cronRunHandoffCorrespondenceError(detached, result);
      if (error) throw new AppError('IPC_ERROR', 'Cron run handoff returned invalid data');
      return cloneCronRunHandoffResult(result);
    } catch (cause) {
      if (transaction) this.store.rollbackHandoff(transaction);
      throw mapHandoffError(cause);
    }
  }

  reset(): void {
    this.store.reset();
  }

  private async mutate(
    input: CronRunMutationInput,
    operation: 'cronRun.run' | 'cronRun.retry',
    delayMs: number,
  ): Promise<CronRunMutationResult> {
    const validationError = cronRunInputValidationError(input);
    if (validationError) throw new AppError('VALIDATION_ERROR', validationError);
    const detached = cloneCronRunMutationInput(input);
    this.runtime.logEvent(operation);
    let transaction: CronRunStoreTransaction | null = null;
    try {
      transaction = this.store.beginRun(
        detached,
        this.runtime.nextId('cron-run-operation'),
        this.runtime.nextId('cron-run'),
        this.runtime.isoNow(),
      );
      await this.runtime.delay(delayMs);
      this.maybeThrowRuntimeFailure(operation);
      const durationMs = detached.action === 'run'
        ? 18
        : detached.originalRunId.length % 2 === 0 ? 24 : 22;
      const result = this.store.completeRun(transaction, this.runtime.isoNow(), durationMs);
      const error = cronRunMutationResultValidationError(result)
        ?? cronRunCorrespondenceError(detached, result);
      if (error) throw new AppError('IPC_ERROR', 'Cron run service returned invalid data');
      return cloneCronRunMutationResult(result);
    } catch (cause) {
      if (transaction) this.store.rollbackRun(transaction);
      throw mapRunError(cause);
    }
  }

  private maybeThrowRuntimeFailure(operation: string): void {
    try {
      this.runtime.maybeThrow(operation);
    } catch {
      throw new AppError('UNKNOWN_ERROR', 'Cron run operation failed');
    }
  }
}

function handoffCompositionError(
  input: CronRunHandoffInput,
  prompt: string,
  conversation: ConversationSummary,
  configuration: ChatComposerConfiguration,
  sent: SendChatMessageResult | null,
): string | null {
  if (conversation.workspacePath !== input.workspacePath) return 'Conversation workspace does not match handoff';
  if (input.conversationId !== null && conversation.id !== input.conversationId) {
    return 'Conversation identity does not match handoff';
  }
  if (configuration.workspacePath !== input.workspacePath || configuration.conversationId !== conversation.id) {
    return 'Composer configuration scope does not match handoff';
  }
  if (!sent) return null;
  if (sent.workspacePath !== input.workspacePath || sent.conversationId !== conversation.id) {
    return 'Composer message scope does not match handoff';
  }
  if (sent.message.workspacePath !== input.workspacePath
    || sent.message.conversationId !== conversation.id
    || sent.message.role !== 'user'
    || sent.message.content !== prompt) {
    return 'Composer message does not match handoff';
  }
  return null;
}

function mapRunError(cause: unknown): AppError {
  if (cause instanceof AppError) {
    if (cause.code === 'VALIDATION_ERROR' || cause.code === 'NOT_FOUND') {
      return new AppError(cause.code, cause.code === 'NOT_FOUND'
        ? 'Cron run was not found'
        : 'Cron run operation was not accepted');
    }
    if (cause.code === 'IPC_ERROR') return cause;
  }
  return new AppError('UNKNOWN_ERROR', 'Cron run service is temporarily unavailable');
}

function mapHandoffError(cause: unknown): AppError {
  if (cause instanceof AppError) {
    if (cause.code === 'VALIDATION_ERROR' || cause.code === 'NOT_FOUND') {
      return new AppError(cause.code, cause.code === 'NOT_FOUND'
        ? 'Cron Prompt handoff target was not found'
        : 'Cron Prompt handoff was not accepted');
    }
    if (cause.code === 'IPC_ERROR') return cause;
  }
  return new AppError('UNKNOWN_ERROR', 'Cron Prompt handoff is temporarily unavailable');
}
