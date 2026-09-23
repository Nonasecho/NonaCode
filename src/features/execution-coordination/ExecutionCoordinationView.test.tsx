import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type {
  ExecutionPolicySnapshot,
  RestoreExecutionPolicyDefaultsInput,
  UpdateStageExecutionPolicyInput,
} from '../../domain/executionPolicy';
import { projectExecutionPolicySnapshot } from '../../domain/executionPolicy';
import type { MessageBusSnapshot, SendMessageInput } from '../../domain/messageBus';
import { projectMessageBusSnapshot } from '../../domain/messageBus';
import type { TodoMutationInput, TodoSnapshot } from '../../domain/todo';
import { projectTodoSnapshot } from '../../domain/todo';
import { createAgentSettingsFixture } from '../../mocks/fixtures/agentSettingsFixtures';
import { createExecutionCoordinationFixture } from '../../mocks/fixtures/executionCoordinationFixtures';
import { createStageWorkflowFixture } from '../../mocks/fixtures/stageWorkflowFixtures';
import {
  ExecutionCoordinationView,
  type ExecutionCoordinationViewActions,
  type ExecutionCoordinationViewProps,
  type ExecutionCoordinationViewState,
} from './ExecutionCoordinationView';

const WORKSPACE_PATH = '/mock/workspace';
const BASE_SNAPSHOTS = createSnapshots(WORKSPACE_PATH);

