/** Dormant Stage A contracts. Production requests still dispatch by legacy modeId. */
export type RequestedAction = 'auto' | 'answer' | 'plan' | 'execute';
export type ReviewPolicy = 'auto' | 'strict';
export type WriteAuthorization = 'notGranted' | 'explicitCommand' | 'confirmedAtGate';
export type WorkPath = 'direct' | 'planOnly' | 'executeDirect' | 'planExecute';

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
