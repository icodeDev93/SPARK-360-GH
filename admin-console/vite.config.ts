import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: rootDir,
  envDir: '..',
  plugins: [react()],
  build: {
    outDir: 'out',
    sourcemap: false,
    chunkSizeWarningLimit: 700,
  },
  resolve: {
    alias: {
      '@': resolve(rootDir, './src'),
    },
    // Components shared from the main app (../src) must use the admin console's own React,
    // or there are two copies of React and hooks fail.
    dedupe: ['react', 'react-dom'],
  },
  server: {
    host: '127.0.0.1',
    port: 3010,
  },
});
