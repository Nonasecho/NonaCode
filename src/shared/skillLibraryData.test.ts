import { describe, expect, it } from 'vitest';
import { bumpMutationVersion, createFailedPreviewState, createLoadedPreviewState, createLoadingPreviewState, pickRecordEntries, pruneRecordEntriesToSkills, withOptionalRecordEntry, withoutRecordEntry } from './skillLibraryData';

describe('pruneRecordEntriesToSkills', () => {
  const skills = [
    { id: 'a', revision: 2 },
    { id: 'b', revision: 7 },
  ];

  it('drops entries whose revision no longer matches, and drops entries for removed skills', () => {
    const records = {
      a: { skillRevision: 1 },
      b: { skillRevision: 7 },
      c: { skillRevision: 3 },
    };
    expect(pruneRecordEntriesToSkills(records, skills)).toEqual({ b: { skillRevision: 7 } });
  });

  it('keeps identity when nothing is dropped', () => {
    const records = { b: { skillRevision: 7 } };
    expect(pruneRecordEntriesToSkills(records, skills)).toBe(records);
  });

  it('empties the records when the library has no skills', () => {
    expect(pruneRecordEntriesToSkills({ b: { skillRevision: 7 } }, [])).toEqual({});
  });

  it('does not mutate the records it was given', () => {
    const records = { a: { skillRevision: 1 }, b: { skillRevision: 7 } };
    pruneRecordEntriesToSkills(records, skills);
    expect(records).toEqual({ a: { skillRevision: 1 }, b: { skillRevision: 7 } });
  });
});

describe('bumpMutationVersion', () => {
  it('increments by exactly one and does not mutate its argument', () => {
    expect(bumpMutationVersion(0)).toBe(1);
    expect(bumpMutationVersion(41)).toBe(42);
  });

  it('is usable directly as a state updater: repeated application stays monotonic', () => {
    let version = 0;
    for (let i = 0; i < 3; i += 1) version = bumpMutationVersion(version);
    expect(version).toBe(3);
  });
});

describe('preview factories', () => {
  it('builds a loaded preview with no error and no retained flag', () => {
    const data = { skillId: 's1' } as never;
    expect(createLoadedPreviewState(data)).toEqual({ data, loading: false, error: null, showingRetainedData: false });
  });

  it('builds a loading preview that still carries the previous data', () => {
    const data = { skillId: 's1' } as never;
    expect(createLoadingPreviewState(data)).toEqual({ data, loading: true, error: null, showingRetainedData: false });
  });

  it('builds a failed preview that marks retained data only when there is data to retain', () => {
    const data = { skillId: 's1' } as never;
    expect(createFailedPreviewState(data, 'boom')).toEqual({
      data,
      loading: false,
      error: 'boom',
      showingRetainedData: true,
    });
    expect(createFailedPreviewState(null, 'boom')).toEqual({
      data: null,
      loading: false,
      error: 'boom',
      showingRetainedData: false,
    });
  });
});

describe('skillLibraryData record helpers', () => {
  it('removes a key without mutating the original', () => {
    const source = { a: 1, b: 2 };
    const next = withoutRecordEntry(source, 'a');
    expect(next).toEqual({ b: 2 });
    expect(source).toEqual({ a: 1, b: 2 });
  });

  it('returns the same object when the key was already absent', () => {
    const source = { a: 1 };
    expect(withoutRecordEntry(source, 'zzz')).toBe(source);
  });

  it('sets and removes through the optional helper', () => {
    const source: Record<string, number> = { a: 1 };
    expect(withOptionalRecordEntry(source, 'b', 2)).toEqual({ a: 1, b: 2 });
    expect(withOptionalRecordEntry(source, 'a', undefined)).toEqual({});
    expect(source).toEqual({ a: 1 });
  });

  it('keeps identity when the value is unchanged or already absent', () => {
    const value = { pending: true };
    const source = { a: value };
    expect(withOptionalRecordEntry(source, 'a', value)).toBe(source);
    expect(withOptionalRecordEntry(source, 'missing', undefined)).toBe(source);
  });

  it('treats null like undefined, so `T | null` call sites can pass their value straight through', () => {
    const value = { pending: true };
    expect(withOptionalRecordEntry({ a: value }, 'a', null)).toEqual({});
    expect(withOptionalRecordEntry<{ pending: boolean }>({}, 'a', value)).toEqual({ a: value });
  });

  it('prunes by predicate without mutating the original', () => {
    const source = { a: 1, b: 2, c: 3 };
    expect(pickRecordEntries(source, ([, value]) => value > 1)).toEqual({ b: 2, c: 3 });
    expect(source).toEqual({ a: 1, b: 2, c: 3 });
  });

  it('keeps identity when the prune drops nothing', () => {
    const source = { a: 1 };
    expect(pickRecordEntries(source, () => true)).toBe(source);
    expect(pickRecordEntries(source, ([, value]) => value > 1)).toEqual({});
  });
});
