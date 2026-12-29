import type { ProviderModelSettingsService } from '../contracts/ProviderModelSettingsService';
import type { ModelProtocol } from './providerModelSettings';

export interface CliAgentCardSpec {
  cliId: 'claude' | 'codex';
  providerId: string;
  modelId: string;
  displayName: string;
  modelLabel: string;
  description: string;
  protocol: ModelProtocol;
  defaultBaseUrl: string;
}

export const CLI_AGENT_CARDS: readonly CliAgentCardSpec[] = [
  {
    cliId: 'claude',
    providerId: 'claude-cli',
    modelId: 'claude-code',
    displayName: 'Claude Code',
    modelLabel: 'Claude Code (CLI)',
    description: 'claude -p --output-format stream-json --verbose (--resume)',
    protocol: 'claude-code-cli',
    defaultBaseUrl: 'cli://claude',
  },
  {
    cliId: 'codex',
    providerId: 'codex-cli',
    modelId: 'codex-cli',
    displayName: 'Codex CLI',
    modelLabel: 'Codex (CLI)',
    description: 'codex exec --json --skip-git-repo-check (resume)',
    protocol: 'codex-cli',
    defaultBaseUrl: 'cli://codex',
  },
];

export const DEFAULT_REMOTE_DAEMON_ENDPOINT = 'http://127.0.0.1:4190';

export interface RemoteDaemonConnectionConfig {
  endpointUrl: string;
  remoteWorkspace: string;
}

export function remoteDaemonConnectionConfig(
  endpointUrl: string,
  remoteWorkspace: string,
): RemoteDaemonConnectionConfig {
  return {
    endpointUrl: endpointUrl.trim(),
    remoteWorkspace: remoteWorkspace.trim(),
  };
}

export function findActiveRemoteDaemonConfig(
  providers: readonly { id: string; baseUrl: string }[],
): RemoteDaemonConnectionConfig | null {
  for (const spec of CLI_AGENT_CARDS) {
    const provider = providers.find((p) => p.id === spec.providerId);
    const config = extractRemoteConfigFromBaseUrl(provider?.baseUrl);
    if (config) return config;
  }
  return null;
}

export function buildCliBaseUrl(
  defaultBaseUrl: string,
  customExecutablePath: string,
  collabEnabled = false,
  remote?: RemoteDaemonConnectionConfig | null,
): string {
  const params = new URLSearchParams();
  const trimmed = customExecutablePath.trim();
  if (trimmed) {
    params.set('bin', trimmed);
  }
  if (collabEnabled) {
    params.set('collab', '1');
  }
  const remoteUrl = remote?.endpointUrl.trim().replace(/\/+$/, '') ?? '';
  if (remoteUrl) {
    params.set('remote', remoteUrl);
    const rwd = remote?.remoteWorkspace.trim() ?? '';
    if (rwd) {
      params.set('rwd', rwd);
    }
  }
  const query = params.toString();
  return query ? `${defaultBaseUrl}?${query}` : defaultBaseUrl;
}

export function extractCustomBinFromBaseUrl(baseUrl: string | null | undefined): string {
  if (!baseUrl) return '';
  try {
    const parsed = new URL(baseUrl);
    if (parsed.protocol !== 'cli:') return '';
    return parsed.searchParams.get('bin')?.trim() ?? '';
  } catch {
    return '';
  }
}

export function extractCollabFromBaseUrl(baseUrl: string | null | undefined): boolean {
  if (!baseUrl) return false;
  try {
    const parsed = new URL(baseUrl);
    if (parsed.protocol !== 'cli:') return false;
    const raw = parsed.searchParams.get('collab')?.trim().toLowerCase() ?? '';
    return raw === '1' || raw === 'true' || raw === 'yes';
  } catch {
    return false;
  }
}

export function extractRemoteConfigFromBaseUrl(
  baseUrl: string | null | undefined,
): RemoteDaemonConnectionConfig | null {
  if (!baseUrl) return null;
  try {
    const parsed = new URL(baseUrl);
    if (parsed.protocol !== 'cli:') return null;
    const endpointUrl = parsed.searchParams.get('remote')?.trim() ?? '';
    if (!endpointUrl) return null;
    const remoteWorkspace = parsed.searchParams.get('rwd')?.trim() ?? '';
    return { endpointUrl, remoteWorkspace };
  } catch {
    return null;
  }
}

