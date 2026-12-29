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

export function buildCliBaseUrl(defaultBaseUrl: string, customExecutablePath: string): string {
  const trimmed = customExecutablePath.trim();
  if (!trimmed) return defaultBaseUrl;
  return `${defaultBaseUrl}?bin=${encodeURIComponent(trimmed)}`;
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

export async function applyCliAgentSetup(
  service: ProviderModelSettingsService,
  spec: CliAgentCardSpec,
  customBin: string,
  makeDefault: boolean,
): Promise<void> {
  let current = await service.loadSettings();
  const targetBaseUrl = buildCliBaseUrl(spec.defaultBaseUrl, customBin);

  let provider = current.providers.find(
    (p) => p.id === spec.providerId || p.models.some((m) => m.protocol === spec.protocol),
  );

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
