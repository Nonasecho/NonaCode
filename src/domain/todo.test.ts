import { describe, expect, it } from 'vitest';
import {
  availableTodoStatusTransitions,
  cloneRetriableTodoMutation,
  cloneTodoSnapshot,
  createTodoMutationInput,
  projectTodoSnapshot,
  todoMutationInputValidationError,
  todoSnapshotValidationError,
  todoStateValidationError,
  todoStatusTransitionAllowed,
  todoStatusTone,
  updateTodoMutationInput,
} from './todo';

const fixtureItem = {
  id: 'todo-fixture-1',
  title: 'Review policy boundaries',
  description: 'Confirm this remains a session-only simulation.',
  status: 'pending' as const,
  createdAt: '2026-07-18T00:00:00.000Z',
  updatedAt: '2026-07-18T00:00:00.000Z',
};

function snapshot() {
  return projectTodoSnapshot('/workspace', { revision: 2, items: [fixtureItem] });
}

describe('todo domain', () => {
  it('projects simulated/session-only capabilities and detached items', () => {
    const projected = snapshot();
    expect(projected).toMatchObject({
      workspacePath: '/workspace',
      revision: 2,
      capabilities: {
        mutations: 'simulated',
        execution: 'unavailable',
        persistence: 'session-only',
        scope: 'workspace',
      },
    });
    expect(todoSnapshotValidationError(projected)).toBeNull();
    projected.items[0].title = 'Changed';
    expect(fixtureItem.title).toBe('Review policy boundaries');
  });

  it('accepts the config persistence capability so both routes share one validator', () => {
    const projected = snapshot();
    const configured = {
      ...projected,
      capabilities: { ...projected.capabilities, persistence: 'config' as const },
    };
    expect(todoSnapshotValidationError(configured)).toBeNull();
  });

  it('constructs normalized authored mutations from the current scope and revision', () => {
    expect(createTodoMutationInput(snapshot(), ' New Todo ', ' Description ')).toMatchObject({
      action: 'create-todo',
      workspacePath: '/workspace',
      expectedRevision: 2,
      title: 'New Todo',
      description: 'Description',
    });
    expect(updateTodoMutationInput(snapshot(), ' todo-fixture-1 ', ' Updated ', ' ')).toMatchObject({
      action: 'update-todo',
      todoId: 'todo-fixture-1',
      title: 'Updated',
      description: '',
    });
  });

  it('defines every legal transition and preserves same-state no-ops', () => {
    expect(availableTodoStatusTransitions('pending')).toEqual(['in-progress', 'cancelled']);
    expect(availableTodoStatusTransitions('in-progress')).toEqual(['pending', 'completed', 'cancelled']);
    expect(availableTodoStatusTransitions('completed')).toEqual(['pending']);
    expect(availableTodoStatusTransitions('cancelled')).toEqual(['pending']);
    expect(todoStatusTransitionAllowed('pending', 'pending')).toBe(true);
    expect(todoStatusTransitionAllowed('in-progress', 'in-progress')).toBe(true);
    expect(todoStatusTransitionAllowed('completed', 'completed')).toBe(true);
    expect(todoStatusTransitionAllowed('cancelled', 'cancelled')).toBe(true);
    expect(todoStatusTransitionAllowed('pending', 'completed')).toBe(false);
    expect(todoStatusTransitionAllowed('completed', 'pending')).toBe(true);
    expect(todoStatusTransitionAllowed('unknown' as never, 'pending')).toBe(false);
    expect(availableTodoStatusTransitions('unknown' as never)).toEqual([]);
    expect([
      todoStatusTone('pending'),
      todoStatusTone('in-progress'),
      todoStatusTone('completed'),
      todoStatusTone('cancelled'),
    ]).toEqual(['default', 'warning', 'success', 'muted']);
  });

  it('retains only content-free status/remove mutations for generic retry', () => {
    const create = createTodoMutationInput(snapshot(), 'Authored title', 'Authored description');
    const update = updateTodoMutationInput(snapshot(), fixtureItem.id, 'Authored title', 'Authored description');
    expect(cloneRetriableTodoMutation(create)).toBeNull();
    expect(cloneRetriableTodoMutation(update)).toBeNull();
    expect(cloneRetriableTodoMutation({
      action: 'set-status',
      workspacePath: '/workspace',
      expectedRevision: 2,
      todoId: fixtureItem.id,
      status: 'in-progress',
    })).toEqual({
      action: 'set-status',
      workspacePath: '/workspace',
      expectedRevision: 2,
      todoId: fixtureItem.id,
      status: 'in-progress',
    });
  });

  it('rejects malformed authored inputs, timestamps, duplicates, and creation reordering', () => {
    const create = createTodoMutationInput(snapshot(), 'Title', 'Description');
    expect(todoMutationInputValidationError(create)).toBeNull();
    expect(todoMutationInputValidationError({ ...create, title: ' Title ' })).toContain('trimmed');
    expect(todoMutationInputValidationError({ ...create, title: 'x'.repeat(161) })).toContain('exceeds');
    expect(todoMutationInputValidationError({ ...create, description: 'x'.repeat(2_001) })).toContain(
      'exceeds',
    );
    expect(todoMutationInputValidationError({ ...create, action: 'run-todo' })).toContain('action');
    expect(todoMutationInputValidationError({
      action: 'set-status',
      workspacePath: '/workspace',
      expectedRevision: 1,
      todoId: fixtureItem.id,
      status: 'blocked',
    })).toContain('status');
    expect(todoSnapshotValidationError({
      ...snapshot(),
      items: [{ ...fixtureItem, updatedAt: '2026-07-17T23:59:59.000Z' }],
    })).toContain('precede');
    expect(todoSnapshotValidationError({
      ...snapshot(),
      items: [{ ...fixtureItem, createdAt: '2026-07-18T08:00:00+08:00' }],
    })).toContain('canonical ISO');
    expect(todoStateValidationError({ revision: 1, items: [fixtureItem, { ...fixtureItem }] })).toContain(
      'unique',
    );
    expect(todoStateValidationError({
      revision: 1,
      items: [
        { ...fixtureItem, id: 'later', createdAt: '2026-07-18T00:00:01.000Z', updatedAt: '2026-07-18T00:00:01.000Z' },
        { ...fixtureItem, id: 'earlier' },
      ],
    })).toContain('creation order');
    expect(todoStateValidationError({
      revision: 1,
      items: Array.from({ length: 201 }, (_, index) => ({
        ...fixtureItem,
        id: `todo-${index}`,
      })),
    })).toContain('exceed');
  });

  it('returns fully detached snapshots', () => {
    const original = snapshot();
    const cloned = cloneTodoSnapshot(original);
    cloned.items[0].description = 'Changed';
    (cloned.capabilities as { mutations: string }).mutations = 'changed';
    expect(original.items[0].description).toContain('session-only');
    expect(original.capabilities.mutations).toBe('simulated');
  });
});
