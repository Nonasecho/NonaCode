import type {
  MemoryBrowseInput,
  MemoryBrowseItem,
  MemoryBrowsePage,
  MemoryDetail,
  MemoryMatchField,
  MemoryReadInput,
} from '../domain/memory';
import {
  MEMORY_MATCH_FIELDS,
  MEMORY_MAX_ENTRIES,
  cloneMemoryBrowsePage,
  cloneMemoryDetail,
  cloneMemorySummary,
  createMemoryMatch,
  memoryBrowseInputValidationError,
  memoryBrowsePageValidationError,
  memoryCursorFromOffset,
  memoryCursorOffset,
  memoryDetailValidationError,
  memoryIsVisibleInWorkspace,
  memoryMatchesFilters,
  memoryReadInputValidationError,
} from '../domain/memory';
import { AppError } from '../shared/types';
import { createMemoryFixtures } from './fixtures/memoryFixtures';

export type MemoryFixtureFactory = () => MemoryDetail[];

export class MockMemoryStore {
  private memories: MemoryDetail[];
  private generation = 0;

  constructor(private readonly fixtureFactory: MemoryFixtureFactory = createMemoryFixtures) {
    this.memories = this.loadFixtures();
  }

  getGeneration(): number {
    return this.generation;
  }

  assertGeneration(expected: number): void {
    if (expected !== this.generation) {
      throw new AppError('VALIDATION_ERROR', 'Memory state changed during the operation');
    }
  }

  readAll(): MemoryDetail[] {
    return this.memories.map(cloneMemoryDetail);
  }

  browse(input: MemoryBrowseInput): MemoryBrowsePage {
    const inputError = memoryBrowseInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const matches = this.memories
      .filter((memory) => memoryIsVisibleInWorkspace(memory, input.workspacePath))
      .filter((memory) => memoryMatchesFilters(memory, input.scopeFilter, input.typeFilter))
      .map((memory) => ({ memory, match: createMemoryMatch(memory, input.query) }))
      .filter((item) => !input.query || item.match !== null)
      .sort((left, right) => compareBrowseCandidates(left, right, Boolean(input.query)));
    const offset = memoryCursorOffset(input.cursor);
    if (offset > matches.length) {
      throw new AppError('VALIDATION_ERROR', 'Memory cursor exceeds the filtered result count');
    }
    const pageItems = matches.slice(offset, offset + input.limit).map<MemoryBrowseItem>((item) => ({
      memory: cloneMemorySummary(item.memory),
      match: item.match ? { ...item.match } : null,
    }));
    const nextOffset = offset + pageItems.length;
    const page: MemoryBrowsePage = {
      workspacePath: input.workspacePath,
      normalizedQuery: input.query,
      scopeFilter: input.scopeFilter,
      typeFilter: input.typeFilter,
      items: pageItems,
      total: matches.length,
      nextCursor: memoryCursorFromOffset(nextOffset, matches.length),
    };
    const pageError = memoryBrowsePageValidationError(page);
    if (pageError) throw new AppError('VALIDATION_ERROR', pageError);
    return cloneMemoryBrowsePage(page);
  }

  read(input: MemoryReadInput): MemoryDetail {
    const inputError = memoryReadInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const memory = this.memories.find((candidate) => (
      candidate.id === input.memoryId
      && memoryIsVisibleInWorkspace(candidate, input.workspacePath)
    ));
    if (!memory) throw new AppError('NOT_FOUND', 'Memory entry was not found in the active workspace');
    return cloneMemoryDetail(memory);
  }

  reset(): void {
    this.generation += 1;
    this.memories = this.loadFixtures();
  }

  private loadFixtures(): MemoryDetail[] {
    const fixtures = this.fixtureFactory();
    if (!Array.isArray(fixtures) || fixtures.length > MEMORY_MAX_ENTRIES) {
      throw new Error('Memory fixtures must be a bounded array');
    }
    const ids = new Set<string>();
    const slugs = new Set<string>();
    for (const memory of fixtures) {
      const error = memoryDetailValidationError(memory);
      if (error) throw new Error(error);
      if (ids.has(memory.id)) throw new Error(`Duplicate Memory fixture ID: ${memory.id}`);
      if (slugs.has(memory.slug)) throw new Error(`Duplicate Memory fixture slug: ${memory.slug}`);
      ids.add(memory.id);
      slugs.add(memory.slug);
    }
    for (const memory of fixtures) {
      for (const relation of memory.relations) {
        if (relation.availability !== 'available') continue;
        const target = fixtures.find((candidate) => candidate.id === relation.targetId);
        if (!target
          || target.slug !== relation.targetSlug
          || target.description !== relation.targetDescription) {
          throw new Error(`Memory relation target is inconsistent: ${memory.slug}:${relation.targetSlug}`);
        }
        if (target.scope === 'project'
          && (memory.scope === 'global' || memory.workspacePath !== target.workspacePath)) {
          throw new Error(`Available Memory relation crosses workspace visibility: ${memory.slug}:${relation.targetSlug}`);
        }
      }
    }
    return fixtures.map(cloneMemoryDetail);
  }
}

function compareBrowseCandidates(
  left: { memory: MemoryDetail; match: { field: MemoryMatchField } | null },
  right: { memory: MemoryDetail; match: { field: MemoryMatchField } | null },
  searching: boolean,
): number {
  if (searching && left.match && right.match) {
    const fieldDifference = MEMORY_MATCH_FIELDS.indexOf(left.match.field)
      - MEMORY_MATCH_FIELDS.indexOf(right.match.field);
    if (fieldDifference !== 0) return fieldDifference;
  }
  const timeDifference = Date.parse(right.memory.updatedAt) - Date.parse(left.memory.updatedAt);
  return timeDifference || left.memory.slug.localeCompare(right.memory.slug, 'en-US');
}
