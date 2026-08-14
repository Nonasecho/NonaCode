import { describe, expect, it } from 'vitest';
import { expectIpcMapperError } from '../../../test/tauriMapperTestUtils';
import { mapStageWorkflowSnapshotIpc } from './stageWorkflowMapper';

describe('stageWorkflowMapper', () => {
  it('maps a valid snapshot into a deeply detached domain value', () => {
    const payload = createSnapshotPayload();
    const snapshot = mapStageWorkflowSnapshotIpc(payload);

    expect(snapshot).toEqual(payload);
    expect(snapshot).not.toBe(payload);
    expect(snapshot.capabilities).not.toBe(payload.capabilities);
    expect(snapshot.availableModels[0]).not.toBe(payload.availableModels[0]);
    expect(snapshot.availableSkills[0]).not.toBe(payload.availableSkills[0]);
    expect(snapshot.stages[0]).not.toBe(payload.stages[0]);
    expect(snapshot.stages[0].skillIds).not.toBe(payload.stages[0].skillIds);
    expect(snapshot.stages[0].availableSkills).not.toBe(payload.stages[0].availableSkills);
  });

  it('accepts the Mock persistence combination so both routes share one mapper', () => {
    const payload = createSnapshotPayload();
    const snapshot = mapStageWorkflowSnapshotIpc({
      ...payload,
      capabilities: { ...payload.capabilities, persistence: 'session-only' },
    });

    expect(snapshot.capabilities.persistence).toBe('session-only');
  });

  it.each([
    ['workspacePath', 7],
    ['workspacePath', null],
    ['revision', '3'],
    ['revision', null],
    ['modelCatalogRevision', '2'],
    ['skillCatalogRevision', false],
    ['defaultModelId', 12],
    ['availableModels', {}],
    ['availableModels', null],
    ['availableSkills', {}],
    ['stages', null],
  ])('rejects malformed snapshot field %s', (field, value) => {
    expectIpcMapperError(
      () => mapStageWorkflowSnapshotIpc({ ...createSnapshotPayload(), [field]: value }),
      { context: { context: 'stage workflow snapshot', field } },
    );
  });

  it.each([[null], ['config'], [[]]])('rejects a non-record capabilities payload %s', (value) => {
    expectIpcMapperError(
      () => mapStageWorkflowSnapshotIpc({ ...createSnapshotPayload(), capabilities: value }),
      { context: { context: 'stage workflow snapshot capabilities', field: 'payload' } },
    );
  });

  it.each([
    ['configuration', 'persisted'],
    ['skillBinding', 'filesystem'],
    ['execution', 'simulated'],
    ['persistence', 'database'],
    ['scope', 'application'],
  ])('rejects unsupported capability enum %s', (field, value) => {
    const payload = createSnapshotPayload();
    expectIpcMapperError(
      () => mapStageWorkflowSnapshotIpc({
        ...payload,
        capabilities: { ...payload.capabilities, [field]: value },
      }),
      { context: { context: 'stage workflow capabilities', field, value } },
    );
  });

  it('rejects a capability record missing a required field', () => {
    const payload = createSnapshotPayload();
    const { scope: _scope, ...partial } = payload.capabilities;
    expectIpcMapperError(
      () => mapStageWorkflowSnapshotIpc({ ...payload, capabilities: partial }),
      { context: { context: 'stage workflow capabilities', field: 'scope' } },
    );
  });

  it.each([
    ['id', 7],
    ['providerId', null],
    ['label', 12],
    ['description', null],
  ])('rejects malformed model option field %s', (field, value) => {
    const payload = createSnapshotPayload();
    expectIpcMapperError(
      () => mapStageWorkflowSnapshotIpc({
        ...payload,
        availableModels: [{ ...payload.availableModels[0], [field]: value }],
      }),
      { context: { context: 'stage workflow model 0', field } },
    );
  });

  it.each([
    ['id', 7],
    ['name', null],
    ['description', 12],
    ['enabled', 'true'],
    ['health', 'degraded'],
  ])('rejects malformed available skill field %s', (field, value) => {
    const payload = createSnapshotPayload();
    expectIpcMapperError(
      () => mapStageWorkflowSnapshotIpc({
        ...payload,
        availableSkills: [{ ...payload.availableSkills[0], [field]: value }],
      }),
      { context: { context: 'stage workflow available skill', field } },
    );
  });

  it.each([
    ['id', 7],
    ['enabled', 'true'],
    ['required', null],
    ['label', 12],
    ['description', null],
    ['preferredModelId', false],
    ['effectiveModelId', null],
    ['availableSkills', {}],
  ])('rejects malformed stage field %s', (field, value) => {
    expectIpcMapperError(
      () => mapStageWorkflowSnapshotIpc(withStage0({ [field]: value })),
      { context: { context: 'stage workflow stage 0', field } },
    );
  });

  it('rejects unsupported stage model binding statuses', () => {
    expectIpcMapperError(
      () => mapStageWorkflowSnapshotIpc(withStage0({ modelBindingStatus: 'missing' })),
      { context: { context: 'stage workflow stage 0', field: 'modelBindingStatus', value: 'missing' } },
    );
    expectIpcMapperError(
      () => mapStageWorkflowSnapshotIpc(withStage0({ modelBindingStatus: null })),
      { context: { context: 'stage workflow stage 0', field: 'modelBindingStatus' } },
    );
  });

  it('rejects malformed stage skillIds arrays and non-string entries', () => {
    expectIpcMapperError(
      () => mapStageWorkflowSnapshotIpc(withStage0({ skillIds: 'planning-compass' })),
      { context: { context: 'stage workflow stage 0', field: 'skillIds' } },
    );
    expectIpcMapperError(
      () => mapStageWorkflowSnapshotIpc(withStage0({ skillIds: ['planning-compass', 7] })),
      { context: { context: 'stage workflow stage 0', field: 'skillIds[1]' } },
    );
  });

  it('rejects malformed per-stage available skill entries', () => {
    expectIpcMapperError(
      () => mapStageWorkflowSnapshotIpc(withStage0({ availableSkills: [null] })),
      { context: { context: 'stage workflow stage 0 available skill', field: 'payload' } },
    );
    expectIpcMapperError(
      () => mapStageWorkflowSnapshotIpc(withStage0({
        availableSkills: [{ ...createSnapshotPayload().availableSkills[0], health: 'offline' }],
      })),
      { context: { context: 'stage workflow stage 0 available skill', field: 'health', value: 'offline' } },
    );
  });

  it('rejects a non-record stage entry and a non-record snapshot payload', () => {
    const payload = createSnapshotPayload();
    expectIpcMapperError(
      () => mapStageWorkflowSnapshotIpc({ ...payload, stages: [null] }),
      { context: { context: 'stage workflow stage 0', field: 'payload' } },
    );
    expectIpcMapperError(() => mapStageWorkflowSnapshotIpc('tauri'), {
      context: { context: 'stage workflow snapshot', field: 'payload' },
    });
  });

  it('rejects domain invariants that survive field-level decoding', () => {
    const payload = createSnapshotPayload();
    expectIpcMapperError(
      () => mapStageWorkflowSnapshotIpc({ ...payload, revision: 0 }),
      { context: { context: 'stage workflow snapshot' }, message: 'Invalid stage workflow snapshot payload' },
    );
    expectIpcMapperError(
      () => mapStageWorkflowSnapshotIpc({
        ...payload,
        defaultModelId: 'unlisted-model',
        stages: payload.stages.map((stage) => ({
          ...stage,
          effectiveModelId: 'unlisted-model',
          modelBindingStatus: 'fallback',
        })),
      }),
    );
    expectIpcMapperError(
      () => mapStageWorkflowSnapshotIpc({
        ...payload,
        stages: [payload.stages[0], { ...payload.stages[1], id: payload.stages[0].id }],
      }),
    );
    expectIpcMapperError(
      () => mapStageWorkflowSnapshotIpc(withStage0({ modelBindingStatus: 'fallback' })),
    );
    expectIpcMapperError(
      () => mapStageWorkflowSnapshotIpc(withStage1({
        skillIds: ['planning-compass'],
        availableSkills: [],
      })),
    );
    expectIpcMapperError(
      () => mapStageWorkflowSnapshotIpc(withStage1({
        availableSkills: [{ ...createSnapshotPayload().availableSkills[1] }],
      })),
    );
  });
});

