export type GitRemoteOperation = 'pull' | 'push';

const PULL_MESSAGE_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/already up[ -]to[ -]date/i, 'git.notice.pullUpToDate'],
  [/up[ -]to[ -]date/i, 'git.notice.pullUpToDate'],
  [/fast[- ]forward/i, 'git.notice.pullFastForward'],
  [/updating .*\.\.\..*/i, 'git.notice.pullUpdating'],
];

const PUSH_MESSAGE_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/everything up[ -]to[ -]date/i, 'git.notice.pushUpToDate'],
  [/up[ -]to[ -]date/i, 'git.notice.pushUpToDate'],
  [/new branch/i, 'git.notice.pushNewBranch'],
  [/new file/i, 'git.notice.pushNewFile'],
];

/**
 * 匹配 git 输出中常见的英文提示，返回对应的 i18n key。
 * 没有匹配时返回 null，调用方应使用稳定的本地化 fallback。
 */
export function matchGitRemoteMessage(
  message: string,
  operation: GitRemoteOperation,
): string | null {
  const trimmed = message.trim();
  if (!trimmed) return null;
  const rules = operation === 'pull' ? PULL_MESSAGE_RULES : PUSH_MESSAGE_RULES;
  for (const [pattern, key] of rules) {
    if (pattern.test(trimmed)) return key;
  }
  return null;
}

/**
 * 根据当前 i18n 的 t 函数将 git 常见英文输出翻译成当前语言。
 */
export function localizeGitRemoteMessage(
  message: string,
  operation: GitRemoteOperation,
  t: (key: string) => string,
): string {
  const key = matchGitRemoteMessage(message, operation);
  if (key) return t(key);
  return '';
}
