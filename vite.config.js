import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import tailwindcss from '@tailwindcss/vite'
import { readFileSync } from 'node:fs'

// scripts/build-info.mjs writes this file first in `npm run build`; it is absent before the first build.
function readBuildInfo() {
  try {
    const text = readFileSync(new URL('./server/generated/build-info.js', import.meta.url), 'utf8')
    return JSON.parse(text.replace(/^export default /, ''))
  } catch {
    return null // slop-ok: no build yet (dev, tests): the client shows "unknown"
  }
}

// /privacy and /terms are static files (public/privacy.html, public/terms.html) so a plain GET carries the legal text; vercel.json
// rewrites them in production, and this does the same for `vite` and `vite preview`. The trailing-slash spellings (#853) open the same files.
const legalPages = {
  name: 'legal-pages',
  configureServer: (server) => { server.middlewares.use(legalRewrite) }, // a returned function would be a post hook
  configurePreviewServer: (server) => { server.middlewares.use(legalRewrite) }
}
const LEGAL_FILES = { '/privacy': '/privacy.html', '/privacy/': '/privacy.html', '/terms': '/terms.html', '/terms/': '/terms.html' }
function legalRewrite(req, _res, next) {
  const path = (req.url || '').split('?')[0]
  if (LEGAL_FILES[path]) req.url = LEGAL_FILES[path]
  next()
}

// The files that the service worker saves beside its own list, so that they still open after the next deploy (public/sw-keep-assets.js).
const laterFiles = {
  name: 'later-files',
  apply: 'build',
  generateBundle(_options, bundle) {
    const named = (start) => Object.keys(bundle).filter((file) => file.startsWith(`assets/${start}-`) && /\.(js|css)$/.test(file)).map((file) => `/${file}`)
    const files = { all: named('monitoringClients'), admin: named('AdminLayout') }
    this.emitFile({ type: 'asset', fileName: 'sw-later-files.js', source: `self.LATER_FILES = ${JSON.stringify(files)}\n` })
  }
}

export default defineConfig({
  define: { __BUILD_INFO__: JSON.stringify(readBuildInfo()) },
  // Public on purpose, like the repository: Sentry reads the maps from the site to show our code in an error, not the minified one.
  build: { sourcemap: true },
  plugins: [
    legalPages,
    laterFiles,
    react(),
    tailwindcss(),
    VitePWA({
      // One behaviour: a new service worker installs and takes over at once (skipWaiting + clientsClaim in
      // workbox below). A page opened after the deploy still shows the build the old worker cached; the new
      // worker takes control without a reload, so the next load gets the new build. An open tab never reloads
      // by itself: registerSW's controlling handler reloads in prompt mode unless onNeedReload is passed, and
      // src/main.jsx passes a no-op. The About page banner offers the reload.
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['favicon.ico', 'favicon-32.png', 'apple-touch-icon.png', 'app-icon.png'],
      manifest: {
        name: 'X Thread Draft Tool',
        short_name: 'Thread Draft',
        description: 'Compose, manage, and export Twitter/X threads with ease',
        theme_color: '#ffffff',
        background_color: '#ffffff',
        display: 'standalone',
        orientation: 'portrait',
        scope: '/',
        start_url: '/',
        icons: [
          {
            src: '/pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png'
          },
          {
            src: '/pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png'
          },
          {
            src: '/pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable'
          }
        ]
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
        // The admin chunk is the lazy import of pages/admin/AdminLayout (named AdminLayout-<hash>): never precached.
        // Nor the error and visit reports: a blocker that stops that file would stop the service worker from installing.
        // sw-keep-assets.js is part of the worker itself (importScripts below); it saves both, and the admin chunk only for the admin.
        globIgnores: ['**/assets/AdminLayout-*', '**/assets/monitoringClients-*', '**/sw-keep-assets.js', '**/sw-later-files.js'],
        importScripts: ['/sw-later-files.js', '/sw-keep-assets.js'],
        skipWaiting: true,
        clientsClaim: true,
        // Serverless API responses (drafts, auth, one-time share links) are always live.
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.pathname.startsWith('/api/'),
            handler: 'NetworkOnly'
          }
        ],
        // Without this, the service worker serves index.html for /api/auth/login and breaks sign-in
        // in an installed PWA.
        navigateFallbackDenylist: [/^\/api\//, /^\/llms\.txt$/, /^\/privacy\/?(\?|$)/, /^\/terms\/?(\?|$)/] // Workbox tests path + query string (with or without the trailing slash)
      }
    })
  ],
  server: {
    port: 5173,
    open: true,
    // With `npm run dev:api` running, the app talks to the local API on the same origin
    proxy: {
      '/api': 'http://127.0.0.1:8787'
    }
  }
})