describe('ExecutionCoordinationView', () => {
  it('supports local tab keyboard navigation and resets to Policy after workspace replacement', () => {
    const { rerender } = render(<ExecutionCoordinationView {...props()} />);
    const policyTab = screen.getByRole('tab', { name: '策略' });
    const messagesTab = screen.getByRole('tab', { name: '消息' });
    const todoTab = screen.getByRole('tab', { name: 'Todo' });

    fireEvent.keyDown(policyTab, { key: 'ArrowRight' });
    expect(messagesTab).toHaveAttribute('aria-selected', 'true');
    expect(messagesTab).toHaveFocus();
    fireEvent.keyDown(messagesTab, { key: 'End' });
    expect(todoTab).toHaveAttribute('aria-selected', 'true');
    expect(todoTab).toHaveFocus();
    fireEvent.keyDown(todoTab, { key: 'ArrowRight' });
    expect(policyTab).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(policyTab, { key: 'ArrowLeft' });
    expect(todoTab).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(todoTab, { key: 'Home' });
    expect(policyTab).toHaveAttribute('aria-selected', 'true');

    fireEvent.click(messagesTab);
    rerender(<ExecutionCoordinationView {...props({ workspacePath: '/mock/other-workspace' })} />);
    expect(policyTab).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel', { name: '策略' })).toBeVisible();
  });

  it('renders explicit valid empty states for all three projections', () => {
    render(<ExecutionCoordinationView {...props({
      policySnapshot: { ...BASE_SNAPSHOTS.policy, stages: [] },
      messageSnapshot: { ...BASE_SNAPSHOTS.messages, messages: [] },
      todoSnapshot: { ...BASE_SNAPSHOTS.todos, items: [] },
    })} />);

    expect(screen.getByText('当前工作流没有 Stage。')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: '消息' }));
    expect(screen.getByText('当前工作空间还没有模拟消息。')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Todo' }));
    expect(screen.getByText('当前工作空间还没有 Todo。')).toBeInTheDocument();
  });

  it('renders independent loading, error/retry, and unavailable states', () => {
    const onRefreshPolicy = vi.fn();
    const onRefreshMessages = vi.fn();
    const onRefreshTodos = vi.fn();
    const { rerender } = render(<ExecutionCoordinationView {...props({
      policySnapshot: null,
      policyLoading: true,
      onRefreshPolicy,
    })} />);
    expect(screen.getByRole('status')).toHaveTextContent('正在读取执行策略');
    expect(screen.getByRole('button', { name: '刷新执行与协作' }))
      .toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('button', { name: '刷新 Stage 执行策略' }))
      .toHaveAttribute('aria-busy', 'true');

    rerender(<ExecutionCoordinationView {...props({
      policySnapshot: null,
      policyError: 'policy load failed',
      onRefreshPolicy,
    })} />);
    expect(screen.getByRole('alert')).toHaveTextContent('policy load failed');
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(onRefreshPolicy).toHaveBeenCalledTimes(1);

    rerender(<ExecutionCoordinationView {...props({ policySnapshot: null, onRefreshPolicy })} />);
    expect(screen.getByRole('status')).toHaveTextContent('执行策略暂不可用');
    fireEvent.click(screen.getByRole('button', { name: '重新加载' }));
    expect(onRefreshPolicy).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByRole('tab', { name: '消息' }));
    rerender(<ExecutionCoordinationView {...props({
      messageSnapshot: null,
      messageError: 'message load failed',
      onRefreshMessages,
    })} />);
    expect(screen.getByRole('alert')).toHaveTextContent('message load failed');
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(onRefreshMessages).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('tab', { name: 'Todo' }));
    rerender(<ExecutionCoordinationView {...props({
      todoSnapshot: null,
      todoLoading: true,
      onRefreshTodos,
    })} />);
    expect(screen.getByRole('status')).toHaveTextContent('正在读取模拟 Todo');
    rerender(<ExecutionCoordinationView {...props({ todoSnapshot: null, onRefreshTodos })} />);
    expect(screen.getByRole('status')).toHaveTextContent('模拟 Todo 暂不可用');
  });

  it('validates and submits policy changes, confirms restore, and exposes safe retry', async () => {
    const onUpdatePolicy = vi.fn().mockResolvedValue(true);
    const onRestorePolicyDefaults = vi.fn().mockResolvedValue(true);
    const onRetryPolicy = vi.fn();
    const { rerender } = render(<ExecutionCoordinationView {...props({
      onUpdatePolicy,
      onRestorePolicyDefaults,
      onRetryPolicy,
    })} />);
    const form = screen.getByRole('form', { name: 'Stage 执行策略表单' });
    const applyPolicy = within(form).getByLabelText('应用策略');
    const outputPaths = within(form).getByLabelText('允许输出路径（每行一个）');

    fireEvent.click(within(form).getByRole('button', { name: '工作树' }));
    fireEvent.change(applyPolicy, { target: { value: 'explicit' } });
    fireEvent.change(outputPaths, {
      target: { value: ' src\\**\n\ntests//** ' },
    });
    fireEvent.submit(form);
    await waitFor(() => expect(onUpdatePolicy).toHaveBeenCalledWith(expect.objectContaining({
      workspacePath: WORKSPACE_PATH,
      expectedRevision: 1,
      expectedStageWorkflowRevision: 1,
      stageId: 'design',
      mode: 'worktree',
      applyPolicy: 'explicit',
      allowedOutputPaths: ['src/**', 'tests/**'],
    })));

    fireEvent.change(applyPolicy, { target: { value: 'auto' } });
    fireEvent.change(outputPaths, { target: { value: '' } });
    fireEvent.submit(form);
    const policyError = await within(form).findByRole('alert');
    expect(policyError).toHaveTextContent('至少需要一个允许输出路径');
    expect(policyError).toHaveAttribute('id', 'execution-policy-form-error');
    expect(within(form).getByRole('group', { name: '隔离模式' }))
      .toHaveAttribute('aria-invalid', 'true');
    expect(applyPolicy).toHaveAttribute('aria-describedby', 'execution-policy-form-error');
    expect(outputPaths).toHaveAttribute('aria-invalid', 'true');
    expect(outputPaths).toHaveAttribute('aria-describedby', 'execution-policy-form-error');
    expect(onUpdatePolicy).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: '恢复默认' }));
    expect(onRestorePolicyDefaults).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole('tabpanel', { name: '策略' }), { key: 'Escape' });
    expect(screen.queryByRole('button', { name: '确认恢复默认' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '恢复默认' }));
    fireEvent.click(screen.getByRole('button', { name: '确认恢复默认' }));
    await waitFor(() => expect(onRestorePolicyDefaults).toHaveBeenCalledWith({
      workspacePath: WORKSPACE_PATH,
      expectedRevision: 1,
      expectedStageWorkflowRevision: 1,
    }));

    rerender(<ExecutionCoordinationView {...props({
      policyMutationError: 'restore failed',
      policyRetryAvailable: true,
      onRetryPolicy,
    })} />);
    fireEvent.click(screen.getByRole('button', { name: '重试恢复' }));
    expect(onRetryPolicy).toHaveBeenCalledTimes(1);
  });

  it('preserves a Message draft on failure, clears it on success, and handles unavailable participants', async () => {
    const onSendMessage = vi.fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    const { rerender } = render(<ExecutionCoordinationView {...props({ onSendMessage })} />);
    fireEvent.click(screen.getByRole('tab', { name: '消息' }));
    const form = screen.getByRole('form', { name: '发送模拟 Agent 消息' });
    const body = within(form).getByLabelText('消息内容') as HTMLTextAreaElement;
    expect(body).toHaveAttribute('maxLength', '4000');

    fireEvent.submit(form);
    const messageError = await within(form).findByRole('alert');
    expect(messageError).toHaveTextContent('请输入消息内容');
    expect(messageError).toHaveAttribute('id', 'execution-message-form-error');
    expect(body).toHaveAttribute('aria-invalid', 'true');
    expect(body).toHaveAttribute(
      'aria-describedby',
      'execution-message-body-count execution-message-form-error',
    );
    expect(screen.getByText('0 / 4000')).toHaveAttribute('id', 'execution-message-body-count');
    expect(onSendMessage).not.toHaveBeenCalled();

    fireEvent.change(body, { target: { value: '  Inspect the current boundary.  ' } });
    expect(body).toHaveAttribute('aria-invalid', 'false');
    expect(body).toHaveAttribute('aria-describedby', 'execution-message-body-count');
    fireEvent.submit(form);
    await waitFor(() => expect(onSendMessage).toHaveBeenCalledWith(expect.objectContaining({
      sourceAgentId: 'orchestrator-main',
      targetAgentId: 'research-specialist',
      body: 'Inspect the current boundary.',
    })));
    expect(body.value).toBe('  Inspect the current boundary.  ');

    rerender(<ExecutionCoordinationView {...props({
      messageSendError: 'send failed',
      onSendMessage,
    })} />);
    expect(screen.getByRole('alert')).toHaveTextContent('send failed');
    expect((screen.getByLabelText('消息内容') as HTMLTextAreaElement).value).toBe(
      '  Inspect the current boundary.  ',
    );
    fireEvent.submit(screen.getByRole('form', { name: '发送模拟 Agent 消息' }));
    await waitFor(() => expect(onSendMessage).toHaveBeenCalledTimes(2));
    expect(screen.getByLabelText('消息内容')).toHaveValue('');

    const oneParticipant = {
      ...BASE_SNAPSHOTS.messages,
      participants: [BASE_SNAPSHOTS.messages.participants[0]],
    };
    rerender(<ExecutionCoordinationView {...props({ messageSnapshot: oneParticipant })} />);
    expect(screen.getByRole('status')).toHaveTextContent('至少需要两个当前启用的 Agent');
    expect(screen.getByRole('button', { name: '发送模拟消息' })).toBeDisabled();
  });

  it('supports Todo create/edit/status/filter/remove flows and preserves authored failures', async () => {
    const onMutateTodo = vi.fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValue(true);
    const onRetryTodo = vi.fn();
    const { rerender } = render(<ExecutionCoordinationView {...props({ onMutateTodo, onRetryTodo })} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Todo' }));
    const createForm = screen.getByRole('form', { name: '新建 Todo 表单' });
    const title = within(createForm).getByLabelText('标题') as HTMLInputElement;
    const description = within(createForm).getByLabelText('描述') as HTMLTextAreaElement;
    expect(title).toHaveAttribute('maxLength', '160');
    expect(description).toHaveAttribute('maxLength', '2000');

    fireEvent.submit(createForm);
    const todoError = await within(createForm).findByRole('alert');
    expect(todoError).toHaveTextContent('请输入 Todo 标题');
    expect(todoError).toHaveAttribute('id', 'execution-todo-form-error');
    expect(title).toHaveAttribute('aria-invalid', 'true');
    expect(title).toHaveAttribute(
      'aria-describedby',
      'execution-todo-title-count execution-todo-form-error',
    );
    expect(description).toHaveAttribute(
      'aria-describedby',
      'execution-todo-description-count execution-todo-form-error',
    );
    expect(onMutateTodo).not.toHaveBeenCalled();
    fireEvent.change(title, { target: { value: '  New coordination check  ' } });
    fireEvent.change(description, { target: { value: '  Keep this local.  ' } });
    expect(title).toHaveAttribute('aria-invalid', 'false');
    expect(title).toHaveAttribute('aria-describedby', 'execution-todo-title-count');
    expect(description).toHaveAttribute('aria-describedby', 'execution-todo-description-count');
    fireEvent.submit(createForm);
    await waitFor(() => expect(onMutateTodo).toHaveBeenCalledWith(expect.objectContaining({
      action: 'create-todo',
      title: 'New coordination check',
      description: 'Keep this local.',
    })));
    expect(title.value).toBe('  New coordination check  ');

    rerender(<ExecutionCoordinationView {...props({
      todoMutationError: 'create failed',
      onMutateTodo,
      onRetryTodo,
    })} />);
    expect(screen.getByRole('alert')).toHaveTextContent('create failed');
    expect(screen.queryByRole('button', { name: '重试变更' })).not.toBeInTheDocument();
    fireEvent.submit(screen.getByRole('form', { name: '新建 Todo 表单' }));
    await waitFor(() => expect(onMutateTodo).toHaveBeenCalledTimes(2));
    expect(screen.getByLabelText('标题')).toHaveValue('');

    const firstTitle = 'Review execution policy boundaries';
    fireEvent.click(screen.getByRole('button', { name: `编辑 Todo ${firstTitle}` }));
    const editForm = screen.getByRole('form', { name: '编辑 Todo 表单' });
    fireEvent.change(within(editForm).getByLabelText('标题'), { target: { value: 'Updated policy review' } });
    fireEvent.submit(editForm);
    await waitFor(() => expect(onMutateTodo).toHaveBeenCalledWith(expect.objectContaining({
      action: 'update-todo',
      todoId: 'todo-fixture-1',
      title: 'Updated policy review',
    })));

    fireEvent.change(screen.getByLabelText(`Todo ${firstTitle} 状态`), {
      target: { value: 'in-progress' },
    });
    await waitFor(() => expect(onMutateTodo).toHaveBeenCalledWith(expect.objectContaining({
      action: 'set-status',
      todoId: 'todo-fixture-1',
      status: 'in-progress',
    })));

    fireEvent.click(screen.getByRole('button', { name: '已完成' }));
    expect(screen.getByText('当前筛选没有 Todo。')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '全部' }));
    const deleteButton = screen.getByRole('button', { name: `删除 Todo ${firstTitle}` });
    fireEvent.click(deleteButton);
    expect(screen.getByRole('button', { name: `确认删除 Todo ${firstTitle}` })).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('tabpanel', { name: 'Todo' }), { key: 'Escape' });
    expect(screen.queryByRole('button', { name: `确认删除 Todo ${firstTitle}` })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: `删除 Todo ${firstTitle}` }));
    fireEvent.click(screen.getByRole('button', { name: `确认删除 Todo ${firstTitle}` }));
    await waitFor(() => expect(onMutateTodo).toHaveBeenCalledWith(expect.objectContaining({
      action: 'remove-todo',
      todoId: 'todo-fixture-1',
    })));

    rerender(<ExecutionCoordinationView {...props({
      todoMutationError: 'status failed',
      todoRetryAvailable: true,
      onRetryTodo,
    })} />);
    fireEvent.click(screen.getByRole('button', { name: '重试变更' }));
    expect(onRetryTodo).toHaveBeenCalledTimes(1);
  });

  it('shows a visible notice when the bounded message page is truncated', () => {
    const view = render(<ExecutionCoordinationView {...props()} />);
    fireEvent.click(screen.getByRole('tab', { name: '消息' }));
    expect(screen.queryByTestId('execution-messages-truncated')).toBeNull();

    view.rerender(<ExecutionCoordinationView {...props({
      messageSnapshot: { ...BASE_SNAPSHOTS.messages, hasMore: true },
    })} />);
    const notice = screen.getByTestId('execution-messages-truncated');
    expect(notice).toHaveAttribute('role', 'status');
    expect(notice).toHaveTextContent('消息历史已截断');
    expect(notice).toHaveTextContent('仅加载了最新的一部分消息');
  });

  it('keeps pending locks domain-local and contains long dynamic content', () => {
    const longSnapshots = createSnapshots(`C:\\${'workspace\\'.repeat(80)}root`);
    const longMessages: MessageBusSnapshot = {
      ...longSnapshots.messages,
      messages: longSnapshots.messages.messages.map((message, index) => index === 0
        ? { ...message, body: 'message '.repeat(300), source: { ...message.source, displayName: 'Source'.repeat(12) } }
        : message),
    };
    const longTodos: TodoSnapshot = {
      ...longSnapshots.todos,
      items: longSnapshots.todos.items.map((item, index) => index === 0
        ? { ...item, title: 'Todo'.repeat(30), description: 'description '.repeat(120) }
        : item),
    };
    const { rerender } = render(<ExecutionCoordinationView {...props({
      workspacePath: longSnapshots.policy.workspacePath,
      policySnapshot: longSnapshots.policy,
      messageSnapshot: longMessages,
      todoSnapshot: longTodos,
      policyMutationPending: true,
    })} />);
    expect(screen.getByText(`工作空间：${longSnapshots.policy.workspacePath}`)).toHaveClass('break-all');
    expect(screen.getByRole('button', { name: '刷新执行与协作' }))
      .toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('button', { name: '刷新执行与协作' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '保存策略' })).toBeDisabled();

    fireEvent.click(screen.getByRole('tab', { name: '消息' }));
    expect(screen.getByLabelText('消息内容')).toBeEnabled();
    expect(screen.getByText((content, element) => (
      element?.tagName === 'P' && content.startsWith('message message message')
    ))).toHaveClass('whitespace-pre-wrap', 'break-words');

    rerender(<ExecutionCoordinationView {...props({
      workspacePath: longSnapshots.policy.workspacePath,
      policySnapshot: longSnapshots.policy,
      messageSnapshot: longMessages,
      todoSnapshot: longTodos,
      messageSendPending: true,
    })} />);
    expect(screen.getByLabelText('消息内容')).toBeDisabled();
    fireEvent.click(screen.getByRole('tab', { name: 'Todo' }));
    expect(screen.getByLabelText('标题')).toBeEnabled();
    expect(screen.getByText('Todo'.repeat(30))).toHaveClass('break-words');
    expect(screen.getByText((content, element) => (
      element?.tagName === 'P' && content.startsWith('description description description')
    ))).toHaveClass(
      'whitespace-pre-wrap',
      'break-words',
    );
  });
});

