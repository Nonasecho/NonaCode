import { describe, expect, it } from 'vitest';
import {
  chatToolCallsFollow,
  chatToolCallsMatchOwner,
  cloneChatToolCall,
  type ChatToolCallSnapshot,
} from './chatTools';

function call(status: ChatToolCallSnapshot['status']): ChatToolCallSnapshot {
  const decided = status !== 'awaitingApproval';
  const started = status === 'running' || status === 'succeeded' || status === 'failed';
  const terminal = status === 'rejected' || status === 'succeeded' || status === 'failed' || status === 'cancelled';
  return {
    id: 'call-1',
    assistantMessageId: 'assistant-1',
    runId: 'run-1',
    attempt: 1,
    tool: { id: 'tool-1', label: 'Tool', description: 'Description' },
    inputFields: [{ name: 'cwd', label: 'Directory', value: '/mock', sensitive: false }],
    approvalReason: 'Approval reason',
    status,
    requestedAt: '2026-07-18T00:00:00.000Z',
    decidedAt: decided ? '2026-07-18T00:00:01.000Z' : null,
    startedAt: started ? '2026-07-18T00:00:02.000Z' : null,
    endedAt: terminal ? '2026-07-18T00:00:03.000Z' : null,
    result: status === 'rejected'
      ? { kind: 'denied', summary: 'Denied', output: null, error: null, durationMs: 0 }
      : status === 'succeeded'
        ? { kind: 'success', summary: 'Done', output: 'ok', error: null, durationMs: 1 }
        : status === 'failed'
          ? { kind: 'error', summary: 'Failed', output: null, error: 'failed', durationMs: 1 }
          : status === 'cancelled'
            ? { kind: 'cancelled', summary: 'Cancelled', output: null, error: null, durationMs: 0 }
            : null,
  };
}

describe('chatTools domain', () => {
  it('validates owner identity, one active call and legal transitions', () => {
    const pending = call('awaitingApproval');
    expect(chatToolCallsMatchOwner([pending], 'assistant-1', 'run-1', 1)).toBe(true);
    expect(chatToolCallsMatchOwner([pending, { ...pending, id: 'call-2' }], 'assistant-1', 'run-1', 1)).toBe(false);
    expect(chatToolCallsFollow([], [pending])).toBe(true);
    expect(chatToolCallsFollow([], [call('running')])).toBe(true);
    expect(chatToolCallsFollow([], [call('failed')])).toBe(true);
    expect(chatToolCallsFollow([], [call('succeeded')])).toBe(false);
    expect(chatToolCallsFollow([pending], [call('approved')])).toBe(true);
    expect(chatToolCallsFollow([pending], [call('running')])).toBe(false);
    expect(chatToolCallsFollow([call('running')], [call('succeeded')])).toBe(true);
    expect(chatToolCallsFollow([call('succeeded')], [call('running')])).toBe(false);
  });

  it('deep clones tool input and result fields', () => {
    const original = call('succeeded');
    const cloned = cloneChatToolCall(original);
    cloned.tool.label = 'Changed';
    cloned.inputFields[0].value = 'Changed';
    cloned.result!.output = 'Changed';
    expect(original).toMatchObject({
      tool: { label: 'Tool' },
      inputFields: [{ value: '/mock' }],
      result: { output: 'ok' },
    });
  });
});
