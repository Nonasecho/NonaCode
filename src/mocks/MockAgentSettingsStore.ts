import type {
  AgentSettingsMutationInput,
  AgentSettingsSnapshot,
  AgentSettingsState,
  DelegationIdentitySnapshot,
  DelegationReceipt,
  DelegationRequestInput,
  DelegationRoute,
  StoredAgentTemplate,
} from '../domain/agentSettings';
import {
  agentSettingsMutationValidationError,
  agentSettingsSnapshotValidationError,
  cloneAgentSettingsSnapshot,
  cloneAgentSettingsState,
  cloneDelegationReceipt,
  delegationReceiptValidationError,
  delegationRequestValidationError,
  projectAgentSettingsSnapshot,
} from '../domain/agentSettings';
import { createAgentSettingsFixture } from './fixtures/agentSettingsFixtures';
import { MockProviderModelStore } from './MockProviderModelStore';
import { AppError } from '../shared/types';

export interface AgentIdentityCatalogEntry {
  id: string;
  kind: StoredAgentTemplate['kind'];
  enabled: boolean;
  displayName: string;
  role: string;
}

export interface AgentIdentityCatalogCapture {
  generation: number;
  revision: number;
  agents: AgentIdentityCatalogEntry[];
}

export class MockAgentSettingsStore {
  private state: AgentSettingsState;
  private generation = 0;

  constructor(
    private readonly providerModelStore: MockProviderModelStore,
    initialState: AgentSettingsState = createAgentSettingsFixture(),
  ) {
    this.state = cloneAgentSettingsState(initialState);
    const validationError = agentSettingsSnapshotValidationError(this.read());
    if (validationError) throw new Error(validationError);
  }

  getGeneration(): number {
    return this.generation;
  }

  assertGeneration(expected: number): void {
    if (expected !== this.generation) {
      throw new AppError('VALIDATION_ERROR', 'Agent settings changed during the operation');
    }
  }

  captureIdentityCatalog(): AgentIdentityCatalogCapture {
    return {
      generation: this.generation,
      revision: this.state.revision,
      agents: this.state.templates.map((template) => ({
        id: template.id,
        kind: template.kind,
        enabled: template.enabled,
        displayName: template.displayName,
        role: template.role,
      })),
    };
  }

  assertIdentityCatalogCurrent(capture: AgentIdentityCatalogCapture): void {
    if (capture.generation !== this.generation || capture.revision !== this.state.revision) {
      throw new AppError('VALIDATION_ERROR', 'Agent settings changed during the operation');
    }
  }

  read(): AgentSettingsSnapshot {
    return cloneAgentSettingsSnapshot(projectAgentSettingsSnapshot(this.state, this.providerModelStore.read()));
  }

  mutate(input: AgentSettingsMutationInput): AgentSettingsSnapshot {
    const inputError = agentSettingsMutationValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const providerSnapshot = this.providerModelStore.read();
    this.assertRevisions(input.expectedRevision, input.expectedModelCatalogRevision, providerSnapshot.revision);

    const next = cloneAgentSettingsState(this.state);
    switch (input.action) {
      case 'create-template':
        this.createTemplate(next, input.template);
        break;
      case 'update-template':
        this.updateTemplate(next, input);
        break;
      case 'set-template-enabled':
        requireTemplate(next, input.templateId).enabled = input.enabled;
        break;
      case 'remove-template':
        this.removeTemplate(next, input.templateId);
        break;
      case 'set-default-orchestrator':
        this.setDefaultOrchestrator(next, input.templateId);
        break;
      case 'create-route':
        this.createRoute(next, input.route);
        break;
      case 'update-route':
        this.updateRoute(next, input);
        break;
      case 'set-route-enabled':
        requireRoute(next, input.routeId).enabled = input.enabled;
        break;
      case 'remove-route':
        requireRoute(next, input.routeId);
        next.routes = next.routes.filter((route) => route.id !== input.routeId);
        break;
      default:
        assertNever(input);
    }

    this.normalizeDefaultOrchestrator(next);
    const projected = projectAgentSettingsSnapshot(next, providerSnapshot);
    const validationError = agentSettingsSnapshotValidationError(projected);
    if (validationError) throw new AppError('VALIDATION_ERROR', validationError);
    if (statesEqual(next, this.state)) return this.read();
    next.revision = this.state.revision + 1;
    this.state = cloneAgentSettingsState(next);
    return this.read();
  }