export async function applyCliAgentSetup(
  service: ProviderModelSettingsService,
  spec: CliAgentCardSpec,
  customBin: string,
  makeDefault: boolean,
  collabEnabled = false,
): Promise<void> {
  let current = await service.loadSettings();

  let provider = current.providers.find(
    (p) => p.id === spec.providerId || p.models.some((m) => m.protocol === spec.protocol),
  );
  const existingRemote = extractRemoteConfigFromBaseUrl(provider?.baseUrl);
  const targetBaseUrl = buildCliBaseUrl(spec.defaultBaseUrl, customBin, collabEnabled, existingRemote);

  if (!provider) {
    current = await service.mutateSettings({
      action: 'create-provider',
      expectedRevision: current.revision,
      provider: {
        id: spec.providerId,
        displayName: spec.displayName,
        baseUrl: targetBaseUrl,
      },
    });
    provider = current.providers.find((p) => p.id === spec.providerId);
  } else if (provider.baseUrl !== targetBaseUrl && provider.kind === 'custom') {
    current = await service.mutateSettings({
      action: 'update-provider',
      expectedRevision: current.revision,
      providerId: provider.id,
      displayName: provider.displayName,
      baseUrl: targetBaseUrl,
    });
    provider = current.providers.find((p) => p.id === provider?.id);
  }

  const targetProviderId = provider?.id ?? spec.providerId;
  const existingModel = provider?.models.find((m) => m.protocol === spec.protocol);
  const targetModelId = existingModel?.id ?? spec.modelId;

  if (!existingModel || !existingModel.enabled) {
    current = await service.mutateSettings({
      action: 'upsert-model',
      expectedRevision: current.revision,
      providerId: targetProviderId,
      model: {
        id: targetModelId,
        label: existingModel?.label ?? spec.modelLabel,
        description: existingModel?.description ?? spec.description,
        enabled: true,
        protocol: spec.protocol,
      },
    });
  }

  if (makeDefault && current.defaultModelId !== targetModelId) {
    await service.mutateSettings({
      action: 'set-default-model',
      expectedRevision: current.revision,
      modelId: targetModelId,
    });
  }
}

export async function applyRemoteDaemonConfig(
  service: ProviderModelSettingsService,
  remote: RemoteDaemonConnectionConfig | null,
  token: string,
): Promise<void> {
  let current = await service.loadSettings();
  const trimmedToken = token.trim();

  for (const spec of CLI_AGENT_CARDS) {
    let provider = current.providers.find(
      (p) => p.id === spec.providerId || p.models.some((m) => m.protocol === spec.protocol),
    );
    const customBin = extractCustomBinFromBaseUrl(provider?.baseUrl);
    const collab = spec.cliId === 'claude' ? extractCollabFromBaseUrl(provider?.baseUrl) : false;
    const nextBaseUrl = buildCliBaseUrl(spec.defaultBaseUrl, customBin, collab, remote);

    if (!provider && remote) {
      current = await service.mutateSettings({
        action: 'create-provider',
        expectedRevision: current.revision,
        provider: {
          id: spec.providerId,
          displayName: spec.displayName,
          baseUrl: nextBaseUrl,
        },
      });
      provider = current.providers.find((p) => p.id === spec.providerId);
      current = await service.mutateSettings({
        action: 'upsert-model',
        expectedRevision: current.revision,
        providerId: spec.providerId,
        model: {
          id: spec.modelId,
          label: spec.modelLabel,
          description: spec.description,
          enabled: true,
          protocol: spec.protocol,
        },
      });
    } else if (provider && provider.kind === 'custom' && provider.baseUrl !== nextBaseUrl) {
      current = await service.mutateSettings({
        action: 'update-provider',
        expectedRevision: current.revision,
        providerId: provider.id,
        displayName: provider.displayName,
        baseUrl: nextBaseUrl,
      });
    }

    const targetId = provider?.id ?? (remote ? spec.providerId : null);
    if (targetId && remote && trimmedToken) {
      current = await service.mutateSettings({
        action: 'set-credential',
        expectedRevision: current.revision,
        providerId: targetId,
        secret: trimmedToken,
      });
    }
  }
}


