import { describe, expect, it } from 'vitest';
import { AppError } from '../shared/types';
import { SourceMismatchDelegationService } from './SourceMismatchDelegationService';

describe('SourceMismatchDelegationService', () => {
  it('fails closed with a fixed validation error without exposing the request', async () => {
    const service = new SourceMismatchDelegationService();
    const privateSummary = 'private task summary must stay local';

    try {
      await service.testDelegation({
        expectedRevision: 1,
        expectedModelCatalogRevision: 1,
        routeId: 'route-research',
        taskSummary: privateSummary,
      });
      throw new Error('Expected source mismatch rejection');
    } catch (cause) {
      expect(cause).toBeInstanceOf(AppError);
      expect(cause).toMatchObject({
        code: 'VALIDATION_ERROR',
        message: 'Delegation is unavailable while Agent Catalog and Delegation use different data sources',
      });
      expect(String(cause)).not.toContain(privateSummary);
    }
  });
});
