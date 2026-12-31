import type { ChatComposerAttachment } from './chatComposer';

export type ComposerAutocompleteKind = 'file' | 'slash';

export interface ComposerAutocompleteTrigger {
  kind: ComposerAutocompleteKind;
  query: string;
  replaceStart: number;
  replaceEnd: number;
  triggerKey: string;
}

export type ComposerSlashTaskModeHint = 'auto' | 'plan' | 'answer';

export interface ComposerSlashCommandItem {
  id: 'plan' | 'review' | 'fix' | 'test' | 'verify' | 'delegate' | 'clear';
  command: string;
  labelKey: string;
  descriptionKey: string;
  templateKey?: string;
  taskModeHint?: ComposerSlashTaskModeHint;
  actionKind?: 'template' | 'resetCliSession';
}

export const COMPOSER_SLASH_COMMANDS: readonly ComposerSlashCommandItem[] = [
  {
    id: 'plan',
    command: '/plan',
    labelKey: 'chat.composer.slash.plan.label',
    descriptionKey: 'chat.composer.slash.plan.desc',
    templateKey: 'chat.composer.slash.plan.template',
    taskModeHint: 'plan',
  },
  {
    id: 'review',
    command: '/review',
    labelKey: 'chat.composer.slash.review.label',
    descriptionKey: 'chat.composer.slash.review.desc',
    templateKey: 'chat.composer.slash.review.template',
  },
  {
    id: 'fix',
    command: '/fix',
    labelKey: 'chat.composer.slash.fix.label',
    descriptionKey: 'chat.composer.slash.fix.desc',
    templateKey: 'chat.composer.slash.fix.template',
  },
  {
    id: 'test',
    command: '/test',
    labelKey: 'chat.composer.slash.test.label',
    descriptionKey: 'chat.composer.slash.test.desc',
    templateKey: 'chat.composer.slash.test.template',
  },
  {
    id: 'verify',
    command: '/verify',
    labelKey: 'chat.composer.slash.verify.label',
    descriptionKey: 'chat.composer.slash.verify.desc',
    templateKey: 'chat.composer.slash.verify.template',
  },
  {
    id: 'delegate',
    command: '/delegate',
    labelKey: 'chat.composer.slash.delegate.label',
    descriptionKey: 'chat.composer.slash.delegate.desc',
    templateKey: 'chat.composer.slash.delegate.template',
  },
  {
    id: 'clear',
    command: '/clear',
    labelKey: 'chat.composer.slash.clear.label',
    descriptionKey: 'chat.composer.slash.clear.desc',
    actionKind: 'resetCliSession',
  },
];