function createSnapshotPayload() {
  const planningCompass = {
    id: 'planning-compass',
    name: 'Planning Compass',
    description: 'Guides scope framing before implementation starts.',
    enabled: true,
    health: 'ready',
  };
  const releaseNotes = {
    id: 'release-notes',
    name: 'Release Notes',
    description: 'Summarises merged work into a release-ready changelog.',
    enabled: false,
    health: 'needs-attention',
  };
  return {
    workspacePath: '/workspace/alpha',
    revision: 4,
    modelCatalogRevision: 2,
    skillCatalogRevision: 3,
    capabilities: {
      configuration: 'simulated',
      skillBinding: 'simulated',
      execution: 'unavailable',
      persistence: 'config',
      scope: 'workspace',
    },
    defaultModelId: 'claude-sonnet',
    availableModels: [
      {
        id: 'claude-sonnet',
        providerId: 'anthropic',
        label: 'Claude Sonnet',
        description: 'Primary composer Model.',
      },
      {
        id: 'gpt-5-codex',
        providerId: 'openai',
        label: 'GPT-5 Codex',
        description: 'Coding Model.',
      },
    ],
    availableSkills: [planningCompass, releaseNotes],
    stages: [
      {
        id: 'design',
        enabled: true,
        required: true,
        label: 'Design',
        description: 'Shape the implementation boundary before code changes begin.',
        preferredModelId: 'claude-sonnet',
        skillIds: [],
        effectiveModelId: 'claude-sonnet',
        modelBindingStatus: 'available',
        availableSkills: [planningCompass, releaseNotes],
      },
      {
        id: 'research',
        enabled: true,
        required: false,
        label: 'Research',
        description: 'Collect source-backed evidence for uncertain technical choices.',
        preferredModelId: 'retired-model',
        skillIds: ['planning-compass'],
        effectiveModelId: 'claude-sonnet',
        modelBindingStatus: 'fallback',
        availableSkills: [planningCompass],
      },
    ],
  };
}

function withStage0(overrides: Record<string, unknown>) {
  const payload = createSnapshotPayload();
  return {
    ...payload,
    stages: [{ ...payload.stages[0], ...overrides }, payload.stages[1]],
  };
}

function withStage1(overrides: Record<string, unknown>) {
  const payload = createSnapshotPayload();
  return {
    ...payload,
    stages: [payload.stages[0], { ...payload.stages[1], ...overrides }],
  };
}
