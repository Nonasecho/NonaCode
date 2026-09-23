import type {
  MessageBusMessage,
  MessageBusParticipant,
  MessageBusSnapshot,
} from '../../../domain/messageBus';
import { messageBusSnapshotValidationError } from '../../../domain/messageBus';
import { AppError } from '../../../shared/types';
import {
  expectArray,
  expectEnum,
  expectNumber,
  expectOptionalBoolean,
  expectRecord,
  expectRecordField,
  expectString,
} from './validation';

const DELIVERY_CAPABILITIES = ['simulated'] as const;
const EXECUTION_CAPABILITIES = ['unavailable'] as const;
const PERSISTENCE_CAPABILITIES = ['session-only', 'config'] as const;
const SCOPE_CAPABILITIES = ['workspace'] as const;
const AGENT_KINDS = ['orchestrator', 'subagent'] as const;
const MESSAGE_OUTCOMES = ['simulated'] as const;

export function mapMessageBusSnapshotIpc(value: unknown): MessageBusSnapshot {
  const context = 'message bus snapshot';
  const record = expectRecord(value, context);

  const capabilitiesContext = `${context} capabilities`;
  const capabilitiesRecord = expectRecordField(record, 'capabilities', context);
  const capabilities = {
    delivery: expectEnum(capabilitiesRecord, 'delivery', DELIVERY_CAPABILITIES, capabilitiesContext),
    execution: expectEnum(capabilitiesRecord, 'execution', EXECUTION_CAPABILITIES, capabilitiesContext),
    persistence: expectEnum(capabilitiesRecord, 'persistence', PERSISTENCE_CAPABILITIES, capabilitiesContext),
    scope: expectEnum(capabilitiesRecord, 'scope', SCOPE_CAPABILITIES, capabilitiesContext),
  };

  const participants: MessageBusParticipant[] = expectArray(record, 'participants', context).map(
    (participantValue, index) => mapParticipant(participantValue, `${context} participant ${index}`),
  );

  const messages: MessageBusMessage[] = expectArray(record, 'messages', context).map(
    (messageValue, index) => mapMessage(messageValue, `${context} message ${index}`),
  );

  const snapshot: MessageBusSnapshot = {
    workspacePath: expectString(record, 'workspacePath', context),
    revision: expectNumber(record, 'revision', context),
    agentCatalogRevision: expectNumber(record, 'agentCatalogRevision', context),
    capabilities,
    participants,
    messages,
    // The backend pages its history and reports the truncation with this flag.
    // It is optional on the wire (the Rust DTO defaults it), so an absent flag
    // means the page was not truncated rather than a malformed payload.
    hasMore: expectOptionalBoolean(record, 'hasMore', context) ?? false,
  };

  const error = messageBusSnapshotValidationError(snapshot);
  if (error) {
    throw invalidDomain(context, error);
  }
  return snapshot;
}

function mapParticipant(value: unknown, context: string): MessageBusParticipant {
  const participantRecord = expectRecord(value, context);
  return {
    id: expectString(participantRecord, 'id', context),
    kind: expectEnum(participantRecord, 'kind', AGENT_KINDS, context),
    displayName: expectString(participantRecord, 'displayName', context),
    role: expectString(participantRecord, 'role', context),
  };
}

function mapMessage(value: unknown, context: string): MessageBusMessage {
  const messageRecord = expectRecord(value, context);
  return {
    id: expectString(messageRecord, 'id', context),
    sentAt: expectString(messageRecord, 'sentAt', context),
    outcome: expectEnum(messageRecord, 'outcome', MESSAGE_OUTCOMES, context),
    source: mapParticipant(expectRecordField(messageRecord, 'source', context), `${context} source`),
    target: mapParticipant(expectRecordField(messageRecord, 'target', context), `${context} target`),
    body: expectString(messageRecord, 'body', context),
  };
}

function invalidDomain(context: string, detail: string): AppError {
  return new AppError('IPC_ERROR', `Invalid ${context} payload`, { context, detail });
}
