import { MEMORY_ORGANIZER_SCOPE_LIMIT } from './constraints';
import { boundedText, canonicalId, canonicalText, cloneMemoryOrganizerRunSummary, cloneMemoryOrganizerSettingsDraft, includes, isRecord, memoryOrganizerRunInputValidationError, memoryQuotaLevel, memoryQuotaScopeKeyValidationError, nonNegativeInteger, positiveInteger } from './primitives';
import { MEMORY_QUOTA_LEVELS, type MemoryOrganizerHistorySnapshot, type MemoryOrganizerRunInput, type MemoryOrganizerSettings, type MemoryOrganizerSettingsUpdateInput } from './types';

/**
 * The model helpers: clone functions for every value, the input factories and the quota/schedule maths.
 *
 * Part of the split of the former 1 056-line `domain/memoryOrganizer.ts`. The modules are banded by the
 * dependency order of the original declarations; no symbol changed name or kind.
 */
export function cloneMemoryOrganizerSettings(settings: MemoryOrganizerSettings): MemoryOrganizerSettings {
  return {
    ...cloneMemoryOrganizerSettingsDraft(settings),
    revision: settings.revision,
    nextRunAt: settings.nextRunAt,
  };
}

export function cloneMemoryOrganizerSettingsUpdateInput(
  input: MemoryOrganizerSettingsUpdateInput,
): MemoryOrganizerSettingsUpdateInput {
  return { expectedRevision: input.expectedRevision, draft: cloneMemoryOrganizerSettingsDraft(input.draft) };
}

export function cloneMemoryOrganizerHistorySnapshot(
  snapshot: MemoryOrganizerHistorySnapshot,
): MemoryOrganizerHistorySnapshot {
  return { ...snapshot, runs: snapshot.runs.map(cloneMemoryOrganizerRunSummary) };
}

export function createMemoryOrganizerRunInput(
  settings: MemoryOrganizerSettings,
  workspacePath: string | null,
): MemoryOrganizerRunInput {
  const input = { expectedSettingsRevision: settings.revision, workspacePath };
  const error = memoryOrganizerRunInputValidationError(input);
  if (error) throw new Error(error);
  return input;
}

export function memoryOrganizerRunReadInputValidationError(value: unknown): string | null {
  return isRecord(value) && canonicalId(value.runId)
    ? null
    : 'Memory Organizer run read input is invalid';
}

export function memoryOrganizerSettingsUpdateCorrespondenceError(
  input: MemoryOrganizerSettingsUpdateInput,
  result: MemoryOrganizerSettings,
): string | null {
  if (result.revision !== input.expectedRevision + 1) return 'Memory Organizer settings revision mismatch';
  const expected = cloneMemoryOrganizerSettingsDraft(input.draft);
  const actual = cloneMemoryOrganizerSettingsDraft(result);
  return JSON.stringify(actual) === JSON.stringify(expected)
    ? null
    : 'Memory Organizer settings result does not match its input';
}

export function memoryOrganizerModelRefValidationError(value: unknown): string | null {
  if (!isRecord(value)
    || !canonicalId(value.id)
    || !canonicalId(value.providerId)
    || !boundedText(value.label)) {
    return 'Memory Organizer Model reference is invalid';
  }
  return null;
}

export function memoryQuotaRowValidationError(value: unknown): string | null {
  const scopeError = memoryQuotaScopeKeyValidationError(value);
  if (scopeError) return scopeError;
  if (!isRecord(value)) return 'Memory quota row must be an object';
  for (const field of [value.used, value.limit, value.headroom, value.unreviewedCount, value.archivedCount]) {
    if (!nonNegativeInteger(field)) return 'Memory quota row counts are invalid';
  }
  if (value.oldestUnreviewedAgeDays !== null && !nonNegativeInteger(value.oldestUnreviewedAgeDays)) {
    return 'Memory quota oldest unreviewed age is invalid';
  }
  if (!includes(MEMORY_QUOTA_LEVELS, value.level)) return 'Memory quota row level is invalid';
  if (value.limit !== MEMORY_ORGANIZER_SCOPE_LIMIT
    || value.headroom !== (value.limit as number) - (value.used as number)) {
    return 'Memory quota row limit or headroom is inconsistent';
  }
  if (value.level !== memoryQuotaLevel(value.headroom as number)) {
    return 'Memory quota row level is inconsistent';
  }
  return null;
}

export function memoryOrganizerEntryRefValidationError(value: unknown): string | null {
  return isRecord(value)
    && canonicalId(value.id)
    && canonicalText(value.slug)
    && positiveInteger(value.expectedRevision)
    ? null
    : 'Memory Organizer entry reference is invalid';
}

export function canonicalStringArrayError(value: unknown, maximum: number, allowEmpty: boolean): string | null {
  if (!Array.isArray(value) || value.length > maximum || (!allowEmpty && value.length === 0)) {
    return 'must be a bounded array';
  }
  const seen = new Set<string>();
  for (const item of value) {
    if (!boundedText(item)) return 'contains invalid text';
    if (seen.has(item as string)) return 'contains duplicates';
    seen.add(item as string);
  }
  return null;
}
