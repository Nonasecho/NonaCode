import {
  MAX_CHAT_MESSAGE_LENGTH,
  MAX_COMPOSER_ATTACHMENTS,
  MAX_COMPOSER_ATTACHMENT_BYTES,
  cloneChatComposerContext,
  type ChatComposerConfiguration,
  type ChatComposerContext,
  type SendChatMessageInput,
} from '../domain/chatComposer';
import { AppError } from '../shared/types';

/**
 * The strict legacy composer-mode catalog. New Auto Work submissions omit
 * `modeId`, but a supplied legacy mode must still resolve to one of these
 * values — the same rule the Rust backend applies in `parse_mode_id`.
 */
export const LEGACY_COMPOSER_MODE_IDS = ['agent', 'plan', 'ask'] as const;

export interface CanonicalChatSubmission {
  workspacePath: string;
  conversationId: string;
  content: string;
  acceptedContext: ChatComposerContext;
}

export function canonicalizeChatSubmission(
  input: SendChatMessageInput,
  configuration: ChatComposerConfiguration,
): CanonicalChatSubmission {
  const workspacePath = requireChatText(input.workspacePath, 'workspace path');
  const conversationId = requireChatText(input.conversationId, 'conversation ID');
  const content = requireChatText(input.content, 'message content');
  if (content.length > MAX_CHAT_MESSAGE_LENGTH) {
    throw new AppError('VALIDATION_ERROR', `Message content cannot exceed ${MAX_CHAT_MESSAGE_LENGTH} characters`);
  }
  if (configuration.workspacePath !== workspacePath || configuration.conversationId !== conversationId) {
    throw new AppError('VALIDATION_ERROR', 'Composer configuration does not match the submission scope');
  }
  return {
    workspacePath,
    conversationId,
    content,
    acceptedContext: validateChatComposerContext(input.context, configuration),
  };
}

export function validateChatComposerContext(
  context: ChatComposerContext,
  configuration: ChatComposerConfiguration,
): ChatComposerContext {
  const workingDirectory = configuration.workingDirectories.find(
    (directory) => directory.path === context.workingDirectory,
  );
  if (!workingDirectory) {
    throw new AppError('VALIDATION_ERROR', 'Working directory is outside the current composer configuration');
  }
  const model = configuration.models.find((option) => option.id === context.modelId);
  if (!model) throw new AppError('VALIDATION_ERROR', 'Composer model is not available');
  // Legacy modeId remains read-compatible, but when supplied it must still
  // match the strict legacy catalog. New Auto Work submissions omit it.
  if (context.modeId !== undefined && !LEGACY_COMPOSER_MODE_IDS.includes(context.modeId)) {
    throw new AppError('VALIDATION_ERROR', 'Composer mode is not available');
  }
  if (context.attachments.length > MAX_COMPOSER_ATTACHMENTS) {
    throw new AppError('VALIDATION_ERROR', `Composer supports at most ${MAX_COMPOSER_ATTACHMENTS} attachments`);
  }

  const attachmentIds = new Set<string>();
  const attachments = context.attachments.map((attachment) => {
    if (attachmentIds.has(attachment.id)) {
      throw new AppError('VALIDATION_ERROR', `Duplicate composer attachment: ${attachment.id}`);
    }
    attachmentIds.add(attachment.id);
    const candidate = configuration.attachmentCandidates.find((item) => item.id === attachment.id);
    if (!candidate) {
      throw new AppError('VALIDATION_ERROR', `Composer attachment is not available: ${attachment.id}`);
    }
    return { ...candidate };
  });
  if (attachments.reduce((total, attachment) => total + attachment.sizeBytes, 0) > MAX_COMPOSER_ATTACHMENT_BYTES) {
    throw new AppError('VALIDATION_ERROR', 'Composer attachments exceed the 25 MiB limit');
  }
  return cloneChatComposerContext({
    workingDirectory: workingDirectory.path,
    modelId: model.id,
    ...(context.modeId === undefined ? {} : { modeId: context.modeId }),
    ...(context.taskConstraint === undefined
      ? {}
      : { taskConstraint: { ...context.taskConstraint } }),
    attachments,
  });
}

export function requireChatText(value: string, field: string): string {
  const normalized = value.trim();
  if (!normalized) throw new AppError('VALIDATION_ERROR', `${field} is required`);
  return normalized;
}