export function detectComposerAutocompleteTrigger(
  draft: string,
  caretIndex: number,
): ComposerAutocompleteTrigger | null {
  const caret = Math.max(0, Math.min(draft.length, caretIndex));
  const before = draft.slice(0, caret);

  const slashMatch = /^\s*\/([A-Za-z0-9_-]*)$/.exec(before);
  if (slashMatch) {
    const replaceStart = before.indexOf('/');
    const query = slashMatch[1].toLowerCase();
    return {
      kind: 'slash',
      query,
      replaceStart,
      replaceEnd: caret,
      triggerKey: `slash:${replaceStart}:${query}`,
    };
  }

  let tokenStart = caret;
  while (tokenStart > 0 && !/\s/.test(before[tokenStart - 1])) {
    tokenStart -= 1;
  }
  const token = before.slice(tokenStart);
  if (token.startsWith('@')) {
    const validBoundary =
      tokenStart === 0 || /[\s([{"'`]/.test(before[tokenStart - 1]);
    if (validBoundary) {
      const query = token.slice(1);
      return {
        kind: 'file',
        query,
        replaceStart: tokenStart,
        replaceEnd: caret,
        triggerKey: `file:${tokenStart}:${query}`,
      };
    }
  }

  return null;
}

export function filterComposerSlashCommands(
  query: string,
): ComposerSlashCommandItem[] {
  const normalized = query.trim().toLowerCase().replace(/^\//, '');
  if (!normalized) {
    return [...COMPOSER_SLASH_COMMANDS];
  }
  return COMPOSER_SLASH_COMMANDS.filter(
    (item) =>
      item.id.startsWith(normalized) || item.id.includes(normalized),
  );
}

export function rankWorkspaceFileMentions(
  candidates: readonly ChatComposerAttachment[],
  query: string,
  limit = 8,
): ChatComposerAttachment[] {
  const seen = new Set<string>();
  const unique: ChatComposerAttachment[] = [];
  for (const item of candidates) {
    const key = item.name.replace(/\\/g, '/');
    if (!key || seen.has(key)) continue;
    seen.add(key);
    unique.push(item);
  }

  const normalizedQuery = query.trim().toLowerCase().replace(/\\/g, '/');
  if (!normalizedQuery) {
    return unique.slice(0, limit);
  }

  const scored: Array<{ item: ChatComposerAttachment; score: number }> = [];
  for (const item of unique) {
    const rel = item.name.replace(/\\/g, '/');
    const lowerRel = rel.toLowerCase();
    const slashIdx = lowerRel.lastIndexOf('/');
    const base = slashIdx >= 0 ? lowerRel.slice(slashIdx + 1) : lowerRel;
    const score = scoreFileMatch(lowerRel, base, normalizedQuery);
    if (score > 0) {
      scored.push({ item, score });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.item.name.length !== b.item.name.length) {
      return a.item.name.length - b.item.name.length;
    }
    return a.item.name.localeCompare(b.item.name);
  });

  return scored.slice(0, limit).map((entry) => entry.item);
}

function scoreFileMatch(lowerRel: string, base: string, query: string): number {
  const penalty = Math.min(lowerRel.length, 120);
  if (base === query) return 1200 - penalty;
  if (base.startsWith(query)) return 1000 - penalty;
  if (lowerRel.startsWith(query)) return 850 - penalty;
  if (base.includes(query)) return 700 - penalty;
  if (lowerRel.includes(query)) return 550 - penalty;
  if (isSubsequenceMatch(query, base)) return 380 - penalty;
  if (isSubsequenceMatch(query, lowerRel)) return 240 - penalty;
  return 0;
}

function isSubsequenceMatch(needle: string, haystack: string): boolean {
  let ni = 0;
  for (let hi = 0; hi < haystack.length && ni < needle.length; hi += 1) {
    if (haystack[hi] === needle[ni]) {
      ni += 1;
    }
  }
  return ni === needle.length;
}

export function applyComposerAutocompleteReplacement(
  draft: string,
  trigger: ComposerAutocompleteTrigger,
  insertText: string,
): { nextDraft: string; nextCaret: number } {
  const after = draft.slice(trigger.replaceEnd);
  const needsTrailingSpace =
    !insertText.endsWith(' ') && (after.length === 0 || !/^\s/.test(after));
  const finalInsert = needsTrailingSpace ? `${insertText} ` : insertText;
  const nextDraft = `${draft.slice(0, trigger.replaceStart)}${finalInsert}${after}`;
  return {
    nextDraft,
    nextCaret: trigger.replaceStart + finalInsert.length,
  };
}

export function insertAtSignAtCaret(
  draft: string,
  caretIndex: number,
): { nextDraft: string; nextCaret: number } {
  const caret = Math.max(0, Math.min(draft.length, caretIndex));
  const before = draft.slice(0, caret);
  const after = draft.slice(caret);
  const needsLeadingSpace =
    before.length > 0 && !/[\s([{"'`]/.test(before[before.length - 1]);
  const insert = needsLeadingSpace ? ' @' : '@';
  return {
    nextDraft: `${before}${insert}${after}`,
    nextCaret: caret + insert.length,
  };
}

export function isImageAttachmentCandidate(
  candidate: Pick<ChatComposerAttachment, 'mimeType'>,
): boolean {
  return candidate.mimeType.toLowerCase().startsWith('image/');
}

export function formatDiffHunkLineRange(hunkHeader: string | undefined): string | null {
  if (!hunkHeader) return null;
  const match = /@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(hunkHeader);
  if (!match) return null;
  const start = Number(match[1]);
  if (!Number.isFinite(start) || start <= 0) return null;
  const count = match[2] !== undefined ? Number(match[2]) : 1;
  const end = count > 1 ? start + count - 1 : start;
  return end > start ? `L${start}-L${end}` : `L${start}`;
}

export function appendDiffReviewReferenceToDraft(
  currentDraft: string,
  filePath: string,
  hunkHeader?: string,
): string {
  const normalizedPath = filePath.trim().replace(/\\/g, '/');
  if (!normalizedPath) return currentDraft;
  const range = formatDiffHunkLineRange(hunkHeader);
  const reference = range ? `@${normalizedPath} (${range}) ` : `@${normalizedPath} `;
  if (!currentDraft.trim()) {
    return reference;
  }
  const separator = /\s$/.test(currentDraft) ? '' : ' ';
  return `${currentDraft}${separator}${reference}`;
}

export function toWorkspaceRelativePath(workspacePath: string, targetPath: string): string {
  const normRoot = workspacePath.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  const normTarget = targetPath.trim().replace(/\\/g, '/');
  if (!normRoot || !normTarget) return normTarget;
  if (normTarget === normRoot || normTarget.toLowerCase() === normRoot.toLowerCase()) {
    return '';
  }
  const prefix = `${normRoot}/`;
  if (normTarget.startsWith(prefix) || normTarget.toLowerCase().startsWith(prefix.toLowerCase())) {
    return normTarget.slice(prefix.length);
  }
  return normTarget;
}

export function appendQuotedSnippetToDraft(
  currentDraft: string,
  rawText: string,
  maxChars = 600,
): string {
  const trimmed = rawText.trim();
  if (!trimmed) return currentDraft;
  const clipped =
    trimmed.length > maxChars ? `${trimmed.slice(0, maxChars).trimEnd()}…` : trimmed;
  const quoted = clipped
    .split(/\r?\n/)
    .map((line) => `> ${line}`)
    .join('\n');
  if (!currentDraft.trim()) {
    return `${quoted}\n\n`;
  }
  return `${currentDraft.replace(/\s+$/, '')}\n\n${quoted}\n\n`;
}

export function mergePromptHistory(
  transcriptPrompts: readonly string[],
  localSent: readonly string[],
  limit = 50,
): string[] {
  const merged: string[] = [];
  const push = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    if (merged[merged.length - 1] !== trimmed) {
      merged.push(trimmed);
    }
  };
  for (const raw of transcriptPrompts) push(raw);
  for (const raw of localSent) push(raw);
  return merged.slice(-limit);
}


