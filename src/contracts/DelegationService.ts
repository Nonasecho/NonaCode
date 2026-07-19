import type { DelegationReceipt, DelegationRequestInput } from '../domain/agentSettings';

export interface DelegationService {
  testDelegation(input: DelegationRequestInput): Promise<DelegationReceipt>;
}
