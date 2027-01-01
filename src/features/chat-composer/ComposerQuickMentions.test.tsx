import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ChatComposerService } from '../../contracts/ChatComposerService';
import type { ChatComposerConfiguration, SendChatMessageInput, SendChatMessageResult } from '../../domain/chatComposer';
import {
  appendDiffReviewReferenceToDraft,
  appendQuotedSnippetToDraft,
  detectComposerAutocompleteTrigger,
  mergePromptHistory,
  rankWorkspaceFileMentions,
  toWorkspaceRelativePath,
} from '../../domain/composerQuickMentions';
import { ChatComposer } from './ChatComposer';
import { ChatComposerController } from './ChatComposerController';

const workspacePath = '/mock/workspace';
const SIMPLE_PLACEHOLDER = '输入指令或追问，Enter 发送，Shift+Enter 换行…';

function createConfig(conversationId: string): ChatComposerConfiguration {
  return {
    workspacePath,
    conversationId,
    models: [
      {
        id: 'claude-code-default',
        providerId: 'claude-code',
        label: 'Claude Code',
        description: 'Local CLI',
        credentialReady: true,
      },
    ],
    modes: [],
    workingDirectories: [{ path: workspacePath, label: 'Workspace root' }],
    attachmentCandidates: [
      {
        id: 'ws-file:README.md',
        name: 'README.md',
        path: `${workspacePath}/README.md`,
        mimeType: 'text/markdown',
        sizeBytes: 1200,
      },
      {
        id: 'ws-file:src/app/AppShell.tsx',
        name: 'src/app/AppShell.tsx',
        path: `${workspacePath}/src/app/AppShell.tsx`,
        mimeType: 'text/typescript',
        sizeBytes: 24000,
      },
      {
        id: 'ws-file:src/components/SessionGitModeBar.tsx',
        name: 'src/components/SessionGitModeBar.tsx',
        path: `${workspacePath}/src/components/SessionGitModeBar.tsx`,
        mimeType: 'text/typescript',
        sizeBytes: 6400,
      },
    ],
    defaultContext: {
      workingDirectory: workspacePath,
      modelId: 'claude-code-default',
      attachments: [],
    },
  };
}

function sendResult(input: SendChatMessageInput): SendChatMessageResult {
  return {
    workspacePath: input.workspacePath,
    conversationId: input.conversationId,
    message: {
      id: 'msg-1',
      workspacePath: input.workspacePath,
      conversationId: input.conversationId,
      role: 'user',
      content: input.content.trim(),
      createdAt: '2026-12-29T00:00:00.000Z',
      sequence: 1,
    },
    acceptedContext: input.context,
  };
}

function Harness({
  onSent = vi.fn(),
  recentUserPrompts,
  onResetCliSession,
}: {
  onSent?: (result: SendChatMessageResult) => void;
  recentUserPrompts?: readonly string[];
  onResetCliSession?: () => Promise<void> | void;
}) {
  const [draft, setDraft] = useState('');
  const [controller] = useState(() => {
    const service: ChatComposerService = {
      loadConfiguration: vi.fn(async (input) => createConfig(input.conversationId)),
      createAndSendMessage: vi.fn(async () => {
        throw new Error('unused');
      }),
      sendMessage: vi.fn(async (input) => sendResult(input)),
      stageClipboardImage: vi.fn(async (input) => ({
        id: 'clipboard-a1b2c3d4e5f60123',
        name: input.fileName || 'clipboard-a1b2c3d4.png',
        path: `${input.workspacePath}/.clipboard/clipboard-a1b2c3d4.png`,
        mimeType: input.mimeType,
        sizeBytes: 512,
      })),
    };
    return new ChatComposerController(service);
  });

  return (
    <ChatComposer
      controllers={{ composer: controller }}
      scope={{
        workspacePath,
        conversationId: 'conv-1',
        draft,
        rightCollapsed: true,
        recentUserPrompts,
      }}
      runtime={{
        disabled: false,
      }}
      actions={{
        onDraftChange: setDraft,
        onSent,
        onResetCliSession,
      }}
    />
  );
}

