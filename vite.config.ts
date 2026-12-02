import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

// base: relative so the build works under a GitHub Pages sub-path.
export default defineConfig({
  base: './',
  plugins: [
    VitePWA({
      // Plain registration script: a new version installs in the background and is
      // used on the next launch. The page never reloads by itself (it could be
      // mid-countdown).
      registerType: 'autoUpdate',
      injectRegister: 'script',
      includeManifestIcons: false, // already precached by globPatterns
      manifest: {
        id: './',
        name: 'Zeitmaschine',
        short_name: 'Zeitmaschine',
        description: 'A dead-simple flip-board timer.',
        start_url: './',
        scope: './',
        display: 'standalone',
        orientation: 'any',
        background_color: '#0F1C2E',
        theme_color: '#0F1C2E',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{html,js,css,woff2,png,txt}'],
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
        skipWaiting: true,
        clientsClaim: true,
      },
    }),
  ],
});