  testDelegation(
    input: DelegationRequestInput,
    receiptId: string,
    createdAt: string,
  ): DelegationReceipt {
    const inputError = delegationRequestValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const providerSnapshot = this.providerModelStore.read();
    this.assertRevisions(input.expectedRevision, input.expectedModelCatalogRevision, providerSnapshot.revision);
    const snapshot = projectAgentSettingsSnapshot(this.state, providerSnapshot);
    const route = snapshot.routes.find((candidate) => candidate.id === input.routeId);
    if (!route) throw new AppError('NOT_FOUND', `Delegation route not found: ${input.routeId}`);
    if (!route.enabled) throw new AppError('VALIDATION_ERROR', 'Delegation route is disabled');
    const source = snapshot.templates.find((template) => template.id === route.sourceAgentId);
    const target = snapshot.templates.find((template) => template.id === route.targetAgentId);
    if (!source || !target) throw new AppError('NOT_FOUND', 'Delegation route endpoint is missing');
    if (!source.enabled || !target.enabled) {
      throw new AppError('VALIDATION_ERROR', 'Delegation route endpoints must be enabled');
    }
    const effectiveTargetModel = snapshot.availableModels.find(
      (model) => model.id === target.effectiveModelId,
    );
    if (!effectiveTargetModel) throw new AppError('VALIDATION_ERROR', 'Delegation target Model is unavailable');
    const receipt: DelegationReceipt = {
      id: receiptId,
      createdAt,
      outcome: 'simulated',
      executionOccurred: false,
      agentRevision: snapshot.revision,
      modelCatalogRevision: snapshot.modelCatalogRevision,
      route: { ...route },
      source: identityFromTemplate(source),
      target: identityFromTemplate(target),
      effectiveTargetModel: { ...effectiveTargetModel },
      taskSummary: input.taskSummary,
    };
    const validationError = delegationReceiptValidationError(receipt);
    if (validationError) throw new AppError('VALIDATION_ERROR', validationError);
    return cloneDelegationReceipt(receipt);
  }

  reset(): void {
    this.generation += 1;
    this.state = createAgentSettingsFixture();
  }

  private assertRevisions(
    expectedRevision: number,
    expectedModelCatalogRevision: number,
    currentModelCatalogRevision: number,
  ): void {
    if (expectedRevision !== this.state.revision) {
      throw new AppError('VALIDATION_ERROR', 'Agent settings revision is stale');
    }
    if (expectedModelCatalogRevision !== currentModelCatalogRevision) {
      throw new AppError('VALIDATION_ERROR', 'Agent Model catalog revision is stale');
    }
  }

  private createTemplate(
    state: AgentSettingsState,
    input: Extract<AgentSettingsMutationInput, { action: 'create-template' }>['template'],
  ): void {
    if (state.templates.some((template) => template.id === input.id)) {
      throw new AppError('VALIDATION_ERROR', `Agent template already exists: ${input.id}`);
    }
    this.assertPreferredModelAvailable(input.preferredModelId);
    state.templates.push({ ...input, origin: 'custom' });
  }

  private updateTemplate(
    state: AgentSettingsState,
    input: Extract<AgentSettingsMutationInput, { action: 'update-template' }>,
  ): void {
    const template = requireTemplate(state, input.templateId);
    this.assertPreferredModelAvailable(input.preferredModelId);
    template.displayName = input.displayName;
    template.role = input.role;
    template.description = input.description;
    template.instructions = input.instructions;
    template.preferredModelId = input.preferredModelId;
  }

  private removeTemplate(state: AgentSettingsState, templateId: string): void {
    const template = requireTemplate(state, templateId);
    if (template.origin !== 'custom') {
      throw new AppError('VALIDATION_ERROR', 'Built-in Agent templates cannot be removed');
    }
    if (state.routes.some((route) => route.sourceAgentId === templateId || route.targetAgentId === templateId)) {
      throw new AppError('VALIDATION_ERROR', 'Remove delegation routes before removing this Agent template');
    }
    state.templates = state.templates.filter((candidate) => candidate.id !== templateId);
  }

