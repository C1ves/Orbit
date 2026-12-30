import { existsSync, readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { fileURLToPath } from 'node:url'
import { defineConfig, type ServerOptions } from 'vite'
import vue from '@vitejs/plugin-vue'

function developmentServer(): ServerOptions {
  // Match the API's --env-file-if-exists without exposing the root .env to Vite clients.
  const file = new URL('../../.env', import.meta.url)
  const env = existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {}
  function port(key: 'PORT' | 'WEB_PORT', fallback: number) {
    const value = Number((process.env[key] ?? env[key]) || fallback)
    if (!Number.isInteger(value) || value < 1 || value > 65535)
      throw Error(key + ' 必须是 1 到 65535 之间的整数')
    return value
  }
  const api = '127.0.0.1:' + port('PORT', 4310)
  // Keep the browser-facing host on both HTTP and WebSocket requests.
  // Vite's string shorthand would replace it with the API's internal port.
  const http = { target: 'http://' + api, changeOrigin: false }
  return {
    host: '127.0.0.1',
    // The monorepo also contains private local uploads. Serve only frontend inputs.
    fs: {
      allow: ['.', '../../packages/contracts', '../../node_modules'].map((dir) =>
        fileURLToPath(new URL(dir, import.meta.url)),
      ),
    },
    port: port('WEB_PORT', 5173),
    strictPort: true,
    proxy: {
      '^/(?:healthz|AGENT\\.md|SKILL\\.md|openapi\\.json)(?:\\?|$)': http,
      '/api': http,
      '/downloads/': http,
      '/collab': { target: 'ws://' + api, ws: true, changeOrigin: false },
    },
  }
}

export default defineConfig(({ command }) => ({
  plugins: [vue()],
  resolve: { dedupe: ['yjs', '@codemirror/state', '@codemirror/view'] },
  build: {
    reportCompressedSize: false,
    rolldownOptions: {
      // Avoid compiling the entire icon library for a few named imports.
      experimental: { lazyBarrel: true },
      output: {
        codeSplitting: {
          groups: [
            { name: 'markdown-language', priority: 5, test: /node_modules[\\/]@codemirror[\\/]lang-/ },
            {
              name: 'codemirror',
              test: /node_modules[\\/](?:@codemirror|crelt|style-mod|w3c-keyname)[\\/]/,
            },
          ],
        },
      },
    },
  },
  server: command === 'serve' ? developmentServer() : undefined,
}))
