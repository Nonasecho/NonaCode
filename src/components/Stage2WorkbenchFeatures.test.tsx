import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConversationCatalogService } from '../contracts/ConversationCatalogService';
import {
  buildCliBaseUrl,
  extractCollabFromBaseUrl,
  extractCustomBinFromBaseUrl,
} from '../domain/cliHarnessSettings';
import type { ChatMessage } from '../domain/chatTranscript';
import type { ConversationGitBinding, ConversationSummary } from '../domain/conversation';
import { ConversationCatalogController } from '../features/conversations/ConversationCatalogController';
import { AppError } from '../shared/types';
import { CommandPaletteModal } from './CommandPaletteModal';
import { RateLimitCooldownBanner } from './RateLimitCooldownBanner';
import { SessionGitModeBar } from './SessionGitModeBar';

function createStubCatalogController(overrides: Partial<ConversationCatalogService>): ConversationCatalogController {
  const stub: ConversationCatalogService = {
    list: vi.fn(),
    select: vi.fn(),
    create: vi.fn(),
    rename: vi.fn(),
    delete: vi.fn(),
    setPinned: vi.fn(),
    setShared: vi.fn(),
    ...overrides,
  };
  const controller = new ConversationCatalogController(stub);
  controller.setActiveWorkspacePath('/repo');
  return controller;
}

