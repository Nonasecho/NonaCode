import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    exclude: ['**/node_modules/**', '**/.claude/**', '**/dist/**', '**/src-tauri/**'],
    clearMocks: true,
    mockReset: true,
    restoreMocks: true,
    maxWorkers: 2,
  },
});