function createSnapshots(workspacePath: string): {
  policy: ExecutionPolicySnapshot;
  messages: MessageBusSnapshot;
  todos: TodoSnapshot;
} {
  const fixture = createExecutionCoordinationFixture();
  const stageState = createStageWorkflowFixture();
  const agentState = createAgentSettingsFixture();
  const stages = stageState.stages.map((stage) => ({
    id: stage.id,
    enabled: stage.enabled,
    required: stage.required,
    label: stage.label,
  }));
  const participants = agentState.templates
    .filter((template) => template.enabled)
    .map((template) => ({
      id: template.id,
      kind: template.kind,
      displayName: template.displayName,
      role: template.role,
    }));
  const participantById = new Map(participants.map((participant) => [participant.id, participant]));
  const messages = fixture.messageSpecs.map((spec) => {
    const source = participantById.get(spec.sourceAgentId);
    const target = participantById.get(spec.targetAgentId);
    if (!source || !target) throw new Error('Message fixture references an unavailable Agent');
    return {
      id: spec.id,
      sentAt: spec.sentAt,
      outcome: 'simulated' as const,
      source: { ...source },
      target: { ...target },
      body: spec.body,
    };
  });
  return {
    policy: projectExecutionPolicySnapshot(
      workspacePath,
      fixture.policyState,
      stageState.revision,
      stages,
      fixture.policyDefaults,
    ),
    messages: projectMessageBusSnapshot(
      workspacePath,
      { revision: 1, messages },
      agentState.revision,
      participants,
    ),
    todos: projectTodoSnapshot(workspacePath, fixture.todoState),
  };
}

