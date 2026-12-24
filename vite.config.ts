import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import pkg from './package.json';

// Relative base so the build works on GitHub Pages (any repo name) and from a local file.
export default defineConfig({
  plugins: [react()],
  base: './',
  define: { __APP_VERSION__: JSON.stringify(pkg.version), __BUILT_AT__: JSON.stringify(new Date().toISOString()) },
  build: {
    // Sounds stay files of their own: they load when a game opens, not with the page.
    assetsInlineLimit: (file) => (file.endsWith('.mp3') ? false : undefined),
    rollupOptions: {
      output: {
        // React changes far less often than the app: a player's browser keeps it between updates.
        manualChunks: (id) => (/node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id) ? 'react' : undefined),
      },
    },
  },
  // Workers are all started as modules; the Sortie one loads the Void Echoes book on its own, which the default can't split off.
  worker: { format: 'es' },
  test: { setupFiles: ['./src/testSetup.ts'] },
});
