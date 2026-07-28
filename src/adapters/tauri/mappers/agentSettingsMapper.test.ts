import { describe, expect, it } from 'vitest';
import type { AgentSettingsSnapshot, DelegationReceipt } from '../../../domain/agentSettings';
import { projectAgentSettingsSnapshot } from '../../../domain/agentSettings';
import { createAgentSettingsFixture } from '../../../mocks/fixtures/agentSettingsFixtures';
import { createProviderModelSettingsFixture } from '../../../mocks/fixtures/providerModelSettingsFixtures';
import { expectIpcMapperError } from '../../../test/tauriMapperTestUtils';
import { mapAgentSettingsSnapshotIpc, mapDelegationReceiptIpc } from './agentSettingsMapper';

describe('agentSettingsMapper', () => {
  it('maps a valid config snapshot into a deeply detached domain value', () => {
    const payload = createConfigAgentSnapshot();
    const snapshot = mapAgentSettingsSnapshotIpc(payload);

    expect(snapshot).toEqual(payload);
    expect(snapshot).not.toBe(payload);
    expect(snapshot.capabilities).not.toBe(payload.capabilities);
    expect(snapshot.availableModels).not.toBe(payload.availableModels);
    expect(snapshot.availableModels[0]).not.toBe(payload.availableModels[0]);
    expect(snapshot.templates).not.toBe(payload.templates);
    expect(snapshot.templates[0]).not.toBe(payload.templates[0]);
    expect(snapshot.routes).not.toBe(payload.routes);
    expect(snapshot.routes[0]).not.toBe(payload.routes[0]);
  });

  it('maps a valid receipt into a deeply detached domain value', () => {
    const payload = createDelegationReceiptPayload();
    const receipt = mapDelegationReceiptIpc(payload);

    expect(receipt).toEqual(payload);
    expect(receipt).not.toBe(payload);
    expect(receipt.route).not.toBe(payload.route);
    expect(receipt.source).not.toBe(payload.source);
    expect(receipt.target).not.toBe(payload.target);
    expect(receipt.effectiveTargetModel).not.toBe(payload.effectiveTargetModel);
  });

  it.each([
    ['revision', '1'],
    ['modelCatalogRevision', null],
    ['defaultOrchestratorId', 1],
    ['defaultModelId', null],
    ['availableModels', {}],
    ['templates', null],
    ['routes', {}],
  ])('rejects malformed snapshot field %s', (field, value) => {
    expectIpcMapperError(
      () => mapAgentSettingsSnapshotIpc({ ...createConfigAgentSnapshot(), [field]: value }),
      { context: { context: 'agent settings snapshot', field } },
    );
  });

  it('rejects unsupported capability, Agent, binding, and route enums', () => {
    const fixture = createConfigAgentSnapshot();
    expectIpcMapperError(
      () => mapAgentSettingsSnapshotIpc({
        ...fixture,
        capabilities: { ...fixture.capabilities, persistence: 'session-only' },
      }),
      { context: { field: 'persistence', value: 'session-only' } },
    );
    expectIpcMapperError(
      () => mapAgentSettingsSnapshotIpc({
        ...fixture,
        templates: [{ ...fixture.templates[0], kind: 'manager' }, ...fixture.templates.slice(1)],
      }),
      { context: { field: 'kind', value: 'manager' } },
    );
    expectIpcMapperError(
      () => mapAgentSettingsSnapshotIpc({
        ...fixture,
        templates: [{
          ...fixture.templates[0],
          modelBindingStatus: 'unavailable',
        }, ...fixture.templates.slice(1)],
      }),
      { context: { field: 'modelBindingStatus', value: 'unavailable' } },
    );
    expectIpcMapperError(
      () => mapAgentSettingsSnapshotIpc({
        ...fixture,
        routes: [{ ...fixture.routes[0], triggerPolicy: 'automatic' }],
      }),
      { context: { field: 'triggerPolicy', value: 'automatic' } },
    );
  });

  it('rejects malformed nested models, templates, routes, and aggregate invariants', () => {
    const fixture = createConfigAgentSnapshot();
    expectIpcMapperError(
      () => mapAgentSettingsSnapshotIpc({ ...fixture, availableModels: [null] }),
      { context: { context: 'agent settings model 0', field: 'payload' } },
    );
    expectIpcMapperError(
      () => mapAgentSettingsSnapshotIpc({
        ...fixture,
        availableModels: [{ ...fixture.availableModels[0], providerId: null }],
      }),
      { context: { context: 'agent settings model 0', field: 'providerId' } },
    );
    expectIpcMapperError(
      () => mapAgentSettingsSnapshotIpc({
        ...fixture,
        templates: [{ ...fixture.templates[0], enabled: 1 }],
      }),
      { context: { context: 'agent settings template 0', field: 'enabled' } },
    );
    expectIpcMapperError(
      () => mapAgentSettingsSnapshotIpc({
        ...fixture,
        routes: [{ ...fixture.routes[0], targetAgentId: 'missing-template' }],
      }),
      { context: { context: 'agent settings snapshot' } },
    );
    expectIpcMapperError(
      () => mapAgentSettingsSnapshotIpc({
        ...fixture,
        templates: fixture.templates.map((template) => (
          template.id === 'orchestrator-main'
            ? { ...template, effectiveModelId: 'gpt-5-codex' }
            : template
        )),
      }),
      { context: { context: 'agent settings snapshot' } },
    );
  });

  it('rejects accessor-backed capability records without invoking the getter', () => {
    let accessed = false;
    const payload: Record<string, unknown> = { ...createConfigAgentSnapshot() };
    Object.defineProperty(payload, 'capabilities', {
      enumerable: true,
      get() {
        accessed = true;
        return {};
      },
    });

    expectIpcMapperError(
      () => mapAgentSettingsSnapshotIpc(payload),
      { context: { context: 'agent settings snapshot', field: 'capabilities' } },
    );
    expect(accessed).toBe(false);
  });

  it('rejects malformed receipt scalar, nested identity, route, model, and execution fields', () => {
    const receipt = createDelegationReceiptPayload();
    for (const malformed of [
      { ...receipt, createdAt: '2026-07-28' },
      { ...receipt, outcome: 'executed' },
      { ...receipt, executionOccurred: true },
      { ...receipt, route: { ...receipt.route, enabled: false } },
      { ...receipt, source: { ...receipt.source, kind: 'subagent' } },
      { ...receipt, target: { ...receipt.target, id: 'another-target' } },
      { ...receipt, effectiveTargetModel: { ...receipt.effectiveTargetModel, providerId: null } },
      { ...receipt, taskSummary: null },
    ]) {
      expectIpcMapperError(() => mapDelegationReceiptIpc(malformed));
    }
  });
});

