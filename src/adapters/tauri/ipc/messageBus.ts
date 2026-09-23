export interface MessageBusCapabilitiesIpcDto {
  delivery: string;
  execution: string;
  persistence: string;
  scope: string;
}

export interface MessageBusParticipantIpcDto {
  id: string;
  kind: string;
  displayName: string;
  role: string;
}

export interface MessageBusMessageIpcDto {
  id: string;
  sentAt: string;
  outcome: string;
  source: MessageBusParticipantIpcDto;
  target: MessageBusParticipantIpcDto;
  body: string;
}

export interface MessageBusSnapshotIpcDto {
  workspacePath: string;
  revision: number;
  agentCatalogRevision: number;
  capabilities: MessageBusCapabilitiesIpcDto;
  participants: MessageBusParticipantIpcDto[];
  messages: MessageBusMessageIpcDto[];
  /** Optional on the wire: the Rust DTO defaults a missing flag to `false`. */
  hasMore?: boolean;
}

export interface MessageBusLoadIpcArgs extends Record<string, unknown> {
  input: {
    workspacePath: string;
  };
}

export interface MessageBusSendIpcArgs extends Record<string, unknown> {
  input: {
    workspacePath: string;
    expectedRevision: number;
    expectedAgentCatalogRevision: number;
    sourceAgentId: string;
    targetAgentId: string;
    body: string;
  };
}
