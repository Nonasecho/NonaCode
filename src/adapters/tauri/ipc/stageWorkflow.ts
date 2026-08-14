export interface StageWorkflowCapabilitiesIpcDto {
  configuration: string;
  skillBinding: string;
  execution: string;
  persistence: string;
  scope: string;
}

export interface StageModelOptionIpcDto {
  id: string;
  providerId: string;
  label: string;
  description: string;
}

export interface StageSkillOptionIpcDto {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  health: string;
}

export interface ProjectedStageDefinitionIpcDto {
  id: string;
  enabled: boolean;
  required: boolean;
  label: string;
  description: string;
  preferredModelId: string;
  skillIds: string[];
  effectiveModelId: string;
  modelBindingStatus: string;
  availableSkills: StageSkillOptionIpcDto[];
}

export interface StageWorkflowSnapshotIpcDto {
  workspacePath: string;
  revision: number;
  modelCatalogRevision: number;
  skillCatalogRevision: number;
  capabilities: StageWorkflowCapabilitiesIpcDto;
  defaultModelId: string;
  availableModels: StageModelOptionIpcDto[];
  availableSkills: StageSkillOptionIpcDto[];
  stages: ProjectedStageDefinitionIpcDto[];
}

export interface StageWorkflowLoadIpcArgs extends Record<string, unknown> {
  input: {
    workspacePath: string;
  };
}

/**
 * Mutation variants flatten `workspacePath` + the three expected revisions onto
 * each `action` variant (kebab-case tag, camelCase fields), mirroring the Rust
 * internally-tagged enum that cannot destructure a nested base struct.
 */
export interface StageWorkflowMutationIpcArgs extends Record<string, unknown> {
  input: Record<string, unknown>;
}

export interface StageWorkflowRestoreDefaultsIpcArgs extends Record<string, unknown> {
  input: {
    workspacePath: string;
    expectedRevision: number;
    expectedModelCatalogRevision: number;
    expectedSkillCatalogRevision: number;
  };
}
