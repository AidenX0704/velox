import { useEffect, useMemo, useState } from 'react'
import { getCodeLanguageMeta } from '../markdown/codeLanguage'
import { handleCodeBlockAction } from '../rendering/blockActions'
import { highlightCodeToHtml } from '../rendering/codeHighlight'
import { isMermaidLanguage } from '../services/mermaidRenderer'
import { MermaidDiagram } from './MermaidDiagram'
import {
  detectCodeLineKind,
  parseCodeFenceMeta,
  parseHighlightedCodeLines,
  resolveCodeBlockVariant,
  type ParsedCodeLines
} from '../rendering/codeBlockLines'

interface CodeBlockProps {
  code: string
  language?: string
  showLineNumbers?: boolean
  /** Fence metadata that follows the language, e.g. `title="a.ts" {1,3-5}`. */
  meta?: string
}

/**
 * 只读预览里的代码块。
 *
 * 结构与 modules/markdown-render/content.css 的 `.md-code` 完全对应：
 * 头部（文件名 / 语言 / 开关 / 复制）→ 逐行列表（行号 · 文本）。
 * 语言在这里是只读的（由源码决定），富编辑器那份才允许切换。
 */
export function CodeBlock({
  code,
  language,
  showLineNumbers = false,
  meta
}: CodeBlockProps): React.JSX.Element {
  if (isMermaidLanguage(language)) {
    return <MermaidDiagram definition={code} />
  }

  return (
    <HighlightedCodeBlock
      code={code}
      language={language}
      showLineNumbers={showLineNumbers}
      meta={meta}
    />
  )
}

function HighlightedCodeBlock({
  code,
  language,
  showLineNumbers = false,
  meta
}: CodeBlockProps): React.JSX.Element {
  const [highlightedResult, setHighlightedResult] = useState<{
    key: string
    parsed: ParsedCodeLines
  } | null>(null)
  const [collapsed, setCollapsed] = useState(false)
  const [wrapped, setWrapped] = useState(false)
  const languageMeta = useMemo(() => getCodeLanguageMeta(language), [language])
  const fenceMeta = useMemo(() => parseCodeFenceMeta(meta), [meta])
  const sourceLines = useMemo(() => code.split(/\r\n|\r|\n/), [code])
  const variant = resolveCodeBlockVariant(fenceMeta.variant, languageMeta.kind)
  const showNumbers = showLineNumbers && !fenceMeta.hideLineNumbers && variant !== 'terminal'
  // Keyed cache: a new code/grammar pair simply misses and falls back to escaped
  // source for one frame, so the effect never has to reset state synchronously.
  const highlightKey = `${languageMeta.highlightLanguage}\u0000${code}`
  const parsed = highlightedResult?.key === highlightKey ? highlightedResult.parsed : null

  useEffect(() => {
    let cancelled = false

    highlightCodeToHtml(code, languageMeta.highlightLanguage).then((html) => {
      if (!cancelled) {
        setHighlightedResult({ key: highlightKey, parsed: parseHighlightedCodeLines(html, code) })
      }
    })

    return () => {
      cancelled = true
    }
  }, [code, highlightKey, languageMeta.highlightLanguage])

  const lines = parsed?.lines ?? sourceLines.map(escapeLine)
  const highlighted = new Set(fenceMeta.highlightedLines)

  return (
    <figure
      className="md-code"
      data-variant="preview"
      data-code-variant={variant}
      data-language={languageMeta.displayName}
      data-language-kind={languageMeta.kind}
      data-line-count={sourceLines.length}
      data-line-numbers={showNumbers}
      data-collapsed={collapsed}
      data-wrap={wrapped}
      data-code-meta={meta ?? undefined}
    >
      <div className="md-code__head" contentEditable={false}>
        {fenceMeta.title ? (
          <span className="md-code__file" title={fenceMeta.title}>
            {fenceMeta.title}
          </span>
        ) : null}
        <span className="md-code__lang">{languageMeta.displayName}</span>
        <span className="md-code__spacer" />
        <span className="md-code__actions">
          <button
            className="md-code__btn md-code__btn--wrap"
            type="button"
            title="自动换行"
            aria-pressed={wrapped}
            onClick={() => setWrapped((value) => !value)}
          >
            自动换行
          </button>
          <button
            className="md-code__btn md-code__btn--fold"
            type="button"
            title={collapsed ? '展开代码' : '折叠代码'}
            aria-expanded={!collapsed}
            onClick={() => setCollapsed((value) => !value)}
          >
            {collapsed ? '展开' : '折叠'}
          </button>
          <button
            className="md-code__btn md-code__btn--copy"
            type="button"
            title="复制代码"
            aria-label="复制代码"
            data-code-action="copy"
            onClick={(event) => handleCodeBlockAction(event.currentTarget)}
          >
            复制
          </button>
        </span>
      </div>
      <div className="md-code__body">
        <span className="shiki md-code__shiki" style={parsed?.style}>
          <ol className="md-code__lines">
            {lines.map((line, index) => {
              const lineNumber = index + 1
              const kind = detectCodeLineKind(sourceLines[index] ?? '', variant)

              return (
                <li
                  key={lineNumber}
                  className="md-code__line"
                  data-line={lineNumber}
                  data-line-kind={kind === 'normal' ? undefined : kind}
                  data-highlighted={highlighted.has(lineNumber) ? 'true' : undefined}
                >
                  <span className="md-code__no" aria-hidden="true" />
                  <span className="md-code__text" dangerouslySetInnerHTML={{ __html: line }} />
                </li>
              )
            })}
          </ol>
        </span>
        <span className="md-code__raw" data-raw-code={encodeURIComponent(code)} />
      </div>
    </figure>
  )
}

function escapeLine(line: string): string {
  return line
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}
