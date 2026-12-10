import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const target = 'http://127.0.0.1:8080';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': { target, changeOrigin: false },
      '/auth': { target, changeOrigin: false },
      '/dev': { target, changeOrigin: false },
      '/healthz': { target, changeOrigin: false },
      '/media': { target, changeOrigin: false },
    },
  },
  build: {
    outDir: 'dist',
  },
});
