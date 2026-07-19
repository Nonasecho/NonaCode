import type { AgentCatalogService } from '../../contracts/AgentCatalogService';
import type { DelegationService } from '../../contracts/DelegationService';
import type {
  AgentSettingsMutationInput,
  AgentSettingsSnapshot,
  DelegationReceipt,
  DelegationRequestInput,
} from '../../domain/agentSettings';
import {
  agentSettingsMutationValidationError,
  agentSettingsSnapshotValidationError,
  cloneAgentSettingsSnapshot,
  cloneDelegationReceipt,
  delegationReceiptValidationError,
  delegationRequestValidationError,
} from '../../domain/agentSettings';
import { AppError } from '../../shared/types';

export class AgentSettingsController {
  private readEpoch = 0;
  private mutationEpoch = 0;
  private delegationEpoch = 0;

  constructor(
    private readonly catalogService: AgentCatalogService,
    private readonly delegationService: DelegationService,
  ) {}

  cancelAll(): void {
    this.readEpoch += 1;
    this.mutationEpoch += 1;
    this.delegationEpoch += 1;
  }

  async refresh(): Promise<AgentSettingsSnapshot | null> {
    const epoch = ++this.readEpoch;
    try {
      const snapshot = await this.catalogService.loadCatalog();
      if (epoch !== this.readEpoch) return null;
      validateSnapshot(snapshot);
      return cloneAgentSettingsSnapshot(snapshot);
    } catch (error) {
      if (epoch !== this.readEpoch) return null;
      throw error;
    }
  }

  async mutate(input: AgentSettingsMutationInput): Promise<AgentSettingsSnapshot | null> {
    const inputError = agentSettingsMutationValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const epoch = ++this.mutationEpoch;
    this.delegationEpoch += 1;
    try {
      const snapshot = await this.catalogService.mutateCatalog(input);
      if (epoch !== this.mutationEpoch) return null;
      validateSnapshot(snapshot);
      if (snapshot.revision !== input.expectedRevision && snapshot.revision !== input.expectedRevision + 1) {
        throw new AppError('IPC_ERROR', 'Agent settings result revision is invalid');
      }
      if (snapshot.modelCatalogRevision !== input.expectedModelCatalogRevision) {
        throw new AppError('IPC_ERROR', 'Agent settings result Model catalog revision is invalid');
      }
      return cloneAgentSettingsSnapshot(snapshot);
    } catch (error) {
      if (epoch !== this.mutationEpoch) return null;
      throw error;
    }
  }

  async testDelegation(input: DelegationRequestInput): Promise<DelegationReceipt | null> {
    const inputError = delegationRequestValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const epoch = ++this.delegationEpoch;
    try {
      const receipt = await this.delegationService.testDelegation(input);
      if (epoch !== this.delegationEpoch) return null;
      const validationError = delegationReceiptValidationError(receipt);
      if (validationError) throw new AppError('IPC_ERROR', validationError);
      if (
        receipt.agentRevision !== input.expectedRevision
        || receipt.modelCatalogRevision !== input.expectedModelCatalogRevision
        || receipt.route.id !== input.routeId
        || receipt.taskSummary !== input.taskSummary
      ) {
        throw new AppError('IPC_ERROR', 'Delegation receipt does not match the current request');
      }
      return cloneDelegationReceipt(receipt);
    } catch (error) {
      if (epoch !== this.delegationEpoch) return null;
      throw error;
    }
  }
}

function validateSnapshot(snapshot: AgentSettingsSnapshot): void {
  const validationError = agentSettingsSnapshotValidationError(snapshot);
  if (validationError) throw new AppError('IPC_ERROR', validationError);
}
