import { describe, expect, it } from 'vitest';
import { createAndSendChatMessageInput, sendChatMessageInput } from '../../../domain/chatComposer';
import { expectIpcMapperError } from '../../../test/tauriMapperTestUtils';
import {
  createChatComposerConfigurationPayload,
  createAndSendMessageResultPayload,
  createSendMessageResultPayload,
} from '../../../test/tauriPayloadFixtures';
import {
  mapChatComposerConfigurationIpc,
  mapCreateAndSendMessageResultIpc,
  mapSendMessageResultIpc,
} from './chatComposerMapper';

const WORKSPACE = 'D:/code/NonaCode';
const CONVERSATION = 'conversation-1';

describe('chatComposerMapper', () => {
  it('maps a legacy configuration payload into a detached domain value', () => {
    const payload = createChatComposerConfigurationPayload();
    const configuration = mapChatComposerConfigurationIpc(payload);

    expect(configuration.workspacePath).toBe(WORKSPACE);
    expect(configuration.conversationId).toBe(CONVERSATION);
    expect(configuration.models).toHaveLength(1);
    expect(configuration.models[0]).toEqual({
      id: 'gpt-5-codex',
      providerId: 'openai',
      label: 'GPT-5 Codex',
      description: 'Frontier coding model',
      credentialReady: true,
    });
    expect(configuration.modes).toHaveLength(3);
    expect(configuration.modes[0].id).toBe('agent');
    expect(configuration.workingDirectories[0]).toEqual({ path: WORKSPACE, label: 'Root' });
    expect(configuration.attachmentCandidates).toHaveLength(0);
    expect(configuration.defaultContext).toEqual({
      workingDirectory: WORKSPACE,
      modelId: 'gpt-5-codex',
      modeId: 'agent',
      attachments: [],
    });
    // Detachment: the mapper must not hand back the fixture's reference graph.
    expect(configuration.models).not.toBe(payload.models);
    expect(configuration.models[0]).not.toBe(payload.models[0]);
    expect(configuration.defaultContext).not.toBe(payload.defaultContext);
  });

  it('maps an Auto Work configuration without legacy modes or modeId', () => {
    const legacyPayload = createChatComposerConfigurationPayload();
    const { modes: _legacyModes, ...payload } = legacyPayload;
    const { modeId: _legacyModeId, ...defaultContext } = legacyPayload.defaultContext;
    payload.defaultContext = defaultContext;

    const configuration = mapChatComposerConfigurationIpc(payload);

    expect(configuration.modes).toEqual([]);
    expect(configuration.defaultContext).toEqual({
      workingDirectory: WORKSPACE,
      modelId: 'gpt-5-codex',
      attachments: [],
    });
  });

  it('rejects a legacy mode whose taskConstraint expresses a conflicting intent', () => {
    const payload = createSendMessageResultPayload();
    payload.acceptedContext = {
      ...payload.acceptedContext,
      taskConstraint: { requestedAction: 'plan', reviewPolicy: 'auto' },
    };
    const input = sendChatMessageInput(
      payload.workspacePath,
      payload.conversationId,
      'content',
      payload.acceptedContext,
    );

    expectIpcMapperError(() => mapSendMessageResultIpc(payload, input), {
      context: { detail: 'legacy mode conflicts with taskConstraint' },
    });
  });

  it('maps a valid SendMessage result payload into a detached domain value', () => {
    const payload = createSendMessageResultPayload();
    const input = sendChatMessageInput(
      payload.workspacePath,
      payload.conversationId,
      'Mapped user content',
      payload.acceptedContext,
    );
    const result = mapSendMessageResultIpc(payload, input);

    expect(result.workspacePath).toBe(WORKSPACE);
    expect(result.conversationId).toBe(CONVERSATION);
    expect(result.message.id).toBe(payload.message.id);
    expect(result.message.role).toBe('user');
    expect(result.message.content).toBe(payload.message.content);
    expect(result.acceptedContext).toEqual(payload.acceptedContext);
    expect(result.acceptedContext).not.toBe(payload.acceptedContext);
    expect(result.message).not.toBe(payload.message);
  });

  it('maps an atomic create-and-send payload with one consistent real scope', () => {
    const payload = createAndSendMessageResultPayload();
    const input = createAndSendChatMessageInput(
      payload.conversation.workspacePath,
      payload.sendResult.message.content,
      payload.sendResult.acceptedContext,
    );

    const result = mapCreateAndSendMessageResultIpc(payload, input);

    expect(result.conversation.id).toBe(CONVERSATION);
    expect(result.sendResult.conversationId).toBe(CONVERSATION);
    expect(result.sendResult.message.sequence).toBe(1);
    expect(result.conversation).not.toBe(payload.conversation);
  });

  it('rejects an atomic result whose conversation and message scopes diverge', () => {
    const payload = createAndSendMessageResultPayload();
    payload.sendResult = {
      ...payload.sendResult,
      conversationId: 'conversation-other',
      message: { ...payload.sendResult.message, conversationId: 'conversation-other' },
    };
    const input = createAndSendChatMessageInput(
      payload.conversation.workspacePath,
      payload.sendResult.message.content,
      payload.sendResult.acceptedContext,
    );

    expectIpcMapperError(() => mapCreateAndSendMessageResultIpc(payload, input));
  });

  it('rejects a SendMessage result whose scope does not match the request', () => {
    const payload = createSendMessageResultPayload();
    const mismatchedInput = sendChatMessageInput(
      'D:/other/workspace',
      payload.conversationId,
      'scope mismatch',
      payload.acceptedContext,
    );

    expectIpcMapperError(() => mapSendMessageResultIpc(payload, mismatchedInput), {
      message: 'Invalid SendMessage result payload',
    });
  });

  it.each([
    ['workspacePath missing', (p: ReturnType<typeof createChatComposerConfigurationPayload>) => ({ ...p, workspacePath: 123 }), 'workspacePath'],
    ['models not an array', (p: ReturnType<typeof createChatComposerConfigurationPayload>) => ({ ...p, models: 'no' }), 'models'],
    ['defaultModelId missing', (p: ReturnType<typeof createChatComposerConfigurationPayload>) => ({ ...p, defaultModelId: null }), 'defaultModelId'],
    ['mode id unsupported', (p: ReturnType<typeof createChatComposerConfigurationPayload>) => ({ ...p, modes: [{ ...p.modes[0], id: 'pair' }] }), 'mode'],
    ['defaultContext missing', (p: ReturnType<typeof createChatComposerConfigurationPayload>) => ({ ...p, defaultContext: null }), 'defaultContext'],
    ['present legacy defaultContext modeId unsupported', (p: ReturnType<typeof createChatComposerConfigurationPayload>) => ({ ...p, defaultContext: { ...p.defaultContext, modeId: 'pair' } }), 'modeId'],
    ['attachment sizeBytes wrong type', (p: ReturnType<typeof createChatComposerConfigurationPayload>) => ({ ...p, attachmentCandidates: [{ id: 'a', name: 'a', path: 'a', mimeType: 'text/plain', sizeBytes: 'big' }] }), 'sizeBytes'],
  ])('rejects a malformed configuration payload where %s', (_label, mutate, fieldHint) => {
    const payload = createChatComposerConfigurationPayload();
    const malformed = mutate(payload);

    const error = expectIpcMapperError(() => mapChatComposerConfigurationIpc(malformed));
    expect(error.message).toContain(fieldHint);
  });

  it.each([
    ['message missing', (p: ReturnType<typeof createSendMessageResultPayload>) => ({ ...p, message: null }), 'message'],
    ['acceptedContext missing', (p: ReturnType<typeof createSendMessageResultPayload>) => ({ ...p, acceptedContext: 'no' }), 'acceptedContext'],
    ['message role unsupported', (p: ReturnType<typeof createSendMessageResultPayload>) => ({ ...p, message: { ...p.message, role: 'system' } }), 'role'],
    ['present legacy acceptedContext modeId unsupported', (p: ReturnType<typeof createSendMessageResultPayload>) => ({ ...p, acceptedContext: { ...p.acceptedContext, modeId: 'pair' } }), 'modeId'],
  ])('rejects a malformed SendMessage result payload where %s', (_label, mutate, fieldHint) => {
    const payload = createSendMessageResultPayload();
    const malformed = mutate(payload);
    const input = sendChatMessageInput(
      payload.workspacePath,
      payload.conversationId,
      'content',
      payload.acceptedContext,
    );

    const error = expectIpcMapperError(() => mapSendMessageResultIpc(malformed, input));
    expect(error.message).toContain(fieldHint);
  });
});
