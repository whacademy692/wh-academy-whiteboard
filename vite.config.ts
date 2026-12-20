import { defineConfig } from 'vite'

// The board is deployed as a folder (board/) inside the admin site, so every
// asset URL must be relative to that folder, never to the domain root.
export default defineConfig({
  base: './',
  build: {
    outDir: 'dist/board',
    emptyOutDir: true,
    target: 'es2022',
    chunkSizeWarningLimit: 600,
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
})
