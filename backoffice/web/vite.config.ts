// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'

const root = fileURLToPath(new URL('.', import.meta.url))

// The brand pack: a directory with backoffice.json (the names the page prints), backoffice.css
// (the --brand-* properties and the fonts) and logo.svg. BRAND_DIR picks it, absolute or
// relative to this directory; the default is the Linux Lab pack. The sources import it as @brand.
const brandDir = resolve(root, process.env.BRAND_DIR || 'src/brand')

// index.html takes its title from the pack.
function brandPack(dir: string): Plugin {
  const file = resolve(dir, 'backoffice.json')
  const escape = (s: string) => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!)
  return {
    name: 'brand-pack',
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        const pack = JSON.parse(readFileSync(file, 'utf8'))
        for (const k of ['product', 'title', 'pageTitle', 'homeLabel'])
          if (typeof pack[k] !== 'string' || !pack[k]) throw new Error(`${file}: "${k}" must be a text`)
        return html.replace('%BRAND_TITLE%', () => escape(pack.title))
      },
    },
  }
}

// `vite` (dev) proxies /api to a local backend: UI_ADDR=:8080 go run . with a header-injecting proxy, or a real one.
export default defineConfig({
  plugins: [vue(), brandPack(brandDir)],
  resolve: { alias: { '@brand': brandDir } },
  server: {
    proxy: { '/api': process.env.BACKEND ?? 'http://localhost:8080' },
    fs: { allow: [root, brandDir] }, // the pack may be outside this directory
  },
  build: { outDir: 'dist', emptyOutDir: true },
})
