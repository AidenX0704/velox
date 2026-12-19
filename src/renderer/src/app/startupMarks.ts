/**
 * Reports renderer-side milestones back to the main process.
 *
 * The main process owns the startup clock, so every mark it receives lands on
 * the same timeline as `app-ready` and `document-visible`. That makes it
 * possible to see where the wait actually is: the browser process, the entry
 * bundle, React's first commit, the IPC round trip, or the editor chunk.
 *
 * The marks are deliberately few and cheap — one IPC each, no payload.
 */
const reported = new Set<string>()

export function reportStartupMark(name: string): void {
  if (reported.has(name)) {
    return
  }

  reported.add(name)

  void window.api.app.reportStartupMark(name)
}