  private setDefaultOrchestrator(state: AgentSettingsState, templateId: string): void {
    const template = requireTemplate(state, templateId);
    if (template.kind !== 'orchestrator' || !template.enabled) {
      throw new AppError('VALIDATION_ERROR', 'Default orchestrator must be an enabled orchestrator');
    }
    state.defaultOrchestratorId = templateId;
  }

  private createRoute(state: AgentSettingsState, route: DelegationRoute): void {
    if (state.routes.some((candidate) => candidate.id === route.id)) {
      throw new AppError('VALIDATION_ERROR', `Delegation route already exists: ${route.id}`);
    }
    state.routes.push({ ...route });
  }

  private updateRoute(
    state: AgentSettingsState,
    input: Extract<AgentSettingsMutationInput, { action: 'update-route' }>,
  ): void {
    const route = requireRoute(state, input.routeId);
    route.label = input.label;
    route.sourceAgentId = input.sourceAgentId;
    route.targetAgentId = input.targetAgentId;
    route.triggerPolicy = input.triggerPolicy;
  }

  private normalizeDefaultOrchestrator(state: AgentSettingsState): void {
    const current = state.templates.find((template) => template.id === state.defaultOrchestratorId);
    if (current?.kind === 'orchestrator' && current.enabled) return;
    const fallback = state.templates.find((template) => template.kind === 'orchestrator' && template.enabled);
    if (!fallback) throw new AppError('VALIDATION_ERROR', 'Agent settings require an enabled orchestrator');
    state.defaultOrchestratorId = fallback.id;
  }

  private assertPreferredModelAvailable(modelId: string): void {
    const catalog = this.providerModelStore.getComposerCatalog();
    if (!catalog.models.some((model) => model.id === modelId)) {
      throw new AppError('VALIDATION_ERROR', `Preferred Model is unavailable: ${modelId}`);
    }
  }
}

function requireTemplate(state: AgentSettingsState, templateId: string): StoredAgentTemplate {
  const template = state.templates.find((candidate) => candidate.id === templateId);
  if (!template) throw new AppError('NOT_FOUND', `Agent template not found: ${templateId}`);
  return template;
}

function requireRoute(state: AgentSettingsState, routeId: string): DelegationRoute {
  const route = state.routes.find((candidate) => candidate.id === routeId);
  if (!route) throw new AppError('NOT_FOUND', `Delegation route not found: ${routeId}`);
  return route;
}

function identityFromTemplate(template: StoredAgentTemplate): DelegationIdentitySnapshot {
  return {
    id: template.id,
    kind: template.kind,
    displayName: template.displayName,
    role: template.role,
  };
}

function statesEqual(left: AgentSettingsState, right: AgentSettingsState): boolean {
  return left.revision === right.revision
    && left.defaultOrchestratorId === right.defaultOrchestratorId
    && left.templates.length === right.templates.length
    && left.routes.length === right.routes.length
    && left.templates.every((template, index) => templateEqual(template, right.templates[index]))
    && left.routes.every((route, index) => routeEqual(route, right.routes[index]));
}

function templateEqual(left: StoredAgentTemplate, right: StoredAgentTemplate | undefined): boolean {
  return Boolean(right)
    && left.id === right?.id
    && left.kind === right.kind
    && left.origin === right.origin
    && left.enabled === right.enabled
    && left.displayName === right.displayName
    && left.role === right.role
    && left.description === right.description
    && left.instructions === right.instructions
    && left.preferredModelId === right.preferredModelId;
}

function routeEqual(left: DelegationRoute, right: DelegationRoute | undefined): boolean {
  return Boolean(right)
    && left.id === right?.id
    && left.label === right.label
    && left.enabled === right.enabled
    && left.sourceAgentId === right.sourceAgentId
    && left.targetAgentId === right.targetAgentId
    && left.triggerPolicy === right.triggerPolicy;
}

function assertNever(value: never): never {
  throw new AppError('VALIDATION_ERROR', `Unhandled Agent settings action: ${String(value)}`);
}
