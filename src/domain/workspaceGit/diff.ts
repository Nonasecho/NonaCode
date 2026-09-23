import { splitGitLines } from './primitives';
import { type DiffStep, type GitDiffHunk, type GitDiffLine } from './types';

/**
 * The text diff: turning the adapter line steps into hunks, and counting them.
 *
 * Part of the split of the former 936-line `domain/workspaceGit.ts`. The modules are banded by the
 * dependency order of the original declarations; no symbol changed name or kind.
 */
export function buildGitTextDiffHunks(
  oldContent: string,
  newContent: string,
  contextLines = 3,
): GitDiffHunk[] {
  if (oldContent === newContent) return [];
  const oldLines = splitGitLines(oldContent);
  const newLines = splitGitLines(newContent);
  const context = Math.max(0, Math.floor(contextLines));
  const steps = diffSteps(oldLines, newLines);
  return stepsToHunks(steps, context);
}

/**
 * Forward windowed line diff. Returns one step per emitted line: `eq` (line
 * present in both), `del` (present only before), or `ins` (present only
 * after). Not globally minimal: it anchors to the nearest upcoming matching
 * line within a bounded window, so well-separated edits stay separate.
 */
export function diffSteps(oldLines: readonly string[], newLines: readonly string[]): DiffStep[] {
  const WINDOW = 64;
  const steps: DiffStep[] = [];
  let i = 0;
  let j = 0;
  let oldNum = 1;
  let newNum = 1;
  while (i < oldLines.length && j < newLines.length) {
    if (oldLines[i] === newLines[j]) {
      steps.push({ kind: 'eq', oldNum, newNum, text: oldLines[i] });
      i += 1;
      j += 1;
      oldNum += 1;
      newNum += 1;
      continue;
    }
    let match: { di: number; dj: number } | null = null;
    outer: for (let dj = 0; dj < WINDOW && j + dj < newLines.length; dj += 1) {
      for (let di = 0; di < WINDOW && i + di < oldLines.length; di += 1) {
        if (oldLines[i + di] === newLines[j + dj]) {
          match = { di, dj };
          break outer;
        }
      }
    }
    if (match) {
      for (let k = 0; k < match.di; k += 1) {
        steps.push({ kind: 'del', oldNum, newNum: 0, text: oldLines[i] });
        i += 1;
        oldNum += 1;
      }
      for (let k = 0; k < match.dj; k += 1) {
        steps.push({ kind: 'ins', oldNum: 0, newNum, text: newLines[j] });
        j += 1;
        newNum += 1;
      }
      continue;
    }
    steps.push({ kind: 'del', oldNum, newNum: 0, text: oldLines[i] });
    i += 1;
    oldNum += 1;
  }
  while (i < oldLines.length) {
    steps.push({ kind: 'del', oldNum, newNum: 0, text: oldLines[i] });
    i += 1;
    oldNum += 1;
  }
  while (j < newLines.length) {
    steps.push({ kind: 'ins', oldNum: 0, newNum, text: newLines[j] });
    j += 1;
    newNum += 1;
  }
  return steps;
}

/**
 * Group diff steps into hunks: adjacent changed steps separated by at most
 * `2 * context` unchanged lines merge into one hunk; a larger gap splits into
 * a new hunk. Each hunk carries `context` unchanged lines on both ends.
 */
export function stepsToHunks(steps: readonly DiffStep[], context: number): GitDiffHunk[] {
  const changed: number[] = [];
  for (let index = 0; index < steps.length; index += 1) {
    if (steps[index].kind !== 'eq') changed.push(index);
  }
  if (changed.length === 0) return [];

  const clusters: number[][] = [];
  let current: number[] = [changed[0]];
  for (let index = 1; index < changed.length; index += 1) {
    const gap = changed[index] - changed[index - 1] - 1;
    if (gap <= 2 * context) {
      current.push(changed[index]);
    } else {
      clusters.push(current);
      current = [changed[index]];
    }
  }
  clusters.push(current);

  const hunks: GitDiffHunk[] = [];
  for (const cluster of clusters) {
    const start = Math.max(0, cluster[0] - context);
    const end = Math.min(steps.length - 1, cluster[cluster.length - 1] + context);
    const lines: GitDiffLine[] = [];
    let oldStart = 0;
    let newStart = 0;
    let oldCount = 0;
    let newCount = 0;
    for (let index = start; index <= end; index += 1) {
      const step = steps[index];
      if (step.kind === 'eq') {
        lines.push({ kind: 'context', oldLine: step.oldNum, newLine: step.newNum, text: step.text });
        if (oldStart === 0) oldStart = step.oldNum;
        if (newStart === 0) newStart = step.newNum;
        oldCount += 1;
        newCount += 1;
      } else if (step.kind === 'del') {
        lines.push({ kind: 'deletion', oldLine: step.oldNum, newLine: null, text: step.text });
        if (oldStart === 0) oldStart = step.oldNum;
        oldCount += 1;
      } else {
        lines.push({ kind: 'addition', oldLine: null, newLine: step.newNum, text: step.text });
        if (newStart === 0) newStart = step.newNum;
        newCount += 1;
      }
    }
    hunks.push({ header: `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`, lines });
  }
  return hunks;
}

export function gitDiffLineCounts(hunks: readonly GitDiffHunk[]): { additions: number; deletions: number } {
  let additions = 0;
  let deletions = 0;
  for (const hunk of hunks) {
    for (const line of hunk.lines) {
      if (line.kind === 'addition') additions += 1;
      if (line.kind === 'deletion') deletions += 1;
    }
  }
  return { additions, deletions };
}
