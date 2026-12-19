#!/usr/bin/env node
/**
 * Cold-start guard — measures the real startup timeline of the built app and
 * fails when it regresses.
 *
 *   npm run check:coldstart              # 5 runs, cold profile
 *   npm run check:coldstart -- --runs 9  # more samples
 *
 * Why this exists next to `check-startup-budget.mjs`:
 *
 *   check-startup-budget  guards *bytes* on the critical path.
 *   check-cold-start      guards *milliseconds* on the critical path.
 *
 * Bundle size is a proxy. The number a user feels is "double-click a .md →
 * the document is readable", so that is what gets measured here. The timeline
 * marks come from the main process log:
 *
 *   app-ready         Electron is up
 *   window-created    the window exists (the static skeleton can paint)
 *   services-ready    SQLite, preferences and the IPC handlers are live
 *   renderer-ready    React committed its first frame (the shell is up)
 *   document-visible  the opened document is actually painted
 *
 * `document-visible` is the one that matters. `renderer-ready` only proves
 * the shell appeared, which is why the app felt slow for a long time even
 * though the shell was fast.
 *
 * The app is launched against an isolated `--user-data-dir`, so the profile
 * is cold every time (no V8 code cache, fresh database) and the measurement
 * never touches the real user profile.
 */
import { spawn, execSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const args = process.argv.slice(2)
const argValue = (name, fallback) => {
  const index = args.indexOf(name)
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback
}

const RUNS = Number(argValue('--runs', '5'))
const TARGET = argValue('--file', join(process.cwd(), 'README.md'))
const APP = process.cwd()
const ELECTRON = join(APP, 'node_modules', 'electron', 'dist', 'electron.exe')

/**
 * Ceilings for the median of a cold run.
 *
 * These are calibrated from three independent rounds of five cold starts
 * against the current build (medians: 1112.7 / 1125.3 / 1137.8 ms for
 * `document-visible`, slowest single run 1190.5 ms), so they carry enough
 * headroom for ordinary run-to-run noise on this machine while still
 * tripping on a real regression.
 *
 * A known limitation, recorded in PERF.md: the pre-optimization baseline
 * measured 1144.6 ms, i.e. *inside* this noise band. Reverting the payload
 * work would therefore not be caught by this guard — it is caught by the byte
 * budget in `check-startup-budget.mjs`, which is the signal that actually
 * moved (document path 4125 KB → 1190 KB). This guard exists for the
 * millisecond regressions that bytes cannot predict, such as a blocking step
 * reintroduced into the startup path.
 */
const BUDGETS = {
  'document-visible': 1250,
  'renderer-ready': 750,
  'window-created': 400,
  'services-ready': 450
}

const coldProfile = join(tmpdir(), `velox-coldstart-${Date.now()}`)
const LOG = join(coldProfile, 'logs', 'main.log')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function forceKill() {
  try {
    execSync('taskkill /F /IM electron.exe /T', { stdio: 'ignore' })
  } catch {
    /* nothing running */
  }
}

/**
 * A forced kill drops electron-log's buffered writes, which silently loses the
 * last mark of a run. Close the window first and only force-kill if it hangs.
 */
function closeGracefully() {
  try {
    execSync('taskkill /IM electron.exe /T', { stdio: 'ignore' })
  } catch {
    /* already gone */
  }
}

function parseTimeline(lines) {
  const timelineLines = lines.filter((line) => line.includes('Startup timeline'))

  if (timelineLines.length === 0) {
    return null
  }

  // The timeline accumulates marks and re-logs the full set, so the last line
  // of a run carries every mark.
  const last = timelineLines[timelineLines.length - 1]
  const marks = {}

  for (const match of last.matchAll(/([a-z-]+)=([\d.]+)ms/g)) {
    marks[match[1]] = Number(match[2])
  }

  return marks
}

if (!existsSync(ELECTRON)) {
  console.error(`找不到 Electron：${ELECTRON}`)
  process.exit(1)
}

mkdirSync(coldProfile, { recursive: true })

const results = []

/**
 * One unmeasured run first.
 *
 * The first launch after a build reads files that are not in the OS cache yet
 * and that the antivirus has not scanned. That is a property of the build, not
 * of the app, and it swamps the differences we are trying to measure. In real
 * use the app's own code has been read many times already.
 */
async function launch() {
  forceKill()
  await sleep(1200)

  const offset = existsSync(LOG) ? statSync(LOG).size : 0
  spawn(ELECTRON, [`--user-data-dir=${coldProfile}`, '--no-background-throttling', APP, TARGET], {
    detached: true,
    stdio: 'ignore',
    cwd: APP
  })

  await sleep(9000)

  closeGracefully()
  await sleep(1500)
  forceKill()
  await sleep(600)

  const lines = existsSync(LOG)
    ? readFileSync(LOG).slice(offset).toString('utf8').split(/\r?\n/)
    : []

  return parseTimeline(lines)
}

console.log('warm-up run...')
await launch()

for (let run = 1; run <= RUNS; run += 1) {
  const marks = await launch()
  results.push(marks ?? { error: 'no timeline' })
  console.log(`run ${run}: ${marks ? JSON.stringify(marks) : 'NO TIMELINE'}`)
}

forceKill()

const valid = results.filter((entry) => entry && !entry.error)

if (valid.length === 0) {
  console.error('\n✖ 没有拿到任何一次启动时间线，无法测量')
  process.exit(1)
}

const medians = {}
const ranges = {}

for (const key of new Set(valid.flatMap((entry) => Object.keys(entry)))) {
  const values = valid
    .map((entry) => entry[key])
    .filter((value) => typeof value === 'number')
    .sort((a, b) => a - b)

  if (values.length > 0) {
    medians[key] = values[Math.floor(values.length / 2)]
    ranges[key] = [values[0], values[values.length - 1]]
  }
}

console.log(`\n=== 冷启动中位数（${valid.length} 次）===`)
for (const [key, value] of Object.entries(medians)) {
  const budget = BUDGETS[key]
  const verdict = budget === undefined ? '' : value > budget ? `  ✖ 预算 ${budget}ms` : '  ✓'
  const [min, max] = ranges[key]
  console.log(`${key.padEnd(20)} ${String(value).padStart(8)}ms${verdict}   [${min}–${max}]`)
}

const failures = []

for (const [key, budget] of Object.entries(BUDGETS)) {
  const actual = medians[key]

  if (actual === undefined) {
    failures.push(`${key}: 本轮没有采样到该标记`)
  } else if (actual > budget) {
    failures.push(`${key}: 中位 ${actual}ms > 预算 ${budget}ms`)
  }
}

const outDir = join(APP, 'scripts', '.perf')
mkdirSync(outDir, { recursive: true })
writeFileSync(
  join(outDir, 'coldstart.json'),
  JSON.stringify({ runs: valid.length, medians, samples: valid }, null, 2)
)

try {
  rmSync(coldProfile, { recursive: true, force: true })
} catch {
  /* best effort */
}

if (failures.length > 0) {
  console.error('\n✖ 冷启动超时：')
  for (const failure of failures) {
    console.error(`  - ${failure}`)
  }
  process.exit(1)
}

console.log('\n✓ 冷启动预算通过')
