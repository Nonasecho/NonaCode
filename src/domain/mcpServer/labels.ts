import { assertNever } from './foundation';
import { type McpServerConfiguredValueStatus, type McpServerDiagnosticSeverity, type McpServerHealthStatus, type McpServerLifecycleStatus, type McpServerLifecycleTone, type McpServerTransportKind } from './types';

/**
 * Display labels and tones for the unions. Pure functions, no dependencies beyond the vocabulary.
 *
 * Part of the split of the former 1 905-line `domain/mcpServer.ts`. The modules are
 * banded by the dependency order of the original declarations (the helper graph is
 * braided, so a cut by line ranges could not be acyclic); no symbol changed name or kind.
 */
export function mcpServerTransportKindLabel(kind: McpServerTransportKind): string {
  switch (kind) {
    case 'stdio':
      return '标准输入输出';
    case 'streamable-http':
      return 'Streamable HTTP';
    case 'sse':
      return 'Legacy SSE';
    default:
      return assertNever(kind);
  }
}

export function mcpServerLifecycleStatusLabel(status: McpServerLifecycleStatus): string {
  switch (status) {
    case 'disabled':
      return '已停用';
    case 'enabling':
      return '正在启用';
    case 'running':
      return '运行中';
    case 'disabling':
      return '正在停用';
    case 'restarting':
      return '正在重启';
    case 'error':
      return '错误';
    default:
      return assertNever(status);
  }
}

export function mcpServerLifecycleTone(status: McpServerLifecycleStatus): McpServerLifecycleTone {
  switch (status) {
    case 'running':
      return 'positive';
    case 'error':
      return 'danger';
    case 'enabling':
    case 'disabling':
    case 'restarting':
      return 'warning';
    case 'disabled':
      return 'neutral';
    default:
      return assertNever(status);
  }
}

export function mcpServerHealthStatusLabel(status: McpServerHealthStatus): string {
  switch (status) {
    case 'untested':
      return '未测试';
    case 'healthy':
      return '健康';
    case 'unhealthy':
      return '不健康';
    default:
      return assertNever(status);
  }
}

export function mcpServerConfiguredValueStatusLabel(status: McpServerConfiguredValueStatus): string {
  switch (status) {
    case 'configured':
      return '已配置';
    case 'needs-attention':
      return '需要处理';
    default:
      return assertNever(status);
  }
}

export function mcpServerDiagnosticSeverityLabel(severity: McpServerDiagnosticSeverity): string {
  switch (severity) {
    case 'pass':
      return '通过';
    case 'warning':
      return '警告';
    case 'fail':
      return '失败';
    default:
      return assertNever(severity);
  }
}
