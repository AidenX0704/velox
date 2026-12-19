/**
 * Fence metadata and line-level parsing for the markdown preview code block.
 *
 * Two jobs live here:
 *
 *  1. Parse the fence *info string* that follows the language, e.g.
 *     ```ts title="src/app.ts" {2,5-7} diff
 *     The language is already separated by remark; what arrives here is the
 *     remainder, which remark-rehype's default handler throws away. The
 *     pipeline now carries it through as `data-code-meta`.
 *
 *  2. Split shiki's HTML into one string per source line. shiki (v4) already
 *     wraps every line in `<span class="line">`, so the split is a DOM read,
 *     not a re-implementation of the tokenizer. The preview needs per-line
 *     elements so it can paint diff rows, highlighted lines and line numbers.
 *
 * Nothing here touches the DOM at module scope: `DOMParser` is only used
 * inside `parseHighlightedCodeLines`, which the preview calls on the main
 * thread.
 */

export type CodeBlockVariant = 'code' | 'terminal' | 'diff'

export type CodeLineKind = 'normal' | 'add' | 'del' | 'hunk' | 'command'

export interface CodeFenceMeta {
  /** `title="src/app.ts"` → the file name shown in the header. */
  title?: string
  /** `{2,5-7}` → 1-based line numbers to highlight. */
  highlightedLines: number[]
  /** `diff` / `terminal` in the info string override the language guess. */
  variant?: CodeBlockVariant
  /** `no-line-numbers` → suppress the gutter even when the app asks for it. */
  hideLineNumbers: boolean
}

export interface ParsedCodeLines {
  /**
   * Inline style of shiki's `<pre>` — carries `--shiki-light` / `--shiki-dark`.
   * Kept as an object because React only accepts a style *mapping*.
   */
  style: Record<string, string>
  /** Inner HTML of each `<span class="line">`, one entry per source line. */
  lines: string[]
  /** False when the payload was plain text (no grammar, or DOMParser absent). */
  highlighted: boolean
}

const titlePattern = /\btitle\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s,]+))/i
const highlightPattern = /\{([\d\s,;+>-]*)\}/

/** Parses the free-form remainder of a fence info string. */
export function parseCodeFenceMeta(rawMeta?: string | null): CodeFenceMeta {
  const meta: CodeFenceMeta = {
    highlightedLines: [],
    hideLineNumbers: false
  }

  if (!rawMeta) {
    return meta
  }

  const source = rawMeta.trim()

  const titleMatch = titlePattern.exec(source)

  if (titleMatch) {
    const title = (titleMatch[1] ?? titleMatch[2] ?? titleMatch[3] ?? '').trim()

    if (title) {
      meta.title = title
    }
  }

  const highlightMatch = highlightPattern.exec(source)

  if (highlightMatch) {
    meta.highlightedLines = parseLineSpec(highlightMatch[1])
  }

  for (const token of source.split(/[\s,]+/)) {
    const keyword = token.toLowerCase()

    if (keyword === 'diff' || keyword === 'patch') {
      meta.variant = 'diff'
    } else if (keyword === 'terminal' || keyword === 'console' || keyword === 'shell') {
      meta.variant = 'terminal'
    } else if (keyword === 'no-line-numbers' || keyword === 'nolinenumbers') {
      meta.hideLineNumbers = true
    }
  }

  return meta
}

/**
 * `"1,3-5"` → `[1, 3, 4, 5]`. Out-of-range and malformed entries are dropped
 * rather than throwing — a typo in a fence must never break the preview.
 */
export function parseLineSpec(spec: string): number[] {
  const lines = new Set<number>()

  for (const part of spec.split(/[,;]/)) {
    const trimmed = part.trim()

    if (!trimmed) {
      continue
    }

    const range = /^(\d+)\s*-\s*(\d+)$/.exec(trimmed)

    if (range) {
      const start = Number(range[1])
      const end = Number(range[2])
      const low = Math.min(start, end)
      const high = Math.max(start, end)

      for (let line = low; line <= high; line += 1) {
        lines.add(line)
      }

      continue
    }

    const single = /^(\d+)$/.exec(trimmed)

    if (single) {
      const line = Number(single[1])

      if (line > 0) {
        lines.add(line)
      }
    }
  }

  return [...lines].sort((a, b) => a - b)
}

