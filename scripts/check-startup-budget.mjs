#!/usr/bin/env node
/**
 * Bundle budget guard — keeps the first-paint path and the path to a readable
 * document from creeping back up.
 * Run after `npm run build`:  node scripts/check-startup-budget.mjs
 *
 * Budgets are expressed in KB of *raw* (uncompressed) bytes, because that is
 * what the renderer has to parse. They are deliberately set ~10% above the
 * current measurements so normal feature work does not trip them, but a
 * regression of a whole library will.
 *
 * Two paths are budgeted, because they fail for different reasons:
 *
 *   首屏 (initial)   — entry + preloads + CSS. Gates the shell's first paint.
 *   文档路径 (document) — everything that must be parsed before the opened
 *     .md is readable: the entry, the editor chunk and its static
 *     dependencies. Gates the number the user actually feels.
 */
import { readFileSync, statSync } from 'node:fs'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

const RENDERER = 'out/renderer'
const BUDGETS = {
  initialJs: 320, // entry + preloaded chunks
  initialCss: 150,
  initialTotal: 450,
  documentPathJs: 1350, // entry + editor chunk + static deps, i.e. "open a .md"
  largestLazyChunk: 700,
  largestWorkerChunk: 800, // parsed off the UI thread, so it has its own ceiling // guards against a library being bundled whole
  totalDist: 10000
}

const kb = (bytes) => Math.round(bytes / 1024)
const failures = []
const rows = []

function sizeOf(file) {
  return statSync(file).size
}

const html = readFileSync(join(RENDERER, 'index.html'), 'utf8')
const entryScripts = [...html.matchAll(/<script[^>]+src="\.\/([^"]+)"/g)].map((m) => m[1])
const preloadScripts = [...html.matchAll(/rel="modulepreload"[^>]+href="\.\/([^"]+)"/g)].map(
  (m) => m[1]
)
const styles = [...html.matchAll(/rel="stylesheet"[^>]+href="\.\/([^"]+)"/g)].map((m) => m[1])

let initialJs = 0
for (const file of [...entryScripts, ...preloadScripts]) {
  const bytes = sizeOf(join(RENDERER, file))
  initialJs += bytes
  rows.push([`js  ${file}`, kb(bytes)])
}

let initialCss = 0
for (const file of styles) {
  const bytes = sizeOf(join(RENDERER, file))
  initialCss += bytes
  rows.push([`css ${file}`, kb(bytes)])
}

const initialTotal = initialJs + initialCss
rows.push(['—— initial total', kb(initialTotal)])

// gzip ratio is reported for context only; parsing cost tracks raw bytes.
const entryGzip = [...entryScripts, ...preloadScripts].reduce((sum, file) => {
  return sum + gzipSync(readFileSync(join(RENDERER, file))).length
}, 0)
rows.push(['—— entry gzip', kb(entryGzip)])

const assets = readdirSync(join(RENDERER, 'assets'))
const jsAssets = assets.filter((file) => file.endsWith('.js'))
const entryNames = new Set(
  [...entryScripts, ...preloadScripts].map((file) => file.split('/').pop())
)

