/**
 * Reports "a document is actually on screen" back to the main process.
 *
 * `renderer-ready` only proves the shell painted. The wait a user feels when
 * double-clicking a .md file is the gap between the shell and the document, so
 * that gap needs its own mark — otherwise every startup optimisation is
 * measured against the wrong number.
 */
const reportedPaths = new Set<string>()

export function markDocumentVisible(path?: string): void {
  const key = path ?? ''

  if (reportedPaths.has(key)) {
    return
  }

  reportedPaths.add(key)

  let settled = false

  const settle = (): void => {
    if (settled) {
      return
    }

    settled = true
    void window.api.app.reportDocumentVisible(path)
  }

  // Chromium throttles requestAnimationFrame while a window is occluded, so a
  // frame callback alone is not a reliable "the content is on screen" signal.
  // First of (frame, 400 ms) wins, exactly once — the same pattern the boot
  // skeleton in main.tsx uses.
  window.requestAnimationFrame(settle)
  window.setTimeout(settle, 400)
}
