import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { sharedHeaders, pageHeaders, studioHeaders } from './scripts/headers'
import { edition, invite } from './scripts/edition.mjs'
import { licenseNotices } from './scripts/notices.mjs'

export default defineConfig({
  define: { __MODIFF_INVITE__: JSON.stringify(invite) },
  resolve: { alias: { 'onnxruntime-web/webgpu': 'onnxruntime-web/wasm' } },
  // These packages are imported only by workers. Discovering either during
  // the first Run would make Vite reload the page in the middle of inference.
  optimizeDeps: {
    entries: ['index.html'],
    include: ['@huggingface/transformers', '@huggingface/diffusers'],
  },
  plugins: [
    react(),
    {
      name: 'modiff-website',
      transformIndexHtml() {
        return [{ tag: 'meta', attrs: { name: 'modiff-edition', content: edition }, injectTo: 'head' }]
      },
      configureServer(server) {
        // Vite's development server serves literal public files. Otherwise
        // /studio/ falls through to the SPA and embeds another host page.
        const notices = licenseNotices(invite)
        server.middlewares.use((req, res, next) => {
          if (req.method !== 'GET' && req.method !== 'HEAD') return next()
          const url = req.url || ''
          const path = url.split('?')[0]
          if (path === '/notices.txt') {
            res.writeHead(200, { ...sharedHeaders, 'Content-Type': 'text/plain; charset=utf-8' })
            return res.end(notices)
          }
          if (path === '/studio' || path === '/studio/') {
            req.url = '/studio/index.html' + url.slice(path.length)
          }
          if (req.url?.startsWith('/studio/')) {
            for (const [name, value] of Object.entries(studioHeaders)) res.setHeader(name, value)
          }
          next()
        })
      },
      configurePreviewServer(server) {
        server.middlewares.use((req, res, next) => {
          const headers = req.url?.startsWith('/studio/') ? studioHeaders : pageHeaders
          for (const [name, value] of Object.entries(headers)) res.setHeader(name, value)
          next()
        })
      },
    },
  ],
  server: {
    host: '127.0.0.1',
    watch: { ignored: ['**/output/**', '**/.studio-build/**'] },
    headers: sharedHeaders,
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.studio-build/**', '**/output/**'] },
  },
  preview: { host: '127.0.0.1' },
  build: { target: 'es2022' },
  worker: { format: 'es' },
})
