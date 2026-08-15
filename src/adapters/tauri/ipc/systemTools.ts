/**
 * System tool settings and Hook IPC wire types (Task 9.3.1).
 *
 * These types document the transport shape only. The Tauri services project
 * caller inputs onto the declared request DTOs and the mappers validate every
 * response from `unknown` before it becomes domain data.
 */

export interface SystemToolSettingsCapabilitiesIpcDto {
  adapter: string;
  policy: string;
  execution: string;
  persistence: string;
  hostExecution: string;
  scope: string;
}

export interface SystemToolEntryIpcDto {
  id: string;
  label: string;
  description: string;
  category: string;
  capabilityExplanation: string;
  permission: string;
}

export interface SystemToolSettingsSnapshotIpcDto {
  revision: number;
  capabilities: SystemToolSettingsCapabilitiesIpcDto;
  tools: SystemToolEntryIpcDto[];
}

export type SystemToolSettingsMutationActionIpc = 'set-permission' | 'reset';

/**
 * Shared system tool settings mutation wire shape: `action` discriminates and
 * only the fields required by that action are present.
 */
export interface SystemToolSettingsMutationIpcArgs extends Record<string, unknown> {
  input: {
    action: SystemToolSettingsMutationActionIpc;
    expectedRevision: number;
    toolId?: string;
    permission?: string;
  };
}

export interface HookCapabilitiesIpcDto {
  adapter: string;
  configuration: string;
  execution: string;
  persistence: string;
  registration: string;
  scope: string;
}

export interface HookEntryIpcDto {
  id: string;
  label: string;
  event: string;
  description: string;
  capabilityExplanation: string;
  enabled: boolean;
}

export interface HookSnapshotIpcDto {
  revision: number;
  capabilities: HookCapabilitiesIpcDto;
  hooks: HookEntryIpcDto[];
}

export type HookSettingsMutationActionIpc = 'set-enabled' | 'reset';

/**
 * Shared Hook settings mutation wire shape: `action` discriminates and only
 * the fields required by that action are present.
 */
export interface HookSettingsMutationIpcArgs extends Record<string, unknown> {
  input: {
    action: HookSettingsMutationActionIpc;
    expectedRevision: number;
    hookId?: string;
    enabled?: boolean;
  };
}
