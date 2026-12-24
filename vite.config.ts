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
          if (id.includes('/src/mocks/')) {
            return 'mocks-runtime';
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
