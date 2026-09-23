import type { AgentKind } from './agentSettings';

export interface MessageBusCapabilities {
  delivery: 'simulated';
  execution: 'unavailable';
  persistence: 'session-only' | 'config';
  scope: 'workspace';
}

export interface MessageBusParticipant {
  id: string;
  kind: AgentKind;
  displayName: string;
  role: string;
}

export interface MessageIdentitySnapshot extends MessageBusParticipant {}

export interface MessageBusMessage {
  id: string;
  sentAt: string;
  outcome: 'simulated';
  source: MessageIdentitySnapshot;
  target: MessageIdentitySnapshot;
  body: string;
}

export interface MessageBusState {
  revision: number;
  messages: MessageBusMessage[];
}

export interface MessageBusSnapshot {
  workspacePath: string;
  revision: number;
  agentCatalogRevision: number;
  capabilities: MessageBusCapabilities;
  participants: MessageBusParticipant[];
  messages: MessageBusMessage[];
  /**
   * True when the bounded snapshot page dropped older messages. `messages` stays
   * oldest-first, so the dropped rows are always the oldest. Optional because the
   * backend DTO declares the flag with a default: an absent flag means the page
   * was not truncated.
   */
  hasMore?: boolean;
}

export interface LoadMessageBusInput {
  workspacePath: string;
}

export interface SendMessageInput {
  workspacePath: string;
  expectedRevision: number;
  expectedAgentCatalogRevision: number;
  sourceAgentId: string;
  targetAgentId: string;
  body: string;
}

export const MAX_MESSAGE_BUS_WORKSPACE_PATH_LENGTH = 4_096;
export const MAX_MESSAGE_BUS_AGENT_ID_LENGTH = 64;
export const MAX_MESSAGE_BUS_ID_LENGTH = 128;
export const MAX_MESSAGE_BUS_DISPLAY_NAME_LENGTH = 80;
export const MAX_MESSAGE_BUS_ROLE_LENGTH = 100;
export const MAX_MESSAGE_BUS_BODY_LENGTH = 4_000;
export const MAX_MESSAGE_BUS_PARTICIPANTS = 64;
export const MAX_MESSAGE_BUS_MESSAGES = 500;

const MESSAGE_BUS_CAPABILITIES: MessageBusCapabilities = {
  delivery: 'simulated',
  execution: 'unavailable',
  persistence: 'session-only',
  scope: 'workspace',
};

const ID_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;

export function cloneMessageBusParticipant(participant: MessageBusParticipant): MessageBusParticipant {
  return { ...participant };
}

export function cloneMessageIdentitySnapshot(identity: MessageIdentitySnapshot): MessageIdentitySnapshot {
  return { ...identity };
}

export function cloneMessageBusMessage(message: MessageBusMessage): MessageBusMessage {
  return {
    ...message,
    source: cloneMessageIdentitySnapshot(message.source),
    target: cloneMessageIdentitySnapshot(message.target),
  };
}

export function cloneMessageBusState(state: MessageBusState): MessageBusState {
  return {
    revision: state.revision,
    messages: state.messages.map(cloneMessageBusMessage),
  };
}

export function cloneMessageBusSnapshot(snapshot: MessageBusSnapshot): MessageBusSnapshot {
  return {
    ...snapshot,
    capabilities: { ...snapshot.capabilities },
    participants: snapshot.participants.map(cloneMessageBusParticipant),
    messages: snapshot.messages.map(cloneMessageBusMessage),
  };
}

export function cloneSendMessageInput(input: SendMessageInput): SendMessageInput {
  return { ...input };
}

export function normalizeMessageBody(value: string): string {
  return value.trim();
}

export function sendMessageInput(
  snapshot: MessageBusSnapshot,
  sourceAgentId: string,
  targetAgentId: string,
  body: string,
): SendMessageInput {
  return {
    workspacePath: snapshot.workspacePath,
    expectedRevision: snapshot.revision,
    expectedAgentCatalogRevision: snapshot.agentCatalogRevision,
    sourceAgentId: sourceAgentId.trim(),
    targetAgentId: targetAgentId.trim(),
    body: normalizeMessageBody(body),
  };
}

