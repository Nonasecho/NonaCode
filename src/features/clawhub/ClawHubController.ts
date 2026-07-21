import type { ClawHubService } from '../../contracts/ClawHubService';
import type {
  ClawHubBrowseInput,
  ClawHubBrowseResult,
  ClawHubDetail,
  ClawHubDetailInput,
  ClawHubMutationInput,
  ClawHubMutationResult,
} from '../../domain/clawHub';
import {
  clawHubBrowseInputValidationError,
  clawHubBrowseResultValidationError,
  clawHubDetailInputValidationError,
  clawHubDetailValidationError,
  clawHubMutationInputValidationError,
  clawHubMutationResultValidationError,
  cloneClawHubBrowseInput,
  cloneClawHubBrowseResult,
  cloneClawHubDetail,
  cloneClawHubDetailInput,
  cloneClawHubMutationInput,
  cloneClawHubMutationResult,
  normalizeClawHubQuery,
  sortClawHubEntries,
} from '../../domain/clawHub';
import { AppError } from '../../shared/types';

export class ClawHubController {
  private browseEpoch = 0;
  private detailEpoch = 0;
  private mutationGeneration = 0;
  private readonly mutationEpochs = new Map<string, number>();

  constructor(private readonly service: ClawHubService) {}

  cancelReads(): void {
    this.browseEpoch += 1;
    this.detailEpoch += 1;
  }

  cancelDetail(): void {
    this.detailEpoch += 1;
  }

  cancelAll(): void {
    this.cancelReads();
    this.mutationGeneration += 1;
    this.mutationEpochs.clear();
  }

  async browse(input: ClawHubBrowseInput): Promise<ClawHubBrowseResult | null> {
    const error = clawHubBrowseInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    const detached = cloneClawHubBrowseInput(input);
    const epoch = ++this.browseEpoch;
    try {
      const result = await this.service.browse(detached);
      if (epoch !== this.browseEpoch) return null;
      validateBrowseResult(result, detached);
      return cloneClawHubBrowseResult(result);
    } catch (cause) {
      if (epoch !== this.browseEpoch) return null;
      throw cause;
    }
  }

  async loadDetail(input: ClawHubDetailInput): Promise<ClawHubDetail | null> {
    const error = clawHubDetailInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    const detached = cloneClawHubDetailInput(input);
    const epoch = ++this.detailEpoch;
    try {
      const result = await this.service.loadDetail(detached);
      if (epoch !== this.detailEpoch) return null;
      validateDetail(result, detached);
      return cloneClawHubDetail(result);
    } catch (cause) {
      if (epoch !== this.detailEpoch) return null;
      throw cause;
    }
  }

  async mutate(input: ClawHubMutationInput): Promise<ClawHubMutationResult | null> {
    const error = clawHubMutationInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    if (this.mutationEpochs.has(input.entryId)) {
      throw new AppError('VALIDATION_ERROR', 'Another operation for this ClawHub entry is already in progress');
    }
    const detached = cloneClawHubMutationInput(input);
    const generation = this.mutationGeneration;
    const epoch = (this.mutationEpochs.get(input.entryId) ?? 0) + 1;
    this.mutationEpochs.set(input.entryId, epoch);
    this.cancelReads();
    try {
      const result = await this.service.mutate(detached);
      if (!this.isCurrentMutation(input.entryId, epoch, generation)) return null;
      validateMutationResult(result, detached);
      return cloneClawHubMutationResult(result);
    } catch (cause) {
      if (!this.isCurrentMutation(input.entryId, epoch, generation)) return null;
      throw cause;
    } finally {
      if (this.isCurrentMutation(input.entryId, epoch, generation)) {
        this.mutationEpochs.delete(input.entryId);
      }
    }
  }

  private isCurrentMutation(entryId: string, epoch: number, generation: number): boolean {
    return generation === this.mutationGeneration && this.mutationEpochs.get(entryId) === epoch;
  }
}

function validateBrowseResult(result: ClawHubBrowseResult, input: ClawHubBrowseInput): void {
  const error = clawHubBrowseResultValidationError(result);
  if (error) throw new AppError('IPC_ERROR', error);
  const normalizedQuery = normalizeClawHubQuery(input.query);
  if (result.normalizedQuery !== normalizedQuery || result.sort !== input.sort) {
    throw new AppError('IPC_ERROR', 'ClawHub browse result does not match the current request');
  }
  const expectedOrder = sortClawHubEntries(result.entries, input.sort, normalizedQuery).map((entry) => entry.id);
  if (expectedOrder.some((entryId, index) => entryId !== result.entries[index]?.id)) {
    throw new AppError('IPC_ERROR', 'ClawHub browse result order is inconsistent');
  }
}

function validateDetail(result: ClawHubDetail, input: ClawHubDetailInput): void {
  const error = clawHubDetailValidationError(result);
  if (error) throw new AppError('IPC_ERROR', error);
  if (result.catalogRevision !== input.expectedCatalogRevision || result.entry.id !== input.entryId) {
    throw new AppError('IPC_ERROR', 'ClawHub detail does not match the current selection');
  }
}

function validateMutationResult(result: ClawHubMutationResult, input: ClawHubMutationInput): void {
  const error = clawHubMutationResultValidationError(result);
  if (error) throw new AppError('IPC_ERROR', error);
  if (result.action !== input.action
    || result.entry.id !== input.entryId
    || result.targetVersion !== input.targetVersion
    || result.conflictPolicy !== input.conflictPolicy
    || result.catalogRevision !== input.expectedCatalogRevision) {
    throw new AppError('IPC_ERROR', 'ClawHub mutation result does not match the current request');
  }
  if (result.outcome === 'blocked') {
    if (result.entry.installedSkillId !== input.expectedInstalledSkillId
      || result.entry.installedSkillRevision !== input.expectedInstalledSkillRevision) {
      throw new AppError('IPC_ERROR', 'Blocked ClawHub result changed the installed Skill');
    }
    return;
  }
  if (!result.skill || !result.preview || result.skill.version !== input.targetVersion) {
    throw new AppError('IPC_ERROR', 'ClawHub mutation result is missing canonical Skill data');
  }
  if (input.action === 'update' && result.skill.id !== input.expectedInstalledSkillId) {
    throw new AppError('IPC_ERROR', 'ClawHub update changed the stable Skill identity');
  }
  if (result.outcome === 'replaced' && result.skill.id !== input.expectedInstalledSkillId) {
    throw new AppError('IPC_ERROR', 'ClawHub replacement changed the stable Skill identity');
  }
}
