import { describe, expect, it } from 'vitest';
import { executionPolicyStateValidationError } from '../../domain/executionPolicy';
import { todoStateValidationError } from '../../domain/todo';
import { createExecutionCoordinationFixture } from './executionCoordinationFixtures';

describe('executionCoordinationFixtures', () => {
  it('owns valid deterministic policy, message, and Todo business examples', () => {
    const fixture = createExecutionCoordinationFixture();
    expect(executionPolicyStateValidationError(fixture.policyState)).toBeNull();
    expect(todoStateValidationError(fixture.todoState)).toBeNull();
    expect(fixture.policyDefaults.find((preference) => preference.stageId === 'coding')).toEqual({
      stageId: 'coding',
      mode: 'worktree',
      applyPolicy: 'explicit',
      allowedOutputPaths: ['src/**', 'tests/**'],
    });
    expect(fixture.messageSpecs.map((message) => message.id)).toEqual([
      'message-fixture-1',
      'message-fixture-2',
    ]);
    expect(fixture.todoState.items.map((item) => item.id)).toEqual([
      'todo-fixture-1',
      'todo-fixture-2',
    ]);
  });

  it('returns detached fixture collections and nested values', () => {
    const first = createExecutionCoordinationFixture();
    first.policyState.preferences[0].allowedOutputPaths.push('changed/**');
    first.policyDefaults[2].allowedOutputPaths[0] = 'changed/**';
    first.messageSpecs[0].body = 'Changed';
    first.todoState.items[0].title = 'Changed';

    const second = createExecutionCoordinationFixture();
    expect(second.policyState.preferences[0].allowedOutputPaths).toEqual([]);
    expect(second.policyDefaults[2].allowedOutputPaths[0]).toBe('src/**');
    expect(second.messageSpecs[0].body).toContain('source-backed');
    expect(second.todoState.items[0].title).toContain('execution policy');
  });
});
