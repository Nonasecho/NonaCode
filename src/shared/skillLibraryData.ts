/**
 * Pure record helpers for cluster E's data caches (step 4 of the skill-library state split,
 * revised plan for the E cluster).
 *
 * E is not a control-flag cluster: its seven states are data caches written from 49 async paths, so
 * the reducer pattern of clusters A-D does not apply (it would add a wrapper layer at every write
 * site and grow the hook further). What the write sites *do* share is a handful of copy-and-update
 * idioms — the same three lines of "copy the record, delete the key, return the copy" appeared four
 * times in `useSkillLibraryState`. Factoring those out is the first step of moving the caches out:
 * pure, unit-testable, and it makes the hook smaller rather than larger.
 *
 * Identity discipline matches the reducers: when nothing changes, the original object comes back, so
 * `useMemo`/dependency comparisons downstream keep working.
 */

import type { SkillLibraryPreviewState } from './skillLibraryState';

/**
 * Preview-cache factories (E cluster, step 3a). The four-field preview literal was written out at
 * four call sites in `useSkillLibraryState`; these make the shape have one definition. They buy
 * consistency, not line count — the line reduction lives in moving the caches out of the hook.
 */
export function createLoadedPreviewState(data: SkillLibraryPreviewState['data']): SkillLibraryPreviewState {
  return { data, loading: false, error: null, showingRetainedData: false };
}

/** The state shown while a refresh is in flight but the previous snapshot is still worth showing. */
export function createLoadingPreviewState(data: SkillLibraryPreviewState['data']): SkillLibraryPreviewState {
  return { data, loading: true, error: null, showingRetainedData: false };
}

/**
 * The state after a failed preview load: not loading, carrying the error copy, and still showing the
 * previous data when there was any. Spelling this shape out at the call site made the relationship
 * between "data present" and "retained flag" easy to get subtly wrong; the factory states it once.
 */
export function createFailedPreviewState(
  data: SkillLibraryPreviewState['data'],
  error: string,
): SkillLibraryPreviewState {
  return { data, loading: false, error, showingRetainedData: data !== null };
}

/**
 * The library's mutation counter (E cluster, step 4 — first path). Four call sites incremented it with
 * an anonymous `(version) => version + 1`; naming it says *why* the number moves: every mutation of
 * the library has to invalidate whatever was derived from it. Meant to be passed straight to the
 * setter as the updater, which is why it is a plain function of the previous value.
 */
export function bumpMutationVersion(version: number): number {
  return version + 1;
}

/**
 * Keeps only the entries whose `skillRevision` still matches the skill of that id — i.e. drops
 * cached validation reports and package artifacts that belong to a revision the library no longer
 * has. Replaces two copies of a multi-line predicate that scanned `skills` with `Array.find` per
 * entry; this builds one id→revision map instead.
 *
 * Generic over the entry shape via a structural constraint, so it works for both cached record types
 * without importing either.
 */
export function pruneRecordEntriesToSkills<T extends { skillRevision: unknown }>(
  records: Record<string, T>,
  skills: readonly { id: string; revision: unknown }[],
): Record<string, T> {
  const revisionById = new Map(skills.map((skill) => [skill.id, skill.revision]));
  return pickRecordEntries(records, ([skillId, value]) => revisionById.get(skillId) === value.skillRevision);
}

/** Returns a copy of `records` without `key`; returns `records` itself when the key is absent. */export function withoutRecordEntry<T>(records: Record<string, T>, key: string): Record<string, T> {
  if (!(key in records)) return records;
  const copy = { ...records };
  delete copy[key];
  return copy;
}

/**
 * Sets `key` to `value`, or removes it when `value` is nullish; returns `records` itself when the
 * outcome would be identical. Accepts `null` as well as `undefined` because the call sites pass a
 * `T | null` value through a truthiness check.
 */
export function withOptionalRecordEntry<T>(
  records: Record<string, T>,
  key: string,
  value: T | null | undefined,
): Record<string, T> {
  if (value === null || value === undefined) return withoutRecordEntry(records, key);
  if (records[key] === value) return records;
  return { ...records, [key]: value };
}

/**
 * Keeps the entries the predicate accepts; returns `records` itself when none are dropped, so a
 * prune that changes nothing does not invalidate downstream memo comparisons.
 *
 * Replaces the `Object.fromEntries(Object.entries(current).filter(...))` idiom, which appeared three
 * times when the library view pruned caches down to the currently visible skills.
 */
export function pickRecordEntries<T>(
  records: Record<string, T>,
  predicate: (entry: [string, T]) => boolean,
): Record<string, T> {
  const kept = Object.entries(records).filter((entry) => predicate(entry as [string, T]));
  return kept.length === Object.keys(records).length ? records : Object.fromEntries(kept);
}
