import { describe, expect, it } from 'vitest';
import { localizeGitRemoteMessage, matchGitRemoteMessage } from './gitMessage';

const zhT = (key: string): string => {
  const dictionary: Record<string, string> = {
    'git.notice.pullUpToDate': '已是最新',
    'git.notice.pushUpToDate': '已是最新，无需推送',
    'git.notice.pullFastForward': '已快进到远程最新提交',
  };
  return dictionary[key] ?? key;
};

describe('localizeGitRemoteMessage', () => {
  it('matches common pull output to i18n keys', () => {
    expect(matchGitRemoteMessage('Already up to date.', 'pull')).toBe('git.notice.pullUpToDate');
    expect(matchGitRemoteMessage('Your branch is up to date with origin/main.', 'pull')).toBe('git.notice.pullUpToDate');
    expect(matchGitRemoteMessage('Fast-forward', 'pull')).toBe('git.notice.pullFastForward');
  });

  it('translates common push output to Chinese through t', () => {
    expect(localizeGitRemoteMessage('Everything up-to-date', 'push', zhT)).toBe('已是最新，无需推送');
  });

  it('returns an empty result for unknown output so callers can use a localized fallback', () => {
    expect(localizeGitRemoteMessage('remote: Resolving deltas: 100%', 'push', zhT)).toBe('');
    expect(localizeGitRemoteMessage('', 'pull', zhT)).toBe('');
  });
});
