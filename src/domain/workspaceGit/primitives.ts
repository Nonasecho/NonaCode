/**
 * The leaf layer: the private guards and comparison helpers everything else builds on.
 *
 * Part of the split of the former 936-line `domain/workspaceGit.ts`. The modules are banded by the
 * dependency order of the original declarations; no symbol changed name or kind.
 */
export function canonicalText(value: string): boolean {
  return value.length > 0 && value === value.trim();
}

export function positiveLine(value: number | null): boolean {
  return value !== null && Number.isInteger(value) && value > 0;
}

export function splitGitLines(content: string): string[] {
  return content.length === 0 ? [] : content.split('\n');
}
