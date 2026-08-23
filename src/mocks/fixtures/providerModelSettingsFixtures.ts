import type {
  ProviderDefinition,
  ProviderModelDiscoveryResult,
  ProviderModelSettingsSnapshot,
} from '../../domain/providerModelSettings';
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
      protocol: 'anthropic-messages',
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
          contextWindow: 200_000,
          maxTokens: 8_192,
          enabled: true,
        },
        {
          id: 'claude-opus',
          providerId: 'anthropic',
          label: 'Claude Opus',
          description: 'Deep analysis for complex changes',
          contextWindow: 200_000,
          maxTokens: 32_000,
          enabled: false,
        },
      ],
    },
    {
      id: 'openai',
      kind: 'built-in',
      displayName: 'OpenAI',
      baseUrl: 'https://api.openai.com/v1',
      protocol: 'openai-completions',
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
          contextWindow: 400_000,
          maxTokens: 128_000,
          enabled: true,
        },
      ],
    },
    {
      id: 'google',
      kind: 'built-in',
      displayName: 'Google',
      baseUrl: 'https://generativelanguage.googleapis.com',
      protocol: 'openai-completions',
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
          contextWindow: 1_000_000,
          maxTokens: 64_000,
          enabled: true,
        },
      ],
    },
    {
      id: 'local-gateway',
      kind: 'custom',
      displayName: 'Local Gateway',
      baseUrl: 'http://127.0.0.1:11434/v1',
      protocol: 'openai-completions',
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
          contextWindow: 128_000,
          maxTokens: 16_000,
          enabled: true,
        },
      ],
    },
  ],
};

export function createProviderModelSettingsFixture(): ProviderModelSettingsSnapshot {
  return cloneProviderModelSettingsSnapshot(initialProviderModelSettingsFixture);
}

/** Legitimate empty configuration: no Provider has been added yet. */
export function createEmptyProviderModelSettingsFixture(): ProviderModelSettingsSnapshot {
  return {
    revision: 1,
    capabilities: {
      mutations: 'simulated',
      credentials: 'status-only',
      import: 'simulated',
    },
    defaultModelId: '',
    providers: [],
  };
}

export function createProviderModelDiscoveryFixture(provider: ProviderDefinition): ProviderModelDiscoveryResult {
  return {
    models: [
      ...provider.models.map((model) => ({
        id: model.id,
        label: model.label,
        contextWindow: model.contextWindow,
        maxTokens: model.maxTokens,
      })),
      {
        id: `${provider.id}-discovered`,
        label: `${provider.displayName} Discovered`,
        contextWindow: 128_000,
        maxTokens: 16_000,
      },
    ],
  };
}
