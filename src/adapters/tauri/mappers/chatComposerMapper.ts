import type {
  ChatComposerAttachment,
  ChatComposerConfiguration,
  ChatComposerContext,
  ChatComposerModeOption,
  ChatComposerModelOption,
  ChatComposerWorkingDirectoryOption,
  CreateAndSendChatMessageInput,
  CreateAndSendChatMessageResult,
  SendChatMessageInput,
  SendChatMessageResult,
} from '../../../domain/chatComposer';
import {
  cloneChatComposerContext,
} from '../../../domain/chatComposer';
import { cloneChatMessage } from '../../../domain/chatTranscript';
import { AppError } from '../../../shared/types';
import {
  expectArray,
  expectBoolean,
  expectEnum,
  expectNumber,
  expectRecord,
  expectString,
  type WireRecord,
} from './validation';
import { mapChatMessageIpc } from './chatTranscriptMapper';
import { mapConversationSummaryIpc } from './conversationMapper';
import { REQUESTED_ACTIONS, REVIEW_POLICIES } from '../../../domain/autoWork';

const CHAT_COMPOSER_MODE_IDS = ['agent', 'plan', 'ask'] as const;

export function mapChatComposerConfigurationIpc(value: unknown): ChatComposerConfiguration {
  const context = 'ChatComposer configuration';
  const dto = expectRecord(value, context);
  // The wire DTO carries a top-level defaultModelId mirroring the backend's
  // model catalog; the TS domain encodes the default only through
  // defaultContext.modelId, so we decode the field defensively (to reject
  // malformed backends early) but do not surface it on the returned value.
  expectString(dto, 'defaultModelId', context);
  const configuration: ChatComposerConfiguration = {
    workspacePath: expectString(dto, 'workspacePath', context),
    conversationId: expectString(dto, 'conversationId', context),
    models: expectArray(dto, 'models', context).map((model, index) => (
      mapModelOption(model, `${context} model ${index}`)
    )),
    modes: Object.prototype.hasOwnProperty.call(dto, 'modes')
      ? expectArray(dto, 'modes', context).map((mode, index) => mapLegacyModeOption(mode, `${context} mode ${index}`))
      : [],
    workingDirectories: expectArray(dto, 'workingDirectories', context).map((directory, index) => (
      mapWorkingDirectoryOption(directory, `${context} workingDirectory ${index}`)
    )),
    attachmentCandidates: expectArray(dto, 'attachmentCandidates', context).map((attachment, index) => (
      mapAttachment(attachment, `${context} attachmentCandidate ${index}`)
    )),
    defaultContext: mapChatComposerContext(dto.defaultContext, `${context} defaultContext`),
  };
  return configuration;
}

export function mapSendMessageResultIpc(
  value: unknown,
  input: SendChatMessageInput,
): SendChatMessageResult {
  const context = 'SendMessage result';
  const dto = expectRecord(value, context);
  const workspacePath = expectString(dto, 'workspacePath', context);
  const conversationId = expectString(dto, 'conversationId', context);
  const result: SendChatMessageResult = {
    workspacePath,
    conversationId,
    message: cloneChatMessage(mapChatMessageIpc(expectRecordField(dto, 'message', context))),
    acceptedContext: mapChatComposerContext(dto.acceptedContext, `${context} acceptedContext`),
  };
  // Guard against a backend serving a different scope than the request so a
  // mismatched workspace or conversation cannot reach the application.
  if (result.workspacePath !== input.workspacePath || result.conversationId !== input.conversationId) {
    throw invalidDomain(context, 'scope mismatch');
  }
  return result;
}

export function mapCreateAndSendMessageResultIpc(
  value: unknown,
  input: CreateAndSendChatMessageInput,
): CreateAndSendChatMessageResult {
  const context = 'CreateAndSendMessage result';
  const dto = expectRecord(value, context);
  const conversation = mapConversationSummaryIpc(expectRecordField(dto, 'conversation', context));
  if (conversation.workspacePath !== input.workspacePath) {
    throw invalidDomain(context, 'conversation workspace mismatch');
  }
  const sendResult = mapSendMessageResultIpc(
    expectRecordField(dto, 'sendResult', context),
    {
      workspacePath: input.workspacePath,
      conversationId: conversation.id,
      content: input.content,
      context: input.context,
    },
  );
  return { conversation, sendResult };
}

