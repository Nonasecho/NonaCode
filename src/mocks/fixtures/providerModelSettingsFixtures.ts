import type { ProviderModelSettingsSnapshot } from '../../domain/providerModelSettings';
import { cloneProviderModelSettingsSnapshot } from '../../domain/providerModelSettings';

const initialProviderModelSettingsFixture: ProviderModelSettingsSnapshot = {
  revision: 1,
  capabilities: {
    mutations: 'simulated',
    credentials: 'status-only',
    import: 'simulated',
  },
  defaultModelId: 'claude-sonnet',
  providers: [
    {
      id: 'anthropic',
      kind: 'built-in',
      displayName: 'Anthropic',
      baseUrl: 'https://api.anthropic.com',
      enabled: true,
      credential: {
        status: 'configured',
        source: 'fixture',
        updatedAt: '2026-07-18T08:00:00.000Z',
      },
      models: [
        {
          id: 'claude-sonnet',
          providerId: 'anthropic',
          label: 'Claude Sonnet',
          description: 'Balanced reasoning and implementation',
          enabled: true,
        },
        {
          id: 'claude-opus',
          providerId: 'anthropic',
          label: 'Claude Opus',
          description: 'Deep analysis for complex changes',
          enabled: false,
        },
      ],
    },
    {
      id: 'openai',
      kind: 'built-in',
      displayName: 'OpenAI',
      baseUrl: 'https://api.openai.com/v1',
      enabled: true,
      credential: {
        status: 'needs-attention',
        source: 'fixture',
        updatedAt: '2026-07-18T08:05:00.000Z',
      },
      models: [
        {
          id: 'gpt-5-codex',
          providerId: 'openai',
          label: 'GPT-5 Codex',
          description: 'Code-focused agent work',
          enabled: true,
        },
      ],
    },
    {
      id: 'google',
      kind: 'built-in',
      displayName: 'Google',
      baseUrl: 'https://generativelanguage.googleapis.com',
      enabled: true,
      credential: {
        status: 'missing',
        source: null,
        updatedAt: null,
      },
      models: [
        {
          id: 'gemini-pro',
          providerId: 'google',
          label: 'Gemini Pro',
          description: 'Long-context analysis',
          enabled: true,
        },
      ],
    },
    {
      id: 'local-gateway',
      kind: 'custom',
      displayName: 'Local Gateway',
      baseUrl: 'http://127.0.0.1:11434/v1',
      enabled: false,
      credential: {
        status: 'missing',
        source: null,
        updatedAt: null,
      },
      models: [
        {
          id: 'local-code',
          providerId: 'local-gateway',
          label: 'Local Code',
          description: 'Offline-compatible coding fixture',
          enabled: true,
        },
      ],
    },
  ],
};

export function createProviderModelSettingsFixture(): ProviderModelSettingsSnapshot {
  return cloneProviderModelSettingsSnapshot(initialProviderModelSettingsFixture);
}
