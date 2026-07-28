import type { DelegationService } from '../contracts/DelegationService';
import type { DelegationReceipt, DelegationRequestInput } from '../domain/agentSettings';
import { AppError } from '../shared/types';

const SOURCE_MISMATCH_MESSAGE = 'Delegation is unavailable while Agent Catalog and Delegation use different data sources';

export class SourceMismatchDelegationService implements DelegationService {
  async testDelegation(_input: DelegationRequestInput): Promise<DelegationReceipt> {
    throw new AppError('VALIDATION_ERROR', SOURCE_MISMATCH_MESSAGE);
  }
}