export function mapChatComposerContext(value: unknown, context: string): ChatComposerContext {
  const dto = expectRecord(value, context);
  const mapped: ChatComposerContext = {
    workingDirectory: expectString(dto, 'workingDirectory', context),
    modelId: expectString(dto, 'modelId', context),
    attachments: expectArray(dto, 'attachments', context).map((attachment, index) => (
      mapAttachment(attachment, `${context} attachment ${index}`)
    )),
  };
  // Legacy queue/transcript payloads may carry modeId. Keep it as a deprecated
  // audit field while allowing new Auto Work contexts to omit it entirely.
  if (Object.prototype.hasOwnProperty.call(dto, 'modeId')) {
    mapped.modeId = expectEnum(dto, 'modeId', CHAT_COMPOSER_MODE_IDS, context);
  }
  if (Object.prototype.hasOwnProperty.call(dto, 'taskConstraint')) {
    const constraint = expectRecord(dto.taskConstraint, `${context} taskConstraint`);
    mapped.taskConstraint = {
      requestedAction: expectEnum(
        constraint,
        'requestedAction',
        REQUESTED_ACTIONS,
        `${context} taskConstraint`,
      ),
      reviewPolicy: expectEnum(
        constraint,
        'reviewPolicy',
        REVIEW_POLICIES,
        `${context} taskConstraint`,
      ),
    };
  }
  if (mapped.modeId !== undefined && mapped.taskConstraint !== undefined) {
    const legacyConstraint = legacyTaskConstraint(mapped.modeId);
    if (legacyConstraint.requestedAction !== mapped.taskConstraint.requestedAction ||
        legacyConstraint.reviewPolicy !== mapped.taskConstraint.reviewPolicy) {
      throw invalidDomain(context, 'legacy mode conflicts with taskConstraint');
    }
  }
  return cloneChatComposerContext(mapped);
}

function legacyTaskConstraint(modeId: ChatComposerContext['modeId']): NonNullable<ChatComposerContext['taskConstraint']> {
  switch (modeId) {
    case 'plan':
      return { requestedAction: 'plan', reviewPolicy: 'auto' };
    case 'ask':
      return { requestedAction: 'answer', reviewPolicy: 'auto' };
    case 'agent':
    default:
      return { requestedAction: 'auto', reviewPolicy: 'auto' };
  }
}

function mapModelOption(value: unknown, context: string): ChatComposerModelOption {
  const dto = expectRecord(value, context);
  return {
    id: expectString(dto, 'id', context),
    providerId: expectString(dto, 'providerId', context),
    label: expectString(dto, 'label', context),
    description: expectString(dto, 'description', context),
    credentialReady: expectBoolean(dto, 'credentialReady', context),
  };
}

function mapWorkingDirectoryOption(value: unknown, context: string): ChatComposerWorkingDirectoryOption {
  const dto = expectRecord(value, context);
  return {
    path: expectString(dto, 'path', context),
    label: expectString(dto, 'label', context),
  };
}

function mapLegacyModeOption(value: unknown, context: string): ChatComposerModeOption {
  const dto = expectRecord(value, context);
  return {
    id: expectEnum(dto, 'id', CHAT_COMPOSER_MODE_IDS, context),
    label: expectString(dto, 'label', context),
    description: expectString(dto, 'description', context),
  };
}

export function mapChatComposerAttachmentIpc(value: unknown): ChatComposerAttachment {
  return mapAttachment(value, 'ChatComposer attachment');
}

function mapAttachment(value: unknown, context: string): ChatComposerAttachment {
  const dto = expectRecord(value, context);
  return {
    id: expectString(dto, 'id', context),
    name: expectString(dto, 'name', context),
    path: expectString(dto, 'path', context),
    mimeType: expectString(dto, 'mimeType', context),
    sizeBytes: expectNumber(dto, 'sizeBytes', context),
  };
}

function expectRecordField(record: WireRecord, key: string, context: string): unknown {
  const fieldContext = `${context} ${key}`;
  return expectRecord(record[key] as unknown, fieldContext);
}

function invalidDomain(context: string, detail: string): AppError {
  return new AppError('IPC_ERROR', `Invalid ${context} payload`, { context, detail });
}
