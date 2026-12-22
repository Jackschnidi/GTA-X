import { defineConfig } from 'vite';

// Relative Basis, damit der Build auf jeder statischen Hosting-URL laeuft
// (z. B. GitHub Pages im Unterpfad).
export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 3000,
  },
  server: {
    host: '0.0.0.0',
    port: 3000,
  },
  preview: {
    host: '0.0.0.0',
    port: 4173,
  },
});