/** Tests keep passing flat props; `props()` is the only place that knows the `{ state, actions }` shape. */
type ExecutionCoordinationFlatProps = ExecutionCoordinationViewState & ExecutionCoordinationViewActions;

function props(overrides: Partial<ExecutionCoordinationFlatProps> = {}): ExecutionCoordinationViewProps {
  const flat: ExecutionCoordinationFlatProps = {
    workspacePath: WORKSPACE_PATH,
    policySnapshot: BASE_SNAPSHOTS.policy,
    policyLoading: false,
    policyError: null,
    policyMutationPending: false,
    policyMutationError: null,
    policyRetryAvailable: false,
    messageSnapshot: BASE_SNAPSHOTS.messages,
    messageLoading: false,
    messageError: null,
    messageSendPending: false,
    messageSendError: null,
    todoSnapshot: BASE_SNAPSHOTS.todos,
    todoLoading: false,
    todoError: null,
    todoMutationPending: false,
    todoMutationError: null,
    todoRetryAvailable: false,
    onRefreshAll: vi.fn(),
    onRefreshPolicy: vi.fn(),
    onUpdatePolicy: vi.fn(async (_input: UpdateStageExecutionPolicyInput) => true),
    onRestorePolicyDefaults: vi.fn(async (_input: RestoreExecutionPolicyDefaultsInput) => true),
    onRetryPolicy: vi.fn(),
    onRefreshMessages: vi.fn(),
    onSendMessage: vi.fn(async (_input: SendMessageInput) => true),
    onRefreshTodos: vi.fn(),
    onMutateTodo: vi.fn(async (_input: TodoMutationInput) => true),
    onRetryTodo: vi.fn(),
    ...overrides,
  };
  return {
    state: {
      workspacePath: flat.workspacePath,
      policySnapshot: flat.policySnapshot,
      policyLoading: flat.policyLoading,
      policyError: flat.policyError,
      policyMutationPending: flat.policyMutationPending,
      policyMutationError: flat.policyMutationError,
      policyRetryAvailable: flat.policyRetryAvailable,
      messageSnapshot: flat.messageSnapshot,
      messageLoading: flat.messageLoading,
      messageError: flat.messageError,
      messageSendPending: flat.messageSendPending,
      messageSendError: flat.messageSendError,
      todoSnapshot: flat.todoSnapshot,
      todoLoading: flat.todoLoading,
      todoError: flat.todoError,
      todoMutationPending: flat.todoMutationPending,
      todoMutationError: flat.todoMutationError,
      todoRetryAvailable: flat.todoRetryAvailable,
    },
    actions: {
      onRefreshAll: flat.onRefreshAll,
      onRefreshPolicy: flat.onRefreshPolicy,
      onUpdatePolicy: flat.onUpdatePolicy,
      onRestorePolicyDefaults: flat.onRestorePolicyDefaults,
      onRetryPolicy: flat.onRetryPolicy,
      onRefreshMessages: flat.onRefreshMessages,
      onSendMessage: flat.onSendMessage,
      onRefreshTodos: flat.onRefreshTodos,
      onMutateTodo: flat.onMutateTodo,
      onRetryTodo: flat.onRetryTodo,
    },
  };
}
