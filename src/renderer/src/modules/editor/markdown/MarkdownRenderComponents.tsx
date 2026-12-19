import { cloneElement, createElement, isValidElement, useEffect, useState } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { CodeBlock } from '../preview/CodeBlock'
import {
  isLocalDocumentImageSource,
  resolveDocumentImageSource,
  type DocumentImageContext
} from '../services/documentImage'
import type { MarkdownFrontmatterEntry } from './pipeline'
import { getCalloutLabel } from './callouts'

// The type lives in the React-free pipeline module so the Markdown worker can
// use it without pulling React into its bundle.
export type { MarkdownFrontmatterEntry }

/** `[!NOTE]` optionally followed by a custom title on the same line. */
const githubAlertPattern = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(.*)$/i

type CodeBlockPreProps = React.ComponentProps<'pre'> & { showLineNumbers?: boolean }

export function CodeBlockPre({
  children,
  showLineNumbers = false,
  ...props
}: CodeBlockPreProps): React.JSX.Element {
  const codeElement = Array.isArray(children) ? children[0] : children

  if (!isValidElement(codeElement) || codeElement.type !== 'code') {
    return createElement('pre', props, children)
  }

  const codeProps = codeElement.props as {
    className?: string
    children?: ReactNode
    dataCodeMeta?: string
    'data-code-meta'?: string
  }
  const language = /language-([\w-]+)/.exec(codeProps.className ?? '')?.[1]
  const code = extractText(codeProps.children).replace(/\n$/, '')
  // The pipeline carries the fence metadata through as `dataCodeMeta`; the
  // kebab spelling is accepted too so the renderer survives either shape.
  const meta = codeProps.dataCodeMeta ?? codeProps['data-code-meta']

  return <CodeBlock code={code} language={language} showLineNumbers={showLineNumbers} meta={meta} />
}

export function SafeLink(props: React.ComponentProps<'a'>): ReactElement {
  const href = String(props.href ?? '')
  const external = /^https?:\/\//i.test(href)

  return (
    <a
      {...props}
      href={href}
      target={external ? '_blank' : props.target}
      rel={external ? 'noreferrer' : props.rel}
    />
  )
}

/** Above this many body rows the table scrolls inside its own frame. */
const tallTableRowThreshold = 8

export function MarkdownTable({ children, ...props }: React.ComponentProps<'table'>): ReactElement {
  const rowCount = countBodyRows(children)
  const scrollerClassName =
    rowCount > tallTableRowThreshold ? 'md-table-wrap md-table-wrap--tall' : 'md-table-wrap'

  return (
    <div className={scrollerClassName}>
      <table
        {...props}
        className={['md-table', 'md-table--key', props.className].filter(Boolean).join(' ')}
      >
        {children}
      </table>
    </div>
  )
}

function countBodyRows(children: ReactNode): number {
  const list = Array.isArray(children) ? children : [children]

  for (const child of list) {
    if (!isValidElement<{ children?: ReactNode }>(child) || child.type !== 'tbody') {
      continue
    }

    const rows = Array.isArray(child.props.children) ? child.props.children : [child.props.children]

    return rows.filter((row) => isValidElement(row) && (row as ReactElement).type === 'tr').length
  }

  return 0
}

type MarkdownImageProps = React.ComponentProps<'img'> & DocumentImageContext

interface ImageResolution {
  key: string
  status: 'loading' | 'loaded' | 'error'
  src?: string
}

export function MarkdownImage({
  src,
  currentPath,
  workspaceRoot,
  ...props
}: MarkdownImageProps): ReactElement {
  const localSource = isLocalDocumentImageSource(src)
  const resolutionKey = [src ?? '', currentPath ?? '', workspaceRoot ?? ''].join('\0')
  const [resolution, setResolution] = useState<ImageResolution | null>(null)
  const activeResolution = resolution?.key === resolutionKey ? resolution : null
  const renderedSrc = localSource ? activeResolution?.src : src || undefined
  const imageState = localSource ? (activeResolution?.status ?? 'loading') : undefined

  useEffect(() => {
    if (!src || !localSource) {
      return
    }

    let active = true

    void resolveDocumentImageSource(src, { currentPath, workspaceRoot }).then((resolvedSrc) => {
      if (!active) {
        return
      }

      setResolution(
        resolvedSrc
          ? { key: resolutionKey, status: 'loaded', src: resolvedSrc }
          : { key: resolutionKey, status: 'error' }
      )
    })

    return () => {
      active = false
    }
  }, [currentPath, localSource, resolutionKey, src, workspaceRoot])

  return (
    <img
      loading="lazy"
      decoding="async"
      {...props}
      src={renderedSrc}
      data-image-state={imageState}
    />
  )
}

export function MarkdownBlockquote(props: React.ComponentProps<'blockquote'>): ReactElement {
  const marker = readAlertMarker(props.children)

  if (!marker) {
    return <blockquote {...props} />
  }

  const label = getCalloutLabel(marker.type)

  return (
    <aside className={`md-callout md-callout--${marker.type}`} role="note">
      <div className="md-callout__title">
        <span className="md-callout__icon" aria-hidden="true" />
        <span className="md-callout__label">{label}</span>
        {marker.title ? (
          <>
            <span className="md-callout__separator" aria-hidden="true">
              ·
            </span>
            <span className="md-callout__custom">{marker.title}</span>
          </>
        ) : null}
      </div>
      <div className="md-callout__body">{marker.remaining}</div>
    </aside>
  )
}

