export interface ExecutionPolicyCapabilitiesIpcDto {
  configuration: string;
  execution: string;
  worktrees: string;
  apply: string;
  persistence: string;
  scope: string;
}

export interface ExecutionPolicyStageIpcDto {
  stageId: string;
  mode: string;
  applyPolicy: string;
  allowedOutputPaths: string[];
  stageLabel: string;
  stageEnabled: boolean;
  stageRequired: boolean;
}

export interface ExecutionPolicySnapshotIpcDto {
  workspacePath: string;
  revision: number;
  stageWorkflowRevision: number;
  capabilities: ExecutionPolicyCapabilitiesIpcDto;
  stages: ExecutionPolicyStageIpcDto[];
}

export interface ExecutionPolicyLoadIpcArgs extends Record<string, unknown> {
  input: {
    workspacePath: string;
  };
}

export interface ExecutionPolicyUpdateStageIpcArgs extends Record<string, unknown> {
  input: {
    workspacePath: string;
    expectedRevision: number;
    expectedStageWorkflowRevision: number;
    stageId: string;
    mode: string;
    applyPolicy: string;
    allowedOutputPaths: string[];
  };
}

export interface ExecutionPolicyRestoreDefaultsIpcArgs extends Record<string, unknown> {
  input: {
    workspacePath: string;
    expectedRevision: number;
    expectedStageWorkflowRevision: number;
  };
}
