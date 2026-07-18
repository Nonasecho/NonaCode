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
});