export function projectMessageBusSnapshot(
  workspacePath: string,
  state: MessageBusState,
  agentCatalogRevision: number,
  participants: readonly MessageBusParticipant[],
): MessageBusSnapshot {
  return cloneMessageBusSnapshot({
    workspacePath,
    revision: state.revision,
    agentCatalogRevision,
    capabilities: { ...MESSAGE_BUS_CAPABILITIES },
    participants: participants.map(cloneMessageBusParticipant),
    messages: state.messages.map(cloneMessageBusMessage),
    // The session-only Mock projection keeps every message it holds, so it is
    // never truncated. Only the config-backed backend pages its history.
    hasMore: false,
  });
}

export function messageBusLoadInputValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Message Bus load input must be an object';
  return workspacePathValidationError(value.workspacePath);
}

export function sendMessageInputValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Message Bus send input must be an object';
  const workspaceError = workspacePathValidationError(value.workspacePath);
  if (workspaceError) return workspaceError;
  if (!positiveInteger(value.expectedRevision)) {
    return 'Expected Message Bus revision must be a positive integer';
  }
  if (!positiveInteger(value.expectedAgentCatalogRevision)) {
    return 'Expected Agent catalog revision must be a positive integer';
  }
  const sourceError = agentIdValidationError(value.sourceAgentId);
  if (sourceError) return sourceError;
  const targetError = agentIdValidationError(value.targetAgentId);
  if (targetError) return targetError;
  if (value.sourceAgentId === value.targetAgentId) {
    return 'Message source and target Agents must be distinct';
  }
  if (!canonicalText(value.body)) return 'Message body must be non-empty and trimmed';
  if (value.body.length > MAX_MESSAGE_BUS_BODY_LENGTH) {
    return `Message body exceeds ${MAX_MESSAGE_BUS_BODY_LENGTH} characters`;
  }
  return null;
}

export function messageBusStateValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Message Bus state must be an object';
  if (!positiveInteger(value.revision)) return 'Message Bus revision must be a positive integer';
  if (!Array.isArray(value.messages)) return 'Message Bus messages must be an array';
  if (value.messages.length > MAX_MESSAGE_BUS_MESSAGES) {
    return `Message Bus messages exceed ${MAX_MESSAGE_BUS_MESSAGES}`;
  }
  return messageCollectionValidationError(value.messages);
}

export function messageBusSnapshotValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Message Bus snapshot must be an object';
  const workspaceError = workspacePathValidationError(value.workspacePath);
  if (workspaceError) return workspaceError;
  if (!positiveInteger(value.revision)) return 'Message Bus revision must be a positive integer';
  if (!positiveInteger(value.agentCatalogRevision)) {
    return 'Agent catalog revision must be a positive integer';
  }
  const capabilityError = messageBusCapabilitiesValidationError(value.capabilities);
  if (capabilityError) return capabilityError;
  if (!Array.isArray(value.participants)) return 'Message Bus participants must be an array';
  if (value.participants.length > MAX_MESSAGE_BUS_PARTICIPANTS) {
    return `Message Bus participants exceed ${MAX_MESSAGE_BUS_PARTICIPANTS}`;
  }
  const participantIds = new Set<string>();
  for (const participant of value.participants) {
    const error = messageBusParticipantValidationError(participant);
    if (error) return error;
    const participantId = (participant as MessageBusParticipant).id;
    if (participantIds.has(participantId)) return 'Message Bus participant IDs must be unique';
    participantIds.add(participantId);
  }
  if (!Array.isArray(value.messages)) return 'Message Bus messages must be an array';
  if (value.messages.length > MAX_MESSAGE_BUS_MESSAGES) {
    return `Message Bus messages exceed ${MAX_MESSAGE_BUS_MESSAGES}`;
  }
  // The page flag may be true (the backend pages its history) but must stay a
  // boolean, and an absent flag means the page was not truncated.
  if (value.hasMore !== undefined && typeof value.hasMore !== 'boolean') {
    return 'Message Bus has-more flag must be a boolean';
  }
  return messageCollectionValidationError(value.messages);
}

