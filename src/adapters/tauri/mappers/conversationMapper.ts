import type {
  ConversationDeleteResult,
  ConversationPage,
  ConversationShareState,
  ConversationSummary,
} from '../../../domain/conversation';
import {
  expectArray,
  expectBoolean,
  expectEnum,
  expectNullableString,
  expectNumber,
  expectRecord,
  expectString,
} from './validation';

const CONVERSATION_SHARE_STATES = ['private', 'shared'] as const satisfies readonly ConversationShareState[];

export function mapConversationSummaryIpc(value: unknown, index?: number): ConversationSummary {
  const context = index === undefined ? 'conversation summary' : `conversation page item ${index}`;
  const dto = expectRecord(value, context);
  return {
    id: expectString(dto, 'id', context),
    workspacePath: expectString(dto, 'workspacePath', context),
    title: expectString(dto, 'title', context),
    preview: expectString(dto, 'preview', context),
    createdAt: expectString(dto, 'createdAt', context),
    updatedAt: expectString(dto, 'updatedAt', context),
    pinned: expectBoolean(dto, 'pinned', context),
    unreadCount: expectNumber(dto, 'unreadCount', context),
    shareState: expectEnum(dto, 'shareState', CONVERSATION_SHARE_STATES, context),
  };
}

export function mapConversationPageIpc(value: unknown): ConversationPage {
  const context = 'conversation page';
  const dto = expectRecord(value, context);
  return {
    workspacePath: expectString(dto, 'workspacePath', context),
    items: expectArray(dto, 'items', context).map((item, index) => mapConversationSummaryIpc(item, index)),
    activeConversationId: expectNullableString(dto, 'activeConversationId', context),
    nextCursor: expectNullableString(dto, 'nextCursor', context),
    total: expectNumber(dto, 'total', context),
  };
}

export function mapConversationDeleteResultIpc(value: unknown): ConversationDeleteResult {
  const context = 'conversation delete result';
  const dto = expectRecord(value, context);
  return {
    removedConversationId: expectString(dto, 'removedConversationId', context),
    activeConversationId: expectNullableString(dto, 'activeConversationId', context),
  };
}
