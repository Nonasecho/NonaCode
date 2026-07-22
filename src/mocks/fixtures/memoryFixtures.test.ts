import { describe, expect, it } from 'vitest';
import { memoryDetailValidationError } from '../../domain/memory';
import { createEmptyMemoryFixtures, createMemoryFixtures } from './memoryFixtures';

describe('memory fixtures', () => {
  it('provide valid deterministic scopes, types, evidence, and relations', () => {
    const fixtures = createMemoryFixtures();
    expect(fixtures).toHaveLength(11);
    expect(fixtures.every((memory) => memoryDetailValidationError(memory) === null)).toBe(true);
    expect(new Set(fixtures.map((memory) => memory.type))).toEqual(new Set([
      'user', 'feedback', 'project', 'reference', 'daily',
    ]));
    expect(new Set(fixtures.map((memory) => memory.confidence))).toEqual(new Set([
      'low', 'medium', 'high',
    ]));
    expect(new Set(fixtures.map((memory) => memory.reviewStatus))).toEqual(new Set([
      'reviewed', 'unreviewed',
    ]));
    expect(fixtures.every((memory) => memory.revision === 1)).toBe(true);
    expect(fixtures.some((memory) => memory.relations.some((relation) => (
      relation.kind === 'supersedes' && relation.availability === 'available'
    )))).toBe(true);
    expect(fixtures.some((memory) => memory.relations.some((relation) => (
      relation.kind === 'conflicts-with' && relation.availability === 'missing'
    )))).toBe(true);
  });

  it('returns detached fixture graphs and an explicit empty variant', () => {
    const first = createMemoryFixtures();
    const second = createMemoryFixtures();
    first[0].aliases.push('changed');
    first[1].relations[0].targetDescription = 'changed';
    expect(second[0].aliases).not.toContain('changed');
    expect(second[1].relations[0].targetDescription).not.toBe('changed');
    expect(createEmptyMemoryFixtures()).toEqual([]);
  });
});
