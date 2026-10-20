/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In the browser (dev/e2e) STRATZ is reached through this proxy, which adds the
// User-Agent STRATZ requires; inside Tauri the http plugin sets it directly.
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  build: {
    outDir: 'build/web',
    emptyOutDir: true,
    target: 'es2022',
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/proxy/stratz': {
        target: 'https://api.stratz.com',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/proxy\/stratz/, ''),
        headers: { 'User-Agent': 'STRATZ_API' },
      },
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    coverage: {
      provider: 'v8',
      include: ['src/engine/**', 'src/data/**'],
      exclude: ['src/data/static/**'],
    },
  },
});
