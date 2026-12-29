import type {
  ProviderDefinition,
  ProviderModelDiscoveryResult,
  ProviderModelSettingsSnapshot,
} from '../../domain/providerModelSettings';
import { cloneProviderModelSettingsSnapshot } from '../../domain/providerModelSettings';
import { suggestModelProtocolFromCurrentCatalog } from '../../domain/modelProtocolCatalog';

const initialProviderModelSettingsFixture: ProviderModelSettingsSnapshot = {
  revision: 1,
  capabilities: {
    mutations: 'simulated',
    credentials: 'status-only',
    import: 'simulated',
  },
  defaultModelId: 'claude-sonnet',
  modelRoles: {
    judge: null,
    direct: null,
    plan: null,
    execute: null,
    review: null,
    search: null,
  },
  providers: [
    {
      id: 'anthropic',
      kind: 'built-in',
      displayName: 'Anthropic',
      baseUrl: 'https://api.anthropic.com',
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
          temperature: 0.7,
          topP: 0.95,
          enabled: true,
          protocol: 'anthropic-messages',
        },
        {
          id: 'claude-opus',
          providerId: 'anthropic',
          label: 'Claude Opus',
          description: 'Deep analysis for complex changes',
          contextWindow: 200_000,
          maxTokens: 32_000,
          temperature: null,
          topP: null,
          enabled: false,
          protocol: 'anthropic-messages',
        },
      ],
    },
    {
      id: 'openai',
      kind: 'built-in',
      displayName: 'OpenAI',
      baseUrl: 'https://api.openai.com/v1',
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
          temperature: 1,
          topP: null,
          enabled: true,
          protocol: 'openai-responses',
        },
      ],
    },
    {
      id: 'google',
      kind: 'built-in',
      displayName: 'Google',
      baseUrl: 'https://generativelanguage.googleapis.com',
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
          temperature: null,
          topP: 0.9,
          enabled: true,
          protocol: 'openai-completions',
        },
      ],
    },
    {
      id: 'local-gateway',
      kind: 'custom',
      displayName: 'Local Gateway',
      baseUrl: 'http://127.0.0.1:11434/v1',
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
          temperature: null,
          topP: null,
          enabled: true,
          protocol: 'openai-completions',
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
    modelRoles: {
      judge: null,
      direct: null,
      plan: null,
      execute: null,
      review: null,
      search: null,
    },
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
    ].map((candidate) => ({
      ...candidate,
      // Same local-catalog enrichment the real backend applies after a
      // `/models` listing: suggestions only, never protocol probing.
      protocolSuggestion: suggestModelProtocolFromCurrentCatalog(provider.id, candidate.id),
    })),
  };
}

export function createRemoteDaemonHealthFixture(endpointUrl: string): import('../../domain/providerModelSettings').RemoteDaemonHealth {
  return {
    ok: true,
    service: 'nonacode-daemon',
    version: '0.1.0',
    hostname: endpointUrl.replace(/^https?:\/\//, '').split('/')[0] || 'remote-dev-box',
    os: 'linux/x86_64',
    defaultWorkspace: '/home/dev/workspace',
    clis: [
      {
        id: 'claude',
        displayName: 'Claude Code',
        protocol: 'claude-code-cli',
        defaultBaseUrl: 'cli://claude',
        installed: true,
        executablePath: '/usr/local/bin/claude',
        version: 'claude 2.1.0',
      },
      {
        id: 'codex',
        displayName: 'Codex CLI',
        protocol: 'codex-cli',
        defaultBaseUrl: 'cli://codex',
        installed: true,
        executablePath: '/usr/local/bin/codex',
        version: 'codex 0.155.0',
      },
    ],
  };
}