describe('Composer @file mentions and / slash quick commands', () => {
  it('detects @file and /slash triggers while ignoring mid-word email addresses', () => {
    expect(detectComposerAutocompleteTrigger('Check @App', 10)).toMatchObject({
      kind: 'file',
      query: 'App',
      replaceStart: 6,
      replaceEnd: 10,
    });
    expect(detectComposerAutocompleteTrigger('email dev@nonacode.io', 21)).toBeNull();
    expect(detectComposerAutocompleteTrigger('/rev', 4)).toMatchObject({
      kind: 'slash',
      query: 'rev',
      replaceStart: 0,
      replaceEnd: 4,
    });
  });

  it('ranks basename prefix matches above deep substring matches', () => {
    const ranked = rankWorkspaceFileMentions(createConfig('c').attachmentCandidates, 'appshell');
    expect(ranked[0]?.name).toBe('src/app/AppShell.tsx');
  });

  it('autocompletes @file fuzzy mention via keyboard Enter', async () => {
    render(<Harness />);
    const textarea = (await screen.findByPlaceholderText(SIMPLE_PLACEHOLDER)) as HTMLTextAreaElement;

    fireEvent.change(textarea, { target: { value: '请重构 @SessionGit', selectionStart: 15 } });
    expect(await screen.findByRole('menu', { name: '工作区文件引用建议' })).toBeInTheDocument();
    expect(screen.getByText('src/components/SessionGitModeBar.tsx')).toBeInTheDocument();

    fireEvent.keyDown(textarea, { key: 'Enter' });
    expect(textarea.value).toBe('请重构 @src/components/SessionGitModeBar.tsx ');
  });

  it('expands /plan slash command and attaches plan taskConstraint on send', async () => {
    const onSent = vi.fn();
    render(<Harness onSent={onSent} />);
    const textarea = (await screen.findByPlaceholderText(SIMPLE_PLACEHOLDER)) as HTMLTextAreaElement;

    fireEvent.change(textarea, { target: { value: '/pl', selectionStart: 3 } });
    expect(await screen.findByRole('menu', { name: '快捷编程指令' })).toBeInTheDocument();

    fireEvent.keyDown(textarea, { key: 'Tab' });
    expect(textarea.value).toContain('请先只读分析相关代码并输出清晰的分步实施方案与风险点：');
    expect(screen.queryByRole('button', { name: '仅规划' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await vi.waitFor(() => {
      expect(onSent).toHaveBeenCalledTimes(1);
    });
    expect(onSent.mock.calls[0]?.[0]?.acceptedContext.taskConstraint).toMatchObject({
      requestedAction: 'plan',
    });
  });

  it('formats file-level and hunk-level Diff-to-Chat references and supports /verify wrap-up', async () => {
    expect(appendDiffReviewReferenceToDraft('', 'src/services/cli_harness/mod.rs')).toBe(
      '@src/services/cli_harness/mod.rs ',
    );
    expect(
      appendDiffReviewReferenceToDraft(
        '请检查边界处理',
        'src\\services\\cli_harness\\mod.rs',
        '@@ -140,6 +142,12 @@ pub async fn run_cli_turn()',
      ),
    ).toBe('请检查边界处理 @src/services/cli_harness/mod.rs (L142-L153) ');

    render(<Harness />);
    const textarea = (await screen.findByPlaceholderText(SIMPLE_PLACEHOLDER)) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: '/ver', selectionStart: 4 } });
    expect(await screen.findByRole('menu', { name: '快捷编程指令' })).toBeInTheDocument();
    fireEvent.keyDown(textarea, { key: 'Enter' });
    expect(textarea.value).toContain('请执行收尾验收自检');
  });

  it('stages Ctrl+V pasted screenshot images into attachments and submits cleanly', async () => {
    const onSent = vi.fn();
    render(<Harness onSent={onSent} />);
    const textarea = (await screen.findByPlaceholderText(SIMPLE_PLACEHOLDER)) as HTMLTextAreaElement;

    const pngFile = new File([new Uint8Array([137, 80, 78, 71])], 'ui-bug.png', {
      type: 'image/png',
    });
    fireEvent.paste(textarea, {
      clipboardData: {
        items: [
          {
            kind: 'file',
            type: 'image/png',
            getAsFile: () => pngFile,
          },
        ],
        files: [pngFile],
      },
    });

    expect(await screen.findByText('ui-bug.png')).toBeInTheDocument();
    fireEvent.change(textarea, { target: { value: '修复截图中按钮错位' } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    await vi.waitFor(() => {
      expect(onSent).toHaveBeenCalledTimes(1);
    });
    expect(onSent.mock.calls[0]?.[0]?.acceptedContext.attachments).toEqual([
      expect.objectContaining({
        id: 'clipboard-a1b2c3d4e5f60123',
        name: 'ui-bug.png',
        mimeType: 'image/png',
      }),
    ]);
  });

  it('normalizes relative paths, formats blockquotes, and dedupes consecutive prompt history', () => {
    expect(toWorkspaceRelativePath('/repo', '/repo/src/app/AppShell.tsx')).toBe('src/app/AppShell.tsx');
    expect(toWorkspaceRelativePath('D:\\Code\\App', 'd:\\code\\app\\src\\main.ts')).toBe('src/main.ts');
    expect(toWorkspaceRelativePath('/repo', '/repo')).toBe('');

    expect(appendQuotedSnippetToDraft('', 'line 1\nline 2')).toBe('> line 1\n> line 2\n\n');
    expect(appendQuotedSnippetToDraft('追问：', 'abcdefghij', 5)).toBe('追问：\n\n> abcde…\n\n');

    expect(
      mergePromptHistory(['first', 'second', 'second'], ['second', 'third']),
    ).toEqual(['first', 'second', 'third']);
  });

  it('recalls sent prompts with ArrowUp/ArrowDown and detaches into normal draft on edit', async () => {
    render(<Harness recentUserPrompts={['第一条历史指令', '第二条历史指令']} />);
    const textarea = (await screen.findByPlaceholderText(SIMPLE_PLACEHOLDER)) as HTMLTextAreaElement;

    fireEvent.keyDown(textarea, { key: 'ArrowUp' });
    expect(textarea.value).toBe('第二条历史指令');

    fireEvent.keyDown(textarea, { key: 'ArrowUp' });
    expect(textarea.value).toBe('第一条历史指令');

    fireEvent.keyDown(textarea, { key: 'ArrowDown' });
    expect(textarea.value).toBe('第二条历史指令');

    fireEvent.keyDown(textarea, { key: 'ArrowDown' });
    expect(textarea.value).toBe('');

    fireEvent.keyDown(textarea, { key: 'ArrowUp' });
    expect(textarea.value).toBe('第二条历史指令');
    fireEvent.change(textarea, { target: { value: '第二条历史指令（已修改）', selectionStart: 12 } });
    fireEvent.keyDown(textarea, { key: 'ArrowDown' });
    expect(textarea.value).toBe('第二条历史指令（已修改）');
  });

  it('executes /clear slash command to reset CLI context without sending a chat message', async () => {
    const onSent = vi.fn();
    const onResetCliSession = vi.fn().mockResolvedValue(undefined);
    render(<Harness onSent={onSent} onResetCliSession={onResetCliSession} />);
    const textarea = (await screen.findByPlaceholderText(SIMPLE_PLACEHOLDER)) as HTMLTextAreaElement;

    fireEvent.change(textarea, { target: { value: '/cle', selectionStart: 4 } });
    expect(await screen.findByRole('menu', { name: '快捷编程指令' })).toBeInTheDocument();
    fireEvent.keyDown(textarea, { key: 'Enter' });

    await vi.waitFor(() => {
      expect(onResetCliSession).toHaveBeenCalledTimes(1);
    });
    expect(textarea.value).toBe('');
    expect(onSent).not.toHaveBeenCalled();
    expect(
      await screen.findByText('已重置当前会话 CLI 上下文，下一条消息将以全新会话启动'),
    ).toBeInTheDocument();
  });
});