// ── 文档路径 ────────────────────────────────────────────────────────────────
// 打开一个 .md 到可读,必须解析：入口 + 编辑器分块 + 编辑器分块的静态依赖。
// 这条路径才是用户感知的等待,所以单独预算、单独守卫。
function buildStaticGraph() {
  const graph = new Map()

  for (const file of jsAssets) {
    const source = readFileSync(join(RENDERER, 'assets', file), 'utf8')
    const dependencies = new Set()

    // Minified output writes `import{...}from"./x.js"` with no space after
    // `import`, so the pattern must not require whitespace there.
    for (const match of source.matchAll(
      /\b(?:import|export)\b[^;'"()]*?\bfrom\s*["']\.\/([^"']+\.js)["']/g
    )) {
      dependencies.add(match[1])
    }

    for (const match of source.matchAll(/\bimport\s*["']\.\/([^"']+\.js)["']/g)) {
      dependencies.add(match[1])
    }

    graph.set(file, dependencies)
  }

  return graph
}

function staticClosure(graph, roots) {
  const seen = new Set()
  const stack = [...roots]

  while (stack.length > 0) {
    const current = stack.pop()

    if (!current || seen.has(current)) {
      continue
    }

    seen.add(current)

    for (const dependency of graph.get(current) ?? []) {
      if (!seen.has(dependency)) {
        stack.push(dependency)
      }
    }
  }

  return seen
}

const staticGraph = buildStaticGraph()
const editorChunk = jsAssets.find((file) => file.startsWith('MarkdownEditor-'))

if (!editorChunk) {
  failures.push('找不到编辑器分块（MarkdownEditor-*），无法计算文档路径')
}

let documentPathBytes = 0
let documentPathMembers = []

if (editorChunk) {
  // The entry itself is part of the path, plus the editor chunk and
  // everything it statically pulls in.
  documentPathMembers = staticClosure(staticGraph, [editorChunk])
  documentPathBytes = [...documentPathMembers].reduce(
    (sum, file) => sum + sizeOf(join(RENDERER, 'assets', file)),
    0
  )
  documentPathMembers = [...documentPathMembers].sort(
    (a, b) => sizeOf(join(RENDERER, 'assets', b)) - sizeOf(join(RENDERER, 'assets', a))
  )

  rows.push([
    `js  ${editorChunk} (editor chunk)`,
    kb(sizeOf(join(RENDERER, 'assets', editorChunk)))
  ])

  // CodeMirror (~915 KB) belongs to source mode only. If it ever becomes a
  // static dependency of the editor chunk again, every opened document pays
  // for an editor it never uses.
  const codeMirrorInPath = [...documentPathMembers].some((file) => file.startsWith('cm-'))

  if (codeMirrorInPath) {
    failures.push('CodeMirror 出现在文档关键路径上：源码编辑器必须保持按需加载')
  }
}

rows.push(['—— document path total', kb(documentPathBytes)])

// Mermaid ships one chunk per diagram type, each already lazy. They are not
// part of the editor path, so they do not count against the library budget.
const diagramChunk = /diagram|mermaid|cytoscape|cynefin|dagre|katex|shiki-lang/i
const browserWorker = /\.worker-|worker-.*\.js$/
// A worker chunk is parsed off the UI thread; budget it separately.
const workerJs = jsAssets.filter((file) => browserWorker.test(file))
const lazyJs = jsAssets.filter(
  (file) => !entryNames.has(file) && !diagramChunk.test(file) && !browserWorker.test(file)
)
const largestLazy = lazyJs
  .map((file) => ({ file, bytes: sizeOf(join(RENDERER, 'assets', file)) }))
  .sort((a, b) => b.bytes - a.bytes)[0]

function directorySize(directory) {
  let total = 0

  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = join(directory, entry.name)
    total += entry.isDirectory() ? directorySize(full) : sizeOf(full)
  }

  return total
}

const totalDist = directorySize(RENDERER)

const largestWorker = workerJs
  .map((file) => ({ file, bytes: sizeOf(join(RENDERER, 'assets', file)) }))
  .sort((a, b) => b.bytes - a.bytes)[0]

if (largestWorker) {
  rows.push([`js  ${largestWorker.file} (worker, off-thread)`, kb(largestWorker.bytes)])
}

if (largestLazy) {
  rows.push([`js  ${largestLazy.file} (largest lazy chunk)`, kb(largestLazy.bytes)])
}

rows.push(['—— dist total', kb(totalDist)])

function check(label, actual, budget) {
  if (actual > budget) {
    failures.push(`${label}: ${actual} KB > 预算 ${budget} KB`)
  }
}

check('首屏 JS', kb(initialJs), BUDGETS.initialJs)
check('首屏 CSS', kb(initialCss), BUDGETS.initialCss)
check('首屏合计', kb(initialTotal), BUDGETS.initialTotal)
if (editorChunk) {
  check('文档关键路径 JS', kb(documentPathBytes), BUDGETS.documentPathJs)
}
if (largestWorker) {
  check('最大 worker chunk', kb(largestWorker.bytes), BUDGETS.largestWorkerChunk)
}

if (largestLazy) {
  check('最大懒加载 chunk', kb(largestLazy.bytes), BUDGETS.largestLazyChunk)
}
check('产物总量', kb(totalDist), BUDGETS.totalDist)

// Semi UI must never come back through a dependency chain.
const semiCss = assets.find((file) => /^semi-.*\.css$/.test(file))
if (semiCss) {
  failures.push(`检测到 Semi 样式表 ${semiCss}，依赖未清理干净`)
}

const width = Math.max(...rows.map(([label]) => label.length))
for (const [label, value] of rows) {
  console.log(`${label.padEnd(width)}  ${String(value).padStart(6)} KB`)
}

if (failures.length > 0) {
  console.error('\n✖ 启动预算超支：')
  for (const failure of failures) {
    console.error(`  - ${failure}`)
  }
  process.exit(1)
}

console.log('\n✓ 启动预算通过')
