import { resolve } from 'path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

/**
 * electron-vite defaults every build to `minify: false`, so the app was
 * shipped as unminified source — React DOM alone was 540 KB of it, and the
 * renderer entry chunk 691 KB. Parsing that on every cold start is pure cost.
 *
 * Release builds are minified; the dev server keeps readable output so stack
 * traces stay useful while working.
 *
 * The main process stays unminified on purpose: it is only ~106 KB, and
 * `main.log` is where production failures get diagnosed — mangled stack
 * traces there would cost more than the few milliseconds of parsing.
 */
const isProduction = process.env.NODE_ENV === 'production'

export default defineConfig({
  main: {},
  preload: {
    build: {
      minify: isProduction
    }
  },
  renderer: {
    resolve: {
      alias: [
        {
          find: '@renderer',
          replacement: resolve('src/renderer/src')
        },
        {
          /**
           * KaTeX ships two builds and the package's `exports` map hands each
           * importer a different one: ESM importers get `dist/katex.mjs`,
           * CommonJS importers get `dist/katex.js`. `markdown-it-texmath` is
           * CommonJS, so both builds ended up in the bundle — ~585 KB of the
           * editor path was a second copy of the same library. Pinning every
           * importer to one build keeps a single copy.
           *
           * The exact-match regex is deliberate: a plain `katex` alias would
           * also swallow `katex/dist/katex.min.css`.
           */
          find: /^katex$/,
          replacement: resolve('node_modules/katex/dist/katex.js')
        }
      ]
    },
    plugins: [react()],
    build: {
      minify: isProduction,
      rollupOptions: {
        output: {
          /**
           * First paint must not wait for the editor stack. Only the shell
           * (React + local primitives + icons) belongs to the entry chunk;
           * everything else is split so it can arrive after the window is up.
           *
           * NOTE: this is a function on purpose. A static map with
           * `['@douyinfe/semi-ui']` would keep that package in the graph even
           * after every import was removed, dragging ~760 KB of CSS along.
           */
          manualChunks(id: string) {
            if (id.includes('node_modules')) {
              // Only group stable, always-together vendor code. Highlighting and
              // diagram grammars must stay split per language/diagram so they
              // keep loading on demand instead of one multi-megabyte bundle.
              if (id.includes('@douyinfe/semi-icons')) return 'icons'
              if (id.includes('codemirror') || id.includes('@lezer')) return 'cm'
              if (id.includes('prosemirror')) return 'pm'
            }

            return undefined
          }
        }
      }
    }
  }
})
