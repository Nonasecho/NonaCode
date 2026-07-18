/**
 * 应用运行时配置
 *
 * 决定数据源实现：Mock（浏览器开发/测试）或 Tauri（桌面生产）
 */

export type DataSource = 'mock' | 'tauri';

/**
 * Dev server 配置常量
 *
 * 前端 dev server 和 Tauri dev URL 的单一真源。
 * vite.config.ts 从此导入；package.json dev 脚本不再嵌入 host/port。
 */
export const DEV_SERVER_HOST = '0.0.0.0';
export const DEV_SERVER_PORT = 1420;
export const DEV_SERVER_URL = `http://localhost:${DEV_SERVER_PORT}`;

export interface RuntimeConfig {
  /**
   * 数据源选择
   * - 'mock': 浏览器内存 Mock 实现
   * - 'tauri': Tauri IPC 真实后端
   */
  dataSource: DataSource;

  /**
   * 功能开关（按 feature 粒度）
   */
  features: {
    workspace: DataSource;
    pipeline: DataSource;
    health: DataSource;
  };

  /**
   * 平台交互端口来源
   */
  platform: DataSource;
}

/**
 * 检测当前运行环境是否支持 Tauri
 */
export function isTauriAvailable(): boolean {
  return typeof window !== 'undefined' && '__TAURI__' in window;
}

/**
 * 创建默认运行时配置
 *
 * 策略：
 * - Tauri 环境下默认使用 'tauri' 数据源
 * - 浏览器环境下默认使用 'mock' 数据源
 * - 支持显式覆盖（用于测试或开发）
 */
export function createDefaultRuntimeConfig(overrides?: Partial<RuntimeConfig>): RuntimeConfig {
  const defaultSource: DataSource = isTauriAvailable() ? 'tauri' : 'mock';
  const effectiveSource = overrides?.dataSource ?? defaultSource;
  const platformSource = overrides?.platform ?? effectiveSource;

  return {
    dataSource: effectiveSource,
    features: {
      workspace: overrides?.features?.workspace ?? effectiveSource,
      pipeline: overrides?.features?.pipeline ?? effectiveSource,
      health: overrides?.features?.health ?? effectiveSource,
    },
    platform: platformSource,
  };
}
