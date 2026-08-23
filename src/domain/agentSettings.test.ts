import { describe, expect, it } from 'vitest';
import {
  MAX_DELEGATION_TASK_SUMMARY_LENGTH,
  agentSettingsMutationValidationError,
  agentSettingsSnapshotValidationError,
  cloneAgentSettingsSnapshot,
  cloneRetriableAgentSettingsMutation,
  cloneDelegationReceipt,
  delegationReceiptValidationError,
  projectAgentSettingsSnapshot,
  type DelegationReceipt,
} from './agentSettings';
import { createAgentSettingsFixture } from '../mocks/fixtures/agentSettingsFixtures';
import { createProviderModelSettingsFixture } from '../mocks/fixtures/providerModelSettingsFixtures';

describe('agent settings domain', () => {
  it('projects a valid detached snapshot from the canonical Model catalog', () => {
    const state = createAgentSettingsFixture();
    const snapshot = projectAgentSettingsSnapshot(state, createProviderModelSettingsFixture());

    expect(agentSettingsSnapshotValidationError(snapshot)).toBeNull();
    expect(snapshot.defaultOrchestratorId).toBe('orchestrator-main');
    expect(snapshot.availableModels.map((model) => model.id)).toEqual([
      'claude-sonnet',
      'gpt-5-codex',
      'gemini-pro',
      'local-code',
    ]);
    const clone = cloneAgentSettingsSnapshot(snapshot);
    clone.templates[0].displayName = 'Changed';
    clone.availableModels[0].label = 'Changed';
    expect(snapshot.templates[0].displayName).toBe('Nona Orchestrator');
    expect(snapshot.availableModels[0].label).toBe('Claude Sonnet');
  });

  it('projects an explicit fallback without changing the preferred Model', () => {
    const providers = createProviderModelSettingsFixture();
    const gptModel = providers.providers
      .find((provider) => provider.id === 'openai')
      ?.models.find((model) => model.id === 'gpt-5-codex');
    if (!gptModel) throw new Error('GPT-5 Codex fixture missing');
    gptModel.enabled = false;
    const snapshot = projectAgentSettingsSnapshot(createAgentSettingsFixture(), providers);
    const template = snapshot.templates.find((candidate) => candidate.id === 'implementation-specialist');

    expect(template).toMatchObject({
      preferredModelId: 'gpt-5-codex',
      effectiveModelId: 'claude-sonnet',
      modelBindingStatus: 'fallback',
    });
    expect(agentSettingsSnapshotValidationError(snapshot)).toBeNull();
  });

  it('rejects malformed identity, default, route, and mutation shapes', () => {
    const snapshot = projectAgentSettingsSnapshot(
      createAgentSettingsFixture(),
      createProviderModelSettingsFixture(),
    );
    expect(agentSettingsSnapshotValidationError({
      ...snapshot,
      defaultOrchestratorId: 'research-specialist',
    })).toContain('default orchestrator');
    expect(agentSettingsSnapshotValidationError({
      ...snapshot,
      routes: [...snapshot.routes, { ...snapshot.routes[0], id: 'route-duplicate' }],
    })).toContain('pairs must be unique');
    expect(agentSettingsSnapshotValidationError({
      ...snapshot,
      templates: snapshot.templates.map((template) => (
        template.id === 'orchestrator-main' ? { ...template, displayName: ' untrimmed' } : template
      )),
    })).toContain('display name');
    expect(agentSettingsMutationValidationError({
      action: 'remove-template',
      expectedRevision: 0,
      expectedModelCatalogRevision: 1,
      templateId: 'research-specialist',
    })).toContain('revision');
  });

  it('accepts a catalog with no Subagents and no delegation routes', () => {
    const state = createAgentSettingsFixture();
    state.templates = state.templates.filter((template) => template.kind === 'orchestrator');
    state.routes = [];

    const snapshot = projectAgentSettingsSnapshot(state, createProviderModelSettingsFixture());
    expect(snapshot.templates.every((template) => template.kind === 'orchestrator')).toBe(true);
    expect(snapshot.routes).toEqual([]);
    expect(agentSettingsSnapshotValidationError(snapshot)).toBeNull();
  });

  it('retains only content-free Agent mutations for generic retry', () => {
    expect(cloneRetriableAgentSettingsMutation({
      action: 'update-template',
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      templateId: 'research-specialist',
      displayName: 'Research Specialist',
      role: 'Researches',
      description: '',
      instructions: 'Sensitive authored instructions',
      preferredModelId: 'gemini-pro',
    })).toBeNull();
    expect(cloneRetriableAgentSettingsMutation({
      action: 'create-route',
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      route: {
        id: 'route-sensitive',
        label: 'Authored route label',
        enabled: true,
        sourceAgentId: 'orchestrator-main',
        targetAgentId: 'research-specialist',
        triggerPolicy: 'confirm',
      },
    })).toBeNull();
    expect(cloneRetriableAgentSettingsMutation({
      action: 'set-route-enabled',
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      routeId: 'route-research',
      enabled: false,
    })).toEqual({
      action: 'set-route-enabled',
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      routeId: 'route-research',
      enabled: false,
    });
  });

  it('validates and deeply clones a non-executing delegation receipt', () => {
    const receipt: DelegationReceipt = {
      id: 'delegation-receipt-1',
      createdAt: '2026-07-18T00:00:00.000Z',
      outcome: 'simulated',
      executionOccurred: false,
      agentRevision: 1,
      modelCatalogRevision: 1,
      route: {
        id: 'route-research',
        label: 'Research handoff',
        enabled: true,
        sourceAgentId: 'orchestrator-main',
        targetAgentId: 'research-specialist',
        triggerPolicy: 'confirm',
      },
      source: {
        id: 'orchestrator-main',
        kind: 'orchestrator',
        displayName: 'Nona Orchestrator',
        role: 'Coordinates work',
      },
      target: {
        id: 'research-specialist',
        kind: 'subagent',
        displayName: 'Research Specialist',
        role: 'Collects evidence',
      },
      effectiveTargetModel: {
        id: 'gemini-pro',
        providerId: 'google',
        label: 'Gemini Pro',
        description: 'Long-context analysis',
      },
      taskSummary: 'Inspect the current implementation.',
    };

    expect(delegationReceiptValidationError(receipt)).toBeNull();
    const clone = cloneDelegationReceipt(receipt);
    clone.target.displayName = 'Changed';
    clone.route.label = 'Changed';
    expect(receipt.target.displayName).toBe('Research Specialist');
    expect(receipt.route.label).toBe('Research handoff');
    expect(delegationReceiptValidationError({ ...receipt, executionOccurred: true })).toContain('execution');

    const malformedReceipts = [
      { ...receipt, id: ' Invalid' },
      { ...receipt, createdAt: '2026-07-18' },
      { ...receipt, route: { ...receipt.route, enabled: false } },
      { ...receipt, source: { ...receipt.source, id: 'another-orchestrator' } },
      { ...receipt, target: { ...receipt.target, kind: 'orchestrator' } },
      { ...receipt, effectiveTargetModel: { ...receipt.effectiveTargetModel, providerId: 'Invalid Provider' } },
      { ...receipt, taskSummary: 'x'.repeat(MAX_DELEGATION_TASK_SUMMARY_LENGTH + 1) },
    ];
    for (const malformed of malformedReceipts) {
      expect(delegationReceiptValidationError(malformed)).not.toBeNull();
    }
  });
});