/**
 * Splits shiki's HTML into per-line payloads.
 *
 * The fallback path matters: an unknown language never reaches shiki, so the
 * preview still has to render something sane (escaped plain text).
 */
export function parseHighlightedCodeLines(html: string, code: string): ParsedCodeLines {
  const fallback = buildPlainLines(code)
  const parser = createParser()

  if (!parser) {
    return fallback
  }

  let document: Document

  try {
    document = parser.parseFromString(html, 'text/html')
  } catch {
    return fallback
  }

  const pre = document.querySelector('pre')
  const codeElement = document.querySelector('code')
  const lineNodes = codeElement
    ? Array.from(codeElement.querySelectorAll<HTMLElement>('span.line'))
    : []

  if (lineNodes.length === 0) {
    return fallback
  }

  const lines = lineNodes.map((node) => node.innerHTML)

  // A grammar may swallow or add a trailing line; the source is the truth.
  const sourceLines = code.split(/\r\n|\r|\n/)

  if (lines.length < sourceLines.length) {
    const missing = sourceLines.slice(lines.length)

    for (const line of missing) {
      lines.push(escapeHtml(line))
    }
  }

  return {
    style: parseInlineStyle(pre?.getAttribute('style') ?? ''),
    lines,
    highlighted: true
  }
}

/**
 * shiki writes its theme as inline custom properties. React needs a mapping,
 * so the declarations are split into pairs. Anything that is not a custom
 * property is dropped — the token colours are the only thing worth keeping.
 */
export function parseInlineStyle(style: string): Record<string, string> {
  const result: Record<string, string> = {}

  if (!style) {
    return result
  }

  for (const declaration of style.split(';')) {
    const separator = declaration.indexOf(':')

    if (separator < 1) {
      continue
    }

    const name = declaration.slice(0, separator).trim()
    const value = declaration.slice(separator + 1).trim()

    if (!name.startsWith('--') || !value) {
      continue
    }

    result[name] = value
  }

  return result
}

/**
 * 代码块变体判定：info string 里的关键词优先，其次按语言种类猜。
 * 只读预览与富编辑器共用这一份判定，保证同一份 Markdown 两处表现一致。
 */
export function resolveCodeBlockVariant(
  explicit: CodeBlockVariant | undefined,
  languageKind: string
): CodeBlockVariant {
  if (explicit) {
    return explicit
  }

  if (languageKind === 'terminal') {
    return 'terminal'
  }

  if (languageKind === 'diff') {
    return 'diff'
  }

  return 'code'
}

/** Classifies a raw source line for the diff and terminal variants. */
export function detectCodeLineKind(text: string, variant: CodeBlockVariant): CodeLineKind {
  if (variant === 'diff') {
    if (text.startsWith('@@')) {
      return 'hunk'
    }

    if (text.startsWith('+++') || text.startsWith('---')) {
      return 'normal'
    }

    if (text.startsWith('+')) {
      return 'add'
    }

    if (text.startsWith('-')) {
      return 'del'
    }

    return 'normal'
  }

  if (variant === 'terminal') {
    if (/^\s*[$>]\s?/.test(text)) {
      return 'command'
    }

    return 'normal'
  }

  return 'normal'
}

function createParser(): DOMParser | null {
  if (typeof DOMParser === 'undefined') {
    return null
  }

  return new DOMParser()
}

function buildPlainLines(code: string): ParsedCodeLines {
  return {
    style: {},
    lines: code.split(/\r\n|\r|\n/).map(escapeHtml),
    highlighted: false
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}