function messageCollectionValidationError(messages: unknown[]): string | null {
  const ids = new Set<string>();
  let previousSentAt: number | null = null;
  for (const message of messages) {
    const error = messageBusMessageValidationError(message);
    if (error) return error;
    const typed = message as MessageBusMessage;
    if (ids.has(typed.id)) return 'Message Bus message IDs must be unique';
    ids.add(typed.id);
    const sentAt = Date.parse(typed.sentAt);
    if (previousSentAt !== null && sentAt < previousSentAt) {
      return 'Message Bus messages must remain in chronological insertion order';
    }
    previousSentAt = sentAt;
  }
  return null;
}

function messageBusMessageValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Message Bus message must be an object';
  if (!canonicalBoundedId(value.id, MAX_MESSAGE_BUS_ID_LENGTH)) return 'Message ID is invalid';
  if (!canonicalIsoTimestamp(value.sentAt)) return 'Message sent time must be a canonical ISO timestamp';
  if (value.outcome !== 'simulated') return 'Message outcome must be simulated';
  const sourceError = messageBusParticipantValidationError(value.source);
  if (sourceError) return `Message source ${sourceError}`;
  const targetError = messageBusParticipantValidationError(value.target);
  if (targetError) return `Message target ${targetError}`;
  if ((value.source as MessageIdentitySnapshot).id === (value.target as MessageIdentitySnapshot).id) {
    return 'Message source and target identities must be distinct';
  }
  if (!canonicalText(value.body)) return 'Message body must be non-empty and trimmed';
  if (value.body.length > MAX_MESSAGE_BUS_BODY_LENGTH) {
    return `Message body exceeds ${MAX_MESSAGE_BUS_BODY_LENGTH} characters`;
  }
  return null;
}

function messageBusParticipantValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'participant must be an object';
  const idError = agentIdValidationError(value.id);
  if (idError) return idError;
  if (value.kind !== 'orchestrator' && value.kind !== 'subagent') return 'Agent kind is invalid';
  if (!canonicalText(value.displayName) || value.displayName.length > MAX_MESSAGE_BUS_DISPLAY_NAME_LENGTH) {
    return 'Agent display name is invalid';
  }
  if (!canonicalText(value.role) || value.role.length > MAX_MESSAGE_BUS_ROLE_LENGTH) {
    return 'Agent role is invalid';
  }
  return null;
}

function messageBusCapabilitiesValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Message Bus capabilities must be an object';
  if (value.delivery !== 'simulated') return 'Message Bus delivery capability is invalid';
  if (value.execution !== 'unavailable') return 'Message Bus execution capability is invalid';
  if (value.persistence !== 'session-only' && value.persistence !== 'config') {
    return 'Message Bus persistence capability is invalid';
  }
  if (value.scope !== 'workspace') return 'Message Bus scope capability is invalid';
  return null;
}

function workspacePathValidationError(value: unknown): string | null {
  if (!canonicalText(value)) return 'Workspace path must be non-empty and trimmed';
  if (value.length > MAX_MESSAGE_BUS_WORKSPACE_PATH_LENGTH) {
    return `Workspace path exceeds ${MAX_MESSAGE_BUS_WORKSPACE_PATH_LENGTH} characters`;
  }
  return null;
}

function agentIdValidationError(value: unknown): string | null {
  if (!canonicalBoundedId(value, MAX_MESSAGE_BUS_AGENT_ID_LENGTH)) return 'Agent ID is invalid';
  if (!ID_PATTERN.test(value)) return 'Agent ID is invalid';
  return null;
}

function canonicalBoundedId(value: unknown, maxLength: number): value is string {
  return canonicalText(value) && value.length <= maxLength;
}

function canonicalIsoTimestamp(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value;
}

function positiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

function canonicalText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.trim() === value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