export function createConfigAgentSnapshot(): AgentSettingsSnapshot {
  const snapshot = projectAgentSettingsSnapshot(
    createAgentSettingsFixture(),
    createProviderModelSettingsFixture(),
  );
  return {
    ...snapshot,
    capabilities: { ...snapshot.capabilities, persistence: 'config' },
    availableModels: snapshot.availableModels.map((model) => ({ ...model })),
    templates: snapshot.templates.map((template) => ({ ...template })),
    routes: snapshot.routes.map((route) => ({ ...route })),
  };
}

export function createDelegationReceiptPayload(): DelegationReceipt {
  const snapshot = createConfigAgentSnapshot();
  const route = snapshot.routes[0];
  const source = snapshot.templates.find((template) => template.id === route.sourceAgentId);
  const target = snapshot.templates.find((template) => template.id === route.targetAgentId);
  const effectiveTargetModel = snapshot.availableModels.find(
    (model) => model.id === target?.effectiveModelId,
  );
  if (!source || !target || !effectiveTargetModel) throw new Error('Agent fixture is inconsistent');
  return {
    id: 'delegation-receipt-00000000-0000-4000-8000-000000000001',
    createdAt: '2026-07-28T12:34:56.789Z',
    outcome: 'simulated',
    executionOccurred: false,
    agentRevision: snapshot.revision,
    modelCatalogRevision: snapshot.modelCatalogRevision,
    route: { ...route },
    source: {
      id: source.id,
      kind: source.kind,
      displayName: source.displayName,
      role: source.role,
    },
    target: {
      id: target.id,
      kind: target.kind,
      displayName: target.displayName,
      role: target.role,
    },
    effectiveTargetModel: { ...effectiveTargetModel },
    taskSummary: 'Collect source-backed evidence.',
  };
}