/**
 * Reads a GitHub-style alert marker from the first paragraph of a blockquote.
 *
 * `> [!NOTE]` marks a note; anything left on that same line is the custom
 * title (GitHub treats the rest of the line as the title, not as body text).
 * The marker line is removed from the body so it never shows up twice.
 */
function readAlertMarker(children: ReactNode): {
  type: string
  title?: string
  remaining: ReactNode[]
} | null {
  const list = Array.isArray(children) ? children : [children]
  const paragraphIndex = findFirstParagraphIndex(list)

  if (paragraphIndex === -1) {
    return null
  }

  const paragraph = list[paragraphIndex] as ReactElement<{ children?: ReactNode }>
  const paragraphChildren = Array.isArray(paragraph.props.children)
    ? paragraph.props.children
    : [paragraph.props.children]
  const leadingIndex = findLeadingTextIndex(paragraphChildren)

  if (leadingIndex === -1) {
    return null
  }

  const { firstLine, rest } = splitFirstLine(paragraphChildren.slice(leadingIndex))
  const match = githubAlertPattern.exec(firstLine)

  if (!match) {
    return null
  }

  const remaining = [
    ...list.slice(0, paragraphIndex),
    ...(rest.length === 0 ? [] : [cloneElement(paragraph, undefined, rest)]),
    ...list.slice(paragraphIndex + 1)
  ]

  return {
    type: match[1].toLowerCase(),
    title: match[2].trim() || undefined,
    remaining
  }
}

/**
 * Splits a paragraph into its first line and the rest.
 *
 * The first line carries the alert marker and the custom title; inline
 * elements that sit on that line are folded into the title as plain text
 * (GitHub renders alert titles as plain text too).
 */
function splitFirstLine(children: ReactNode[]): { firstLine: string; rest: ReactNode[] } {
  const firstLineParts: string[] = []
  const rest: ReactNode[] = []
  let inFirstLine = true

  for (const node of children) {
    if (!inFirstLine) {
      rest.push(node)
      continue
    }

    if (typeof node === 'string') {
      const newlineIndex = node.indexOf('\n')

      if (newlineIndex === -1) {
        firstLineParts.push(node)
        continue
      }

      firstLineParts.push(node.slice(0, newlineIndex))
      inFirstLine = false

      const tail = node.slice(newlineIndex + 1)

      if (tail !== '') {
        rest.push(tail)
      }

      continue
    }

    if (isValidElement(node)) {
      firstLineParts.push(extractText(node))
      continue
    }
  }

  return { firstLine: firstLineParts.join(''), rest }
}

/**
 * The blockquote carries whitespace text nodes between its blocks, so the
 * first paragraph is the first *element* that has content — not simply the
 * first child.
 */
function findFirstParagraphIndex(list: ReactNode[]): number {
  for (let index = 0; index < list.length; index += 1) {
    const candidate = list[index]

    if (typeof candidate === 'string' && candidate.trim() === '') {
      continue
    }

    if (isValidElement<{ children?: ReactNode }>(candidate) && candidate.type === 'p') {
      return index
    }

    return -1
  }

  return -1
}

/** The marker has to sit in the first piece of text inside the paragraph. */
function findLeadingTextIndex(children: ReactNode[]): number {
  for (let index = 0; index < children.length; index += 1) {
    const candidate = children[index]

    if (typeof candidate === 'string') {
      if (candidate.trim() === '') {
        continue
      }

      return index
    }

    if (candidate === null || candidate === undefined || typeof candidate === 'boolean') {
      continue
    }

    return -1
  }

  return -1
}

export function MarkdownFrontmatter({
  entries
}: {
  entries: MarkdownFrontmatterEntry[]
}): ReactElement | null {
  if (entries.length === 0) {
    return null
  }

  const entryMap = new Map(entries.map((entry) => [entry.key, entry.value]))
  const name = getScalarFrontmatterValue(entryMap.get('name'))
  const description = getScalarFrontmatterValue(entryMap.get('description'))
  const restEntries = entries.filter((entry) => !['name', 'description'].includes(entry.key))

  return (
    <section className="markdown-frontmatter" aria-label="文档元信息">
      <header className="markdown-frontmatter-header">
        <span className="markdown-frontmatter-kicker">Skill Metadata</span>
        {name ? <h1 className="markdown-frontmatter-title">{name}</h1> : null}
        {description ? <p className="markdown-frontmatter-description">{description}</p> : null}
      </header>
      {restEntries.length > 0 ? (
        <dl className="markdown-frontmatter-grid">
          {restEntries.map((entry) => (
            <div key={entry.key} className="markdown-frontmatter-row">
              <dt>{formatFrontmatterKey(entry.key)}</dt>
              <dd>{renderFrontmatterValue(entry.value)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </section>
  )
}

function getScalarFrontmatterValue(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value.join(', ') : (value ?? '')
}

function renderFrontmatterValue(value: string | string[]): ReactNode {
  if (!Array.isArray(value)) {
    return value
  }

  return (
    <span className="markdown-frontmatter-list">
      {value.map((item) => (
        <code key={item}>{item}</code>
      ))}
    </span>
  )
}

function formatFrontmatterKey(key: string): string {
  return key
    .split(/[-_]/g)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
}

function extractText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node)
  }

  if (Array.isArray(node)) {
    return node.map(extractText).join('')
  }

  if (isValidElement<{ children?: ReactNode }>(node)) {
    return extractText(node.props.children)
  }

  return ''
}
