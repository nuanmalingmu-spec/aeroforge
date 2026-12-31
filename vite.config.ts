import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// AeroForge: relative base so the built app also works from file:// inside Electron.
export default defineConfig({
  base: './',
  plugins: [react()],
  server: { port: 5178, strictPort: false },
  build: {
    outDir: 'dist',
    chunkSizeWarningLimit: 2500,
  },
});
