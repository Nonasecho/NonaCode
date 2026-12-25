/**
 * Well-known provider quick-start presets (domain catalog, React-free).
 * The settings UI renders these as one-click templates that prefill the
 * Provider form; every value stays user-editable before it is saved.
 */
import type { ModelProtocol } from './providerModelSettings';

export interface PresetSuggestedModel {
  id: string;
  label: string;
  protocol: ModelProtocol;
}

export interface ProviderQuickPreset {
  key: string;
  labelKey: string;
  displayName: string;
  baseUrl: string;
  defaultModelId: string;
  defaultProtocol: ModelProtocol;
  suggestedModels: readonly PresetSuggestedModel[];
}

export const PROVIDER_QUICK_PRESETS: readonly ProviderQuickPreset[] = [
  {
    key: 'deepseek',
    labelKey: 'settings.providers.presets.deepseek',
    displayName: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModelId: 'deepseek-chat',
    defaultProtocol: 'openai-completions',
    suggestedModels: [
      { id: 'deepseek-chat', label: 'DeepSeek V3 (deepseek-chat)', protocol: 'openai-completions' },
      { id: 'deepseek-reasoner', label: 'DeepSeek R1 (deepseek-reasoner)', protocol: 'openai-completions' },
    ],
  },
  {
    key: 'openai',
    labelKey: 'settings.providers.presets.openai',
    displayName: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    defaultModelId: 'gpt-4.1',
    defaultProtocol: 'openai-completions',
    suggestedModels: [
      { id: 'gpt-4.1', label: 'GPT-4.1', protocol: 'openai-completions' },
      { id: 'gpt-4.1-mini', label: 'GPT-4.1 Mini', protocol: 'openai-completions' },
      { id: 'gpt-5', label: 'GPT-5', protocol: 'openai-responses' },
      { id: 'o4-mini', label: 'o4-mini', protocol: 'openai-responses' },
    ],
  },
  {
    key: 'anthropic',
    labelKey: 'settings.providers.presets.anthropic',
    displayName: 'Anthropic',
    baseUrl: 'https://api.anthropic.com',
    defaultModelId: 'claude-sonnet-4-5',
    defaultProtocol: 'anthropic-messages',
    suggestedModels: [
      { id: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5', protocol: 'anthropic-messages' },
      { id: 'claude-3-7-sonnet-latest', label: 'Claude 3.7 Sonnet', protocol: 'anthropic-messages' },
      { id: 'claude-3-5-haiku-latest', label: 'Claude 3.5 Haiku', protocol: 'anthropic-messages' },
    ],
  },
  {
    key: 'siliconflow',
    labelKey: 'settings.providers.presets.siliconflow',
    displayName: 'SiliconFlow',
    baseUrl: 'https://api.siliconflow.cn/v1',
    defaultModelId: 'deepseek-ai/DeepSeek-V3',
    defaultProtocol: 'openai-completions',
    suggestedModels: [
      { id: 'deepseek-ai/DeepSeek-V3', label: 'DeepSeek V3', protocol: 'openai-completions' },
      { id: 'deepseek-ai/DeepSeek-R1', label: 'DeepSeek R1', protocol: 'openai-completions' },
      { id: 'Qwen/Qwen2.5-Coder-32B-Instruct', label: 'Qwen2.5 Coder 32B', protocol: 'openai-completions' },
    ],
  },
  {
    key: 'openrouter',
    labelKey: 'settings.providers.presets.openrouter',
    displayName: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModelId: 'anthropic/claude-sonnet-4.5',
    defaultProtocol: 'openai-completions',
    suggestedModels: [
      { id: 'anthropic/claude-sonnet-4.5', label: 'Claude Sonnet 4.5', protocol: 'openai-completions' },
      { id: 'openai/gpt-4.1', label: 'GPT-4.1', protocol: 'openai-completions' },
      { id: 'deepseek/deepseek-chat-v3-0324', label: 'DeepSeek V3', protocol: 'openai-completions' },
    ],
  },
  {
    key: 'moonshot',
    labelKey: 'settings.providers.presets.moonshot',
    displayName: 'Moonshot Kimi',
    baseUrl: 'https://api.moonshot.cn/v1',
    defaultModelId: 'kimi-k2-0711-preview',
    defaultProtocol: 'openai-completions',
    suggestedModels: [
      { id: 'kimi-k2-0711-preview', label: 'Kimi K2', protocol: 'openai-completions' },
      { id: 'moonshot-v1-128k', label: 'Moonshot v1 128K', protocol: 'openai-completions' },
    ],
  },
  {
    key: 'zhipu',
    labelKey: 'settings.providers.presets.zhipu',
    displayName: 'Zhipu GLM',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModelId: 'glm-4.5',
    defaultProtocol: 'openai-completions',
    suggestedModels: [
      { id: 'glm-4.5', label: 'GLM-4.5', protocol: 'openai-completions' },
      { id: 'glm-4-plus', label: 'GLM-4-Plus', protocol: 'openai-completions' },
      { id: 'glm-4-flash', label: 'GLM-4-Flash', protocol: 'openai-completions' },
    ],
  },
  {
    key: 'relay',
    labelKey: 'settings.providers.presets.relay',
    displayName: 'Custom Relay',
    baseUrl: '',
    defaultModelId: '',
    defaultProtocol: 'openai-completions',
    suggestedModels: [
      { id: 'gpt-4.1', label: 'gpt-4.1', protocol: 'openai-completions' },
      { id: 'claude-sonnet-4-5', label: 'claude-sonnet-4-5', protocol: 'openai-completions' },
      { id: 'deepseek-chat', label: 'deepseek-chat', protocol: 'openai-completions' },
    ],
  },
];
