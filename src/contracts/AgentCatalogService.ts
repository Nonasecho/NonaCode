import type { AgentSettingsMutationInput, AgentSettingsSnapshot } from '../domain/agentSettings';

export interface AgentCatalogService {
  loadCatalog(): Promise<AgentSettingsSnapshot>;
  mutateCatalog(input: AgentSettingsMutationInput): Promise<AgentSettingsSnapshot>;
}
