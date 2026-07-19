import type { CanonicalChatSubmission } from '../chatComposerValidation';
import {
  cloneChatQueuedTurn,
  cloneChatTurnQueueSnapshot,
  type ChatQueuedTurn,
  type ChatTurnQueueEnqueueResult,
  type ChatTurnQueueSnapshot,
} from '../../domain/chatTurnQueue';
import { CHAT_CONTEXT_AUTOMATIC_PROMPT_FIXTURE } from './chatContextFixtures';

export function createChatQueuedTurnFixture(
  id: string,
  submission: CanonicalChatSubmission,
  createdAt: string,
): ChatQueuedTurn {
  return {
    id,
    workspacePath: submission.workspacePath,
    conversationId: submission.conversationId,
    content: submission.content,
    context: { ...submission.acceptedContext, attachments: submission.acceptedContext.attachments.map((item) => ({ ...item })) },
    estimatedTokens: estimateQueuedTurnTokensFixture(submission),
    position: 1,
    status: 'queued',
    createdAt,
    updatedAt: createdAt,
    error: null,
  };
}

export function estimateQueuedTurnTokensFixture(submission: CanonicalChatSubmission): number {
  const promptTokens = submission.content === CHAT_CONTEXT_AUTOMATIC_PROMPT_FIXTURE ? 960 : 260;
  return promptTokens + submission.acceptedContext.attachments.length * 90;
}

export function createChatTurnQueueSnapshotFixture(
  workspacePath: string,
  conversationId: string,
  paused: boolean,
  items: readonly ChatQueuedTurn[],
): ChatTurnQueueSnapshot {
  return cloneChatTurnQueueSnapshot({
    workspacePath,
    conversationId,
    paused,
    items: items.map((item, index) => ({ ...cloneChatQueuedTurn(item), position: index + 1 })),
  });
}

export function createChatTurnQueueEnqueueResultFixture(
  item: ChatQueuedTurn,
  snapshot: ChatTurnQueueSnapshot,
): ChatTurnQueueEnqueueResult {
  return {
    workspacePath: item.workspacePath,
    conversationId: item.conversationId,
    item: cloneChatQueuedTurn(item),
    acceptedContext: { ...item.context, attachments: item.context.attachments.map((attachment) => ({ ...attachment })) },
    snapshot: cloneChatTurnQueueSnapshot(snapshot),
  };
}
