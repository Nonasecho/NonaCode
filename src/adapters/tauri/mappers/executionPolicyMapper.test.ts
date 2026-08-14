import { describe, expect, it } from 'vitest';
import { expectIpcMapperError } from '../../../test/tauriMapperTestUtils';
import { mapExecutionPolicySnapshotIpc } from './executionPolicyMapper';

describe('executionPolicyMapper', () => {
  it('maps a valid snapshot into a deeply detached domain value', () => {
    const payload = createSnapshotPayload();
    const snapshot = mapExecutionPolicySnapshotIpc(payload);

    expect(snapshot).toEqual(payload);
    expect(snapshot).not.toBe(payload);
    expect(snapshot.capabilities).not.toBe(payload.capabilities);
    expect(snapshot.stages[0]).not.toBe(payload.stages[0]);
    expect(snapshot.stages[0].allowedOutputPaths).not.toBe(payload.stages[0].allowedOutputPaths);
  });

  it('accepts the Mock persistence combination so both routes share one mapper', () => {
    const payload = createSnapshotPayload();
    const snapshot = mapExecutionPolicySnapshotIpc({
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
    ['stageWorkflowRevision', false],
    ['stages', {}],
    ['stages', null],
  ])('rejects malformed snapshot field %s', (field, value) => {
    expectIpcMapperError(
      () => mapExecutionPolicySnapshotIpc({ ...createSnapshotPayload(), [field]: value }),
      { context: { context: 'execution policy snapshot', field } },
    );
  });

  it.each([[null], ['config'], [[]]])('rejects a non-record capabilities payload %s', (value) => {
    expectIpcMapperError(
      () => mapExecutionPolicySnapshotIpc({ ...createSnapshotPayload(), capabilities: value }),
      { context: { context: 'execution policy snapshot capabilities', field: 'payload' } },
    );
  });

  it.each([
    ['configuration', 'persisted'],
    ['execution', 'simulated'],
    ['worktrees', 'simulated'],
    ['apply', 'auto'],
    ['persistence', 'database'],
    ['scope', 'application'],
  ])('rejects unsupported capability enum %s', (field, value) => {
    const payload = createSnapshotPayload();
    expectIpcMapperError(
      () => mapExecutionPolicySnapshotIpc({
        ...payload,
        capabilities: { ...payload.capabilities, [field]: value },
      }),
      { context: { context: 'execution policy snapshot capabilities', field, value } },
    );
  });

  it('rejects a capability record missing a required field', () => {
    const payload = createSnapshotPayload();
    const { scope: _scope, ...partial } = payload.capabilities;
    expectIpcMapperError(
      () => mapExecutionPolicySnapshotIpc({ ...payload, capabilities: partial }),
      { context: { context: 'execution policy snapshot capabilities', field: 'scope' } },
    );
  });

  it.each([
    ['stageId', 7],
    ['stageId', null],
    ['mode', 'sandbox'],
    ['applyPolicy', 'manual'],
    ['allowedOutputPaths', 'src/**'],
    ['stageLabel', 12],
    ['stageEnabled', 'true'],
    ['stageRequired', null],
  ])('rejects malformed stage field %s', (field, value) => {
    expectIpcMapperError(
      () => mapExecutionPolicySnapshotIpc(withStage0({ [field]: value })),
      { context: { context: 'execution policy snapshot stage 0', field } },
    );
  });

  it('rejects non-string allowedOutputPaths entries', () => {
    expectIpcMapperError(
      () => mapExecutionPolicySnapshotIpc(withStage0({ allowedOutputPaths: ['src/**', 7] })),
      { context: { context: 'execution policy snapshot stage 0', field: 'allowedOutputPaths[1]' } },
    );
  });

  it('rejects a non-record stage entry and a non-record snapshot payload', () => {
    const payload = createSnapshotPayload();
    expectIpcMapperError(
      () => mapExecutionPolicySnapshotIpc({ ...payload, stages: [null] }),
      { context: { context: 'execution policy snapshot stage 0', field: 'payload' } },
    );
    expectIpcMapperError(() => mapExecutionPolicySnapshotIpc('tauri'), {
      context: { context: 'execution policy snapshot', field: 'payload' },
    });
  });

  it('rejects domain invariants that survive field-level decoding', () => {
    const payload = createSnapshotPayload();
    expectIpcMapperError(
      () => mapExecutionPolicySnapshotIpc({ ...payload, revision: 0 }),
      { context: { context: 'execution policy snapshot' }, message: 'Invalid execution policy snapshot payload' },
    );
    expectIpcMapperError(
      () => mapExecutionPolicySnapshotIpc({
        ...payload,
        stages: [payload.stages[0], { ...payload.stages[1], stageId: payload.stages[0].stageId }],
      }),
    );
    // Readonly with paths survives field-level decoding but violates domain rules.
    expectIpcMapperError(
      () => mapExecutionPolicySnapshotIpc(withStage0({
        mode: 'readonly',
        applyPolicy: 'none',
        allowedOutputPaths: ['src/**'],
      })),
    );
    expectIpcMapperError(
      () => mapExecutionPolicySnapshotIpc(withStage0({ stageLabel: '  ' })),
    );
  });
});

function createSnapshotPayload() {
  return {
    workspacePath: '/workspace/alpha',
    revision: 4,
    stageWorkflowRevision: 2,
    capabilities: {
      configuration: 'simulated',
      execution: 'unavailable',
      worktrees: 'unavailable',
      apply: 'unavailable',
      persistence: 'config',
      scope: 'workspace',
    },
    stages: [
      {
        stageId: 'design',
        mode: 'readonly',
        applyPolicy: 'none',
        allowedOutputPaths: [],
        stageLabel: 'Design',
        stageEnabled: true,
        stageRequired: true,
      },
      {
        stageId: 'coding',
        mode: 'worktree',
        applyPolicy: 'explicit',
        allowedOutputPaths: ['src/**', 'tests/**'],
        stageLabel: 'Coding',
        stageEnabled: true,
        stageRequired: true,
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
