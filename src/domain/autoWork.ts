/** Dormant Stage A contracts. Production requests still dispatch by legacy modeId. */
export type RequestedAction = 'auto' | 'answer' | 'plan' | 'execute';
export type ReviewPolicy = 'auto' | 'strict';
export type WriteAuthorization = 'notGranted' | 'explicitCommand' | 'confirmedAtGate';
export type WorkPath = 'direct' | 'planOnly' | 'executeDirect' | 'planExecute';
export type ReviewDepth = 'none' | 'light' | 'standard' | 'strict';
export type Phase = 'judge' | 'direct' | 'plan' | 'execute' | 'review' | 'search';
export type OutputVisibility = 'internal' | 'candidate' | 'public';
export type DecisionSource = 'exact' | 'fallback' | 'constraint';
export type ToolSafety = 'readOnly' | 'mutating' | 'unknown';
export type ToolPermission = 'ask' | 'allowAlways' | 'deny' | 'unknown';
export type ToolSource = 'system' | 'mcp' | 'skill';

export interface CatalogTool {
  name: string;
  source: ToolSource;
  safety: ToolSafety;
  permission: ToolPermission;
}

export interface TaskConstraint {
  requestedAction: RequestedAction;
  reviewPolicy: ReviewPolicy;
}

export interface AcceptedTaskConstraint extends TaskConstraint {
  writeAuthorization: WriteAuthorization;
}

export const REQUESTED_ACTIONS = ['auto', 'answer', 'plan', 'execute'] as const;
export const REVIEW_POLICIES = ['auto', 'strict'] as const;
export const WRITE_AUTHORIZATIONS = ['notGranted', 'explicitCommand', 'confirmedAtGate'] as const;
export const WORK_PATHS = ['direct', 'planOnly', 'executeDirect', 'planExecute'] as const;
export const REVIEW_DEPTHS = ['none', 'light', 'standard', 'strict'] as const;
export const PHASES = ['judge', 'direct', 'plan', 'execute', 'review', 'search'] as const;
export const OUTPUT_VISIBILITIES = ['internal', 'candidate', 'public'] as const;
export const DECISION_SOURCES = ['exact', 'fallback', 'constraint'] as const;
export const TOOL_SAFETIES = ['readOnly', 'mutating', 'unknown'] as const;
export const TOOL_PERMISSIONS = ['ask', 'allowAlways', 'deny', 'unknown'] as const;

/** Dormant Stage B decision/result contracts; production remains legacy. */
export interface JudgeDecision {
  workPath: WorkPath;
  reviewDepth: ReviewDepth;
  decisionSource: DecisionSource;
}

export type ReviewVerdict =
  | { kind: 'pass' }
  | { kind: 'fail'; findings: string[] };
