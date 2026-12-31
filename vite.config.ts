import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { DEV_SERVER_HOST, DEV_SERVER_PORT } from './src/app/runtimeConfig';

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    host: DEV_SERVER_HOST,
    port: DEV_SERVER_PORT,
    strictPort: true,
    watch: {
      ignored: ['**/src-tauri/**'],
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('resources/model-protocol-catalog/')) {
            return 'catalog-data';
          }
          if (id.includes('/src/i18n/messages/')) {
            return 'i18n-data';
          }
          if (
            id.includes('/src/domain/') ||
            id.includes('/src/contracts/') ||
            (id.includes('/src/shared/') && !id.includes('/src/shared/markdown/'))
          ) {
            return 'domain-core';
          }
          if (id.includes('/src/mocks/') || id.includes('/src/services/Mock')) {
            return 'mocks-bundle';
          }
          if (
            id.includes('/src/adapters/tauri/') ||
            id.includes('/src/services/Tauri') ||
            id.includes('/src/platform/tauri/') ||
            id.includes('@tauri-apps/')
          ) {
            return 'tauri-bridge';
          }
          if (
            id.includes('/src/features/provider-settings/') ||
            id.includes('/src/features/mcp/') ||
            id.includes('/src/features/memory/') ||
            id.includes('/src/features/skills/') ||
            id.includes('/src/features/system-tools/') ||
            id.includes('/src/features/app-settings/') ||
            id.includes('/src/features/agent-settings/') ||
            id.includes('/src/features/stage-workflow/') ||
            id.includes('/src/features/cron/') ||
            id.includes('/src/features/git/') ||
            id.includes('/src/features/files/') ||
            id.includes('/src/features/terminal-jobs/')
          ) {
            return 'workbench-features';
          }
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('react-dom') || id.includes('/react/') || id.includes('scheduler')) {
            return 'react-vendor';
          }
          if (id.includes('lucide-react')) {
            return 'icons-vendor';
          }
          if (
            id.includes('react-markdown') ||
            id.includes('remark-') ||
            id.includes('rehype-') ||
            id.includes('katex') ||
            id.includes('unified') ||
            id.includes('mdast') ||
            id.includes('hast') ||
            id.includes('micromark') ||
            id.includes('unist') ||
            id.includes('vfile')
          ) {
            return 'markdown-vendor';
          }
          return undefined;
        },
      },
    },
  },
});
