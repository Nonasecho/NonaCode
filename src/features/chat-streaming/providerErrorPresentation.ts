import type { Translate } from '../../i18n';

export interface ProviderErrorDiagnosis {
  summary: string;
  detail: string | null;
  needsSettingsAction: boolean;
}

function extractRawMessage(cause: unknown): string {
  if (typeof cause === 'string') {
    return cause.trim();
  }
  if (cause && typeof cause === 'object' && 'message' in cause && typeof (cause as { message: unknown }).message === 'string') {
    return (cause as { message: string }).message.trim();
  }
  return '';
}

export function describeProviderError(
  rawError: string | null | undefined,
  t: Translate,
): ProviderErrorDiagnosis | null {
  const raw = rawError?.trim() ?? '';
  if (!raw) {
    return null;
  }
  const lower = raw.toLowerCase();

  if (lower.includes('credential is not configured')) {
    return {
      summary: t('chat.error.diag.missingApiKey'),
      detail: raw,
      needsSettingsAction: true,
    };
  }
  if (
    lower.includes('model is not available') ||
    lower.includes('default model is not configured') ||
    lower.includes('default model is disabled')
  ) {
    return {
      summary: t('chat.error.diag.modelUnavailable'),
      detail: raw,
      needsSettingsAction: true,
    };
  }
  if (
    lower.includes('insufficient_quota') ||
    lower.includes('insufficient_user_quota') ||
    lower.includes('billing')
  ) {
    return {
      summary: t('chat.error.diag.insufficientQuota'),
      detail: raw,
      needsSettingsAction: true,
    };
  }
  if (
    lower.includes('invalid_api_key') ||
    lower.includes('authentication_error') ||
    lower.includes('http status 401') ||
    lower.includes('http status 403')
  ) {
    return {
      summary: t('chat.error.diag.invalidApiKey'),
      detail: raw,
      needsSettingsAction: true,
    };
  }
  if (lower.includes('model_not_found')) {
    return {
      summary: t('chat.error.diag.modelNotFound'),
      detail: raw,
      needsSettingsAction: true,
    };
  }
  if (lower.includes('http status 404')) {
    return {
      summary: t('chat.error.diag.endpointNotFound'),
      detail: raw,
      needsSettingsAction: true,
    };
  }
  if (lower.includes('context_length_exceeded')) {
    return {
      summary: t('chat.error.diag.contextTooLong'),
      detail: raw,
      needsSettingsAction: false,
    };
  }
  if (lower.includes('rate_limit') || lower.includes('http status 429')) {
    return {
      summary: t('chat.error.diag.rateLimited'),
      detail: raw,
      needsSettingsAction: false,
    };
  }
  if (lower.includes('http status 400') || lower.includes('http status 422')) {
    return {
      summary: t('chat.error.diag.badRequest'),
      detail: raw,
      needsSettingsAction: true,
    };
  }
  if (lower.includes('(connect)')) {
    return {
      summary: t('chat.error.diag.connectFailed'),
      detail: raw,
      needsSettingsAction: true,
    };
  }
  if (lower.includes('(timeout)') || lower.includes('idle timed out')) {
    return {
      summary: t('chat.error.diag.timeout'),
      detail: raw,
      needsSettingsAction: false,
    };
  }
  if (
    lower.includes('http status 500') ||
    lower.includes('http status 502') ||
    lower.includes('http status 503') ||
    lower.includes('http status 504')
  ) {
    return {
      summary: t('chat.error.diag.serverError'),
      detail: raw,
      needsSettingsAction: false,
    };
  }

  return {
    summary: raw,
    detail: null,
    needsSettingsAction: false,
  };
}

export function formatRuntimeStartError(
  cause: unknown,
  t: Translate,
  fallbackKey: string,
): string {
  const raw = extractRawMessage(cause);
  const diagnosis = describeProviderError(raw, t);
  if (diagnosis && diagnosis.detail !== null) {
    return diagnosis.summary;
  }
  if (raw) {
    return t('chat.error.diag.withDetail', { prefix: t(fallbackKey), detail: raw });
  }
  return t(fallbackKey);
}