describe('Stage 2 workbench features', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('switches session between Local checkout and isolated Git Worktree with dirty guard', async () => {
    const localBinding: ConversationGitBinding = {
      conversationId: 'conv-1',
      workspacePath: '/repo',
      gitAvailable: true,
      mode: 'local',
      activePath: '/repo',
      worktreePath: null,
      branchName: 'dev',
      baseBranch: null,
      dirtyCount: 0,
      existsOnDisk: true,
      updatedAt: null,
    };
    const worktreeBinding: ConversationGitBinding = {
      ...localBinding,
      mode: 'worktree',
      activePath: '/data/worktrees/repo/conv-1',
      worktreePath: '/data/worktrees/repo/conv-1',
      branchName: 'nona/refactor-conv1',
      baseBranch: 'dev',
      dirtyCount: 2,
    };

    const releaseWorktree = vi.fn(async ({ force }: { force?: boolean }) => {
      if (!force) {
        throw new AppError('CONFLICT', 'WORKTREE_DIRTY: Worktree has 2 uncommitted change(s)');
      }
      return localBinding;
    });

    const controller = createStubCatalogController({
      getGitBinding: vi.fn().mockResolvedValue(localBinding),
      provisionWorktree: vi.fn().mockResolvedValue(worktreeBinding),
      releaseWorktree,
    });
    const onBindingChanged = vi.fn();

    render(
      <SessionGitModeBar
        controller={controller}
        workspacePath="/repo"
        conversationId="conv-1"
        fallbackBranch="dev"
        onBindingChanged={onBindingChanged}
      />,
    );

    const worktreeBtn = await screen.findByRole('button', { name: '独立 Worktree' });
    fireEvent.click(worktreeBtn);

    await waitFor(() => {
      expect(screen.getByText('nona/refactor-conv1')).toBeInTheDocument();
    });
    expect(onBindingChanged).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Local 本地' }));

    const forceConfirmBtn = await screen.findByRole('button', { name: '确认强制切回 Local' });
    fireEvent.click(forceConfirmBtn);

    await waitFor(() => {
      expect(releaseWorktree).toHaveBeenCalledWith({
        workspacePath: '/repo',
        conversationId: 'conv-1',
        force: true,
      });
    });
    expect(onBindingChanged).toHaveBeenCalledTimes(2);
  });

  it('merges isolated worktree back into base branch and surfaces merge conflict safely', async () => {
    const localBinding: ConversationGitBinding = {
      conversationId: 'conv-merge',
      workspacePath: '/repo',
      gitAvailable: true,
      mode: 'local',
      activePath: '/repo',
      worktreePath: null,
      branchName: 'dev',
      baseBranch: null,
      dirtyCount: 0,
      existsOnDisk: true,
      updatedAt: null,
    };
    const worktreeBinding: ConversationGitBinding = {
      ...localBinding,
      mode: 'worktree',
      activePath: '/data/worktrees/repo/conv-merge',
      worktreePath: '/data/worktrees/repo/conv-merge',
      branchName: 'nona/feat-merge',
      baseBranch: 'dev',
      dirtyCount: 3,
    };

    let failOnce = true;
    const mergeWorktree = vi.fn(async () => {
      if (failOnce) {
        failOnce = false;
        throw new AppError('CONFLICT', 'MERGE_CONFLICT: Automatic merge failed');
      }
      return localBinding;
    });

    const controller = createStubCatalogController({
      getGitBinding: vi.fn().mockResolvedValue(worktreeBinding),
      mergeWorktree,
    });
    const onBindingChanged = vi.fn();

    render(
      <SessionGitModeBar
        controller={controller}
        workspacePath="/repo"
        conversationId="conv-merge"
        fallbackBranch="dev"
        onBindingChanged={onBindingChanged}
      />,
    );

    const mergeBtn = await screen.findByRole('button', { name: '合并回 dev' });
    expect(screen.getByText('+3')).toBeInTheDocument();

    // First attempt hits merge conflict -> shows inline conflict notice and keeps worktree mode
    fireEvent.click(mergeBtn);
    expect(
      await screen.findByText('存在合并冲突，已安全中止并保留当前 Worktree'),
    ).toBeInTheDocument();
    expect(onBindingChanged).not.toHaveBeenCalled();

    // Second attempt succeeds -> switches back to local dev branch
    fireEvent.click(screen.getByRole('button', { name: '合并回 dev' }));
    await waitFor(() => {
      expect(mergeWorktree).toHaveBeenCalledTimes(2);
      expect(screen.getByText('dev')).toBeInTheDocument();
    });
    expect(onBindingChanged).toHaveBeenCalledTimes(1);
  });

  it('counts down rate-limit cooldown window and auto-resumes at 00:00', () => {
    vi.useFakeTimers();
    const onRetry = vi.fn();
    const rateLimitedMessage: ChatMessage = {
      id: 'msg-assistant-1',
      workspacePath: '/repo',
      conversationId: 'conv-1',
      role: 'assistant',
      content: '',
      createdAt: '2026-12-29T00:00:00Z',
      sequence: 2,
      assistant: {
        triggerMessageId: 'msg-user-1',
        runId: 'run-1',
        attempt: 1,
        status: 'failed',
        thinking: '',
        modelId: 'claude-code',
        usage: null,
        startedAt: '2026-12-29T00:00:00Z',
        updatedAt: '2026-12-29T00:00:05Z',
        endedAt: '2026-12-29T00:00:05Z',
        error: 'Claude AI usage limit reached',
        stopReason: 'rate_limited:3',
      },
    };

    render(
      <RateLimitCooldownBanner
        message={rateLimitedMessage}
        responseActive={false}
        onRetry={onRetry}
      />,
    );

    expect(screen.getByText('00:03')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByText('00:01')).toBeInTheDocument();
    expect(onRetry).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    // Flush queueMicrotask scheduled on reaching 0
    return Promise.resolve().then(() => {
      expect(onRetry).toHaveBeenCalledTimes(1);
      expect(onRetry).toHaveBeenCalledWith(rateLimitedMessage);
    });
  });

  it('round-trips cli:// custom binary and collab=1 query flags', () => {
    const plain = buildCliBaseUrl('cli://claude', '', false);
    expect(plain).toBe('cli://claude');
    expect(extractCollabFromBaseUrl(plain)).toBe(false);

    const withBoth = buildCliBaseUrl('cli://claude', '/usr/local/bin/claude', true);
    expect(extractCustomBinFromBaseUrl(withBoth)).toBe('/usr/local/bin/claude');
    expect(extractCollabFromBaseUrl(withBoth)).toBe(true);
  });

  it('resets CLI session context in place and confirms with inline checkmark state', async () => {
    const localBinding: ConversationGitBinding = {
      conversationId: 'conv-1',
      workspacePath: '/repo',
      gitAvailable: true,
      mode: 'local',
      activePath: '/repo',
      worktreePath: null,
      branchName: 'dev',
      baseBranch: null,
      dirtyCount: 0,
      existsOnDisk: true,
      updatedAt: null,
    };
    const resetCliSession = vi.fn().mockResolvedValue(undefined);
    const controller = createStubCatalogController({
      getGitBinding: vi.fn().mockResolvedValue(localBinding),
      resetCliSession,
    });

    render(
      <SessionGitModeBar
        controller={controller}
        workspacePath="/repo"
        conversationId="conv-1"
        fallbackBranch="dev"
      />,
    );

    const resetBtn = await screen.findByRole('button', { name: '重置上下文' });
    fireEvent.click(resetBtn);

    await waitFor(() => {
      expect(resetCliSession).toHaveBeenCalledWith({
        workspacePath: '/repo',
        conversationId: 'conv-1',
      });
      expect(screen.getByText('已重置')).toBeInTheDocument();
    });
  });

  it('supports ArrowDown/ArrowUp and Enter keyboard selection in CommandPaletteModal', () => {
    const conversation: ConversationSummary = {
      id: 'conv-alpha',
      workspacePath: '/repo',
      title: 'Fix auth token refresh',
      preview: '',
      createdAt: '2026-12-30T00:00:00Z',
      updatedAt: '2026-12-30T00:00:00Z',
      pinned: false,
      unreadCount: 0,
      shareState: 'private',
    };
    const onClose = vi.fn();
    const onExecuteAction = vi.fn();
    const onSelectConversation = vi.fn();

    render(
      <CommandPaletteModal
        state={{ open: true, conversations: [conversation] }}
        actions={{ onClose, onExecuteAction, onSelectConversation }}
      />,
    );

    const input = screen.getByPlaceholderText('搜索会话或执行快捷操作…');
    // Index 0 is newChat, index 1 is resetCliSession
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onExecuteAction).toHaveBeenCalledWith('resetCliSession');

    // Filter to conversation and press Enter to select it
    fireEvent.change(input, { target: { value: 'Fix auth' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onSelectConversation).toHaveBeenCalledWith(conversation);
  });
});
