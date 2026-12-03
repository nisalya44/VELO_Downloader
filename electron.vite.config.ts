import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/postcss'
import type { Plugin } from 'vite'

function veloCsp(): Plugin {
  let serving = false
  return {
    name: 'velo-csp',
    configResolved(config) {
      serving = config.command === 'serve'
    },
    transformIndexHtml(html) {
      const script = serving ? "'self' 'unsafe-inline'" : "'self'"
      const connect = serving
        ? "'self' ws://localhost:* ws://127.0.0.1:* http://localhost:* http://127.0.0.1:*"
        : "'self'"
      return html.replace('__CSP_SCRIPT__', script).replace('__CSP_CONNECT__', connect)
    }
  }
}

export default defineConfig({
  main: {
    resolve: { alias: { '@shared': resolve('src/shared') } }
  },
  preload: {
    resolve: { alias: { '@shared': resolve('src/shared') } }
  },
  renderer: {
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src'),
        '@shared': resolve('src/shared')
      }
    },
    css: { postcss: { plugins: [tailwindcss()] } },
    plugins: [react(), veloCsp()]
  }
})