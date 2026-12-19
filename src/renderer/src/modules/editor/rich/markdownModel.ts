import katex from 'katex'
import MarkdownIt from 'markdown-it'
import multimdTable from 'markdown-it-multimd-table'
import texmath from 'markdown-it-texmath'
import { InputRule, textblockTypeInputRule, wrappingInputRule } from 'prosemirror-inputrules'
import {
  defaultMarkdownParser,
  defaultMarkdownSerializer,
  MarkdownParser,
  MarkdownSerializer,
  schema as markdownSchema
} from 'prosemirror-markdown'
import {
  type DOMOutputSpec,
  type Mark,
  type Node as ProseMirrorNode,
  Schema
} from 'prosemirror-model'
import { TextSelection } from 'prosemirror-state'
import { TableMap, tableNodes } from 'prosemirror-tables'
import { calloutMarkerPattern, getCalloutLabel, normalizeCalloutKind } from '../markdown/callouts'

/**
 * 表格节点。
 *
 * ProseMirror 的 `tableEditing()` 会用自建的 TableView 生成
 * `<div class="tableWrapper"><table>…`，**绕过节点的 toDOM**，所以编辑态的表
 * 拿不到类名；渲染层的表格规则因此挂在 `.md table` 上（见
 * modules/markdown-render/content.css）。这里的 toDOM 只在表格被当作 HTML
 * 复制/序列化到编辑器之外时生效，用来保持同一套类名契约。
 */
const tableNodeSpecs = (() => {
  const nodes = tableNodes({
    tableGroup: 'block',
    cellContent: 'inline*',
    cellAttributes: {
      align: {
        default: null,
        validate: (value) => {
          if (value !== null && !['left', 'center', 'right'].includes(String(value))) {
            throw new TypeError('Invalid table cell alignment')
          }
        },
        getFromDOM: (dom) => normalizeTableAlignment(dom.getAttribute('align')),
        setDOMAttr: (value, attrs) => {
          const alignment = normalizeTableAlignment(value)

          if (alignment) {
            attrs.align = alignment
          }
        }
      }
    }
  })

  return {
    ...nodes,
    table: {
      ...nodes.table,
      toDOM(): DOMOutputSpec {
        return ['table', { class: 'md-table md-table--key' }, ['tbody', 0]]
      }
    }
  }
})()

export const richMarkdownSchema = createMarkdownSchema()
const markdownParser = createMarkdownParser()
const markdownSerializer = createMarkdownSerializer()

export function parseRichMarkdown(markdown: string): ProseMirrorNode {
  try {
    return markdownParser.parse(markdown || '')
  } catch {
    return markdownParser.parse('')
  }
}

export function serializeRichMarkdown(doc: ProseMirrorNode): string {
  return markdownSerializer.serialize(doc)
}

export function normalizeRichMarkdown(markdown: string): string {
  return serializeRichMarkdown(parseRichMarkdown(markdown))
}

export function createMarkdownInputRules(): InputRule[] {
  return [
    wrappingInputRule(/^\s*>\s$/, richMarkdownSchema.nodes.blockquote),
    taskListItemInputRule(/^\s*[-+*]\s\[( |x|X)\]\s$/),
    wrappingInputRule(/^\s*([-+*])\s$/, richMarkdownSchema.nodes.bullet_list),
    wrappingInputRule(/^(\d+)\.\s$/, richMarkdownSchema.nodes.ordered_list, (match) => ({
      order: Number(match[1])
    })),
    textblockTypeInputRule(/^(#{1,6})\s$/, richMarkdownSchema.nodes.heading, (match) => ({
      level: match[1].length
    })),
    textblockTypeInputRule(/^```$/, richMarkdownSchema.nodes.code_block),
    horizontalRuleInputRule(/^(---|\*\*\*)\s$/),
    horizontalRuleInputRule(/^(--|\*\*)[-*]$/)
  ]
}

function taskListItemInputRule(regexp: RegExp): InputRule {
  return new InputRule(regexp, (state, match, start, end) => {
    const $start = state.doc.resolve(start)
    const blockStart = $start.before()
    const blockEnd = $start.after()
    const paragraph = richMarkdownSchema.nodes.paragraph.create()
    const item = richMarkdownSchema.nodes.list_item.create(
      { checked: match[1].toLowerCase() === 'x' },
      paragraph
    )
    const list = richMarkdownSchema.nodes.bullet_list.create(null, item)
    const tr = state.tr.delete(start, end).replaceWith(blockStart, blockEnd, list)

    return tr.setSelection(TextSelection.create(tr.doc, blockStart + 3))
  })
}

function horizontalRuleInputRule(regexp: RegExp): InputRule {
  return new InputRule(regexp, (state, _match, start, end) => {
    const $start = state.doc.resolve(start)
    const blockStart = $start.before()
    const blockEnd = $start.after()
    const index = $start.index($start.depth - 1)
    const parent = $start.node($start.depth - 1)

    if (!parent.canReplaceWith(index, index + 1, richMarkdownSchema.nodes.horizontal_rule)) {
      return null
    }

    return state.tr
      .delete(start, end)
      .replaceWith(blockStart, blockEnd, richMarkdownSchema.nodes.horizontal_rule.create())
  })
}

function createMarkdownSchema(): Schema {
  return new Schema({
    nodes: markdownSchema.spec.nodes
      .update('list_item', {
        content: 'block+',
        defining: true,
        attrs: { checked: { default: null } },
        parseDOM: [
          {
            tag: 'li',
            getAttrs(dom) {
              if (!(dom instanceof HTMLElement) || !dom.hasAttribute('data-task-checked')) {
                return { checked: null }
              }

              return { checked: dom.getAttribute('data-task-checked') === 'true' }
            }
          }
        ],
        toDOM(node) {
          return [
            'li',
            node.attrs.checked === null
              ? {}
              : {
                  class: 'task-list-item',
                  'data-task-checked': String(Boolean(node.attrs.checked))
                },
            0
          ]
        }
      })
      .update('blockquote', {
        content: 'block+',
        group: 'block',
        defining: true,
        // GitHub 提示块：`> [!NOTE] 标题` 解析成带 callout 属性的引用块。
        attrs: {
          callout: { default: null },
          calloutTitle: { default: null }
        },
        parseDOM: [
          {
            tag: 'aside[data-callout]',
            priority: 60,
            getAttrs(dom) {
              if (!(dom instanceof HTMLElement)) {
                return { callout: null, calloutTitle: null }
              }

              return {
                callout: normalizeCalloutKind(dom.getAttribute('data-callout')),
                calloutTitle: dom.getAttribute('data-callout-title')
              }
            }
          },
          {
            tag: 'blockquote',
            getAttrs() {
              return { callout: null, calloutTitle: null }
            }
          }
        ],
        toDOM(node) {
          const kind = normalizeCalloutKind(node.attrs.callout)

          if (!kind) {
            return ['blockquote', 0]
          }

          const title = String(node.attrs.calloutTitle ?? '').trim()
          const head: unknown[] = [
            'div',
            { class: 'md-callout__title' },
            ['span', { class: 'md-callout__icon', 'aria-hidden': 'true' }],
            ['span', { class: 'md-callout__label' }, getCalloutLabel(kind)]
          ]

          if (title) {
            head.push(['span', { class: 'md-callout__separator', 'aria-hidden': 'true' }, '·'])
            head.push(['span', { class: 'md-callout__custom' }, title])
          }

          return [
            'aside',
            {
              class: `md-callout md-callout--${kind}`,
              role: 'note',
              'data-callout': kind,
              ...(title ? { 'data-callout-title': title } : {})
            },
            head as never,
            ['div', { class: 'md-callout__body' }, 0]
          ]
        }
      })
      .append({
        math_block: {
          content: 'text*',
          group: 'block',
          code: true,
          defining: true,
          marks: '',
          parseDOM: [{ tag: 'pre[data-math-block]' }],
          toDOM: () => [
            'pre',
            { class: 'velox-math-block', 'data-math-block': 'true' },
            ['code', 0]
          ]
        }
      })
      .append(tableNodeSpecs),
    marks: markdownSchema.spec.marks.append({
      strikethrough: {
        parseDOM: [
          { tag: 's' },
          { tag: 'del' },
          { tag: 'strike' },
          { style: 'text-decoration=line-through' }
        ],
        toDOM: () => ['del']
      },
      math_inline: {
        inclusive: false,
        code: true,
        parseDOM: [{ tag: 'span[data-math-inline]' }],
        toDOM: () => ['span', { class: 'velox-inline-math', 'data-math-inline': 'true' }, 0]
      }
    })
  })
}

function createMarkdownParser(): MarkdownParser {
  const tokenizer = new MarkdownIt('commonmark', {
    html: false,
    breaks: false
  })
    .enable('table')
    .use(multimdTable, {
      rowspan: true,
      multiline: false,
      headerless: false,
      multibody: true
    })
    .use(texmath, {
      engine: katex,
      delimiters: ['dollars', 'brackets', 'beg_end', 'gitlab'],
      katexOptions: {
        throwOnError: false,
        strict: false,
        trust: false
      }
    })

  tokenizer.inline.ruler.push('strikethrough', (state, silent) => {
    if (state.src.charCodeAt(state.pos) !== 0x7e || state.src.charCodeAt(state.pos + 1) !== 0x7e)
      return false
    const start = state.pos + 2
    let end = start
    while (end < state.posMax) {
      if (state.src.charCodeAt(end) === 0x7e && state.src.charCodeAt(end + 1) === 0x7e) break
      end++
    }
    if (end >= state.posMax) return false
    if (!silent) {
      const token = state.push('s_open', 's', 1)
      token.markup = '~~'
      const token2 = state.push('text', '', 0)
      token2.content = state.src.slice(start, end)
      const token3 = state.push('s_close', 's', -1)
      token3.markup = '~~'
    }
    state.pos = end + 2
    return true
  })

  tokenizer.core.ruler.after('inline', 'velox_task_list_items', (state) => {
    for (let index = 2; index < state.tokens.length; index++) {
      const inlineToken = state.tokens[index]
      const paragraphToken = state.tokens[index - 1]
      const listItemToken = state.tokens[index - 2]

      if (
        inlineToken.type !== 'inline' ||
        paragraphToken.type !== 'paragraph_open' ||
        listItemToken.type !== 'list_item_open'
      ) {
        continue
      }

      const match = /^\[( |x|X)\]\s/.exec(inlineToken.content)

      if (!match) {
        continue
      }

      setTokenAttr(listItemToken, 'data-task-checked', String(match[1].toLowerCase() === 'x'))
      inlineToken.content = inlineToken.content.slice(match[0].length)

      const firstChild = inlineToken.children?.[0]

      if (firstChild?.type === 'text') {
        firstChild.content = firstChild.content.slice(match[0].length)
      }
    }
  })

  tokenizer.core.ruler.after('inline', 'velox_callout_blocks', (state) => {
    const tokens = state.tokens
    const removableParagraphs: number[] = []

    for (let index = 0; index < tokens.length; index += 1) {
      if (tokens[index].type !== 'blockquote_open') {
        continue
      }

      const paragraphOpen = tokens[index + 1]
      const inlineToken = tokens[index + 2]
      const paragraphClose = tokens[index + 3]

      if (paragraphOpen?.type !== 'paragraph_open' || inlineToken?.type !== 'inline') {
        continue
      }

      const match = calloutMarkerPattern.exec(inlineToken.content)

      if (!match) {
        continue
      }

      const kind = normalizeCalloutKind(match[1])
      const title = match[2].trim()

      if (!kind) {
        continue
      }

      setTokenAttr(tokens[index], 'data-callout', kind)

      if (title) {
        setTokenAttr(tokens[index], 'data-callout-title', title)
      }

      stripCalloutMarker(inlineToken, match[0].length)

      if (!inlineToken.content.trim() && paragraphClose?.type === 'paragraph_close') {
        removableParagraphs.push(index + 1)
      }
    }

    // 从后往前删，避免前面的下标失效。
    for (const start of [...removableParagraphs].reverse()) {
      tokens.splice(start, 3)
    }
  })

  tokenizer.core.ruler.push('velox_normalize_math', (state) => {
    for (const token of state.tokens) {
      if (token.type === 'math_block') {
        token.content = token.content.trim()
      }
    }
  })

  return new MarkdownParser(richMarkdownSchema, tokenizer, {
    ...defaultMarkdownParser.tokens,
    list_item: {
      block: 'list_item',
      getAttrs: (token) => {
        const checked = getTokenAttr(token, 'data-task-checked')
        return { checked: checked === null ? null : checked === 'true' }
      }
    },
    table: { block: 'table' },
    blockquote: {
      block: 'blockquote',
      getAttrs: (token) => ({
        callout: normalizeCalloutKind(getTokenAttr(token, 'data-callout')),
        calloutTitle: getTokenAttr(token, 'data-callout-title')
      })
    },
    tr: { block: 'table_row' },
    th: { block: 'table_header', getAttrs: getTableCellTokenAttrs },
    td: { block: 'table_cell', getAttrs: getTableCellTokenAttrs },
    thead: { ignore: true },
    tbody: { ignore: true },
    s: { mark: 'strikethrough' },
    math_block: { block: 'math_block', noCloseToken: true },
    math_inline: { mark: 'math_inline', noCloseToken: true }
  })
}

function createMarkdownSerializer(): MarkdownSerializer {
  return new MarkdownSerializer(
    {
      ...defaultMarkdownSerializer.nodes,
      table(state, node) {
        writeMarkdownTable(state, node)
      },
      bullet_list(state, node) {
        renderBulletList(state, node)
      },
      list_item(state, node) {
        state.renderContent(node)
      },
      blockquote(state, node, parent, index) {
        const kind = normalizeCalloutKind(node.attrs.callout)

        if (!kind) {
          defaultMarkdownSerializer.nodes.blockquote(state, node, parent, index)
          return
        }

        const title = String(node.attrs.calloutTitle ?? '').trim()
        const marker = `[!${kind.toUpperCase()}]${title ? ` ${title}` : ''}`

        state.wrapBlock('> ', `> ${marker}\n> `, node, () => state.renderContent(node))
      },
      math_block(state, node) {
        state.ensureNewLine()
        state.write('$$\n')
        state.text(node.textContent.trim(), false)
        state.ensureNewLine()
        state.write('$$')
        state.closeBlock(node)
      }
    },
    {
      ...defaultMarkdownSerializer.marks,
      strikethrough: {
        open: '~~',
        close: '~~',
        escape: false
      },
      math_inline: {
        open: '$',
        close: '$',
        escape: false
      }
    }
  )
}

function setTokenAttr(
  token: { attrs: [string, string][] | null },
  name: string,
  value: string
): void {
  const attrs = token.attrs ?? []
  const index = attrs.findIndex((attr) => attr[0] === name)

  if (index >= 0) {
    attrs[index] = [name, value]
  } else {
    attrs.push([name, value])
  }

  token.attrs = attrs
}

function getTokenAttr(token: { attrs: [string, string][] | null }, name: string): string | null {
  return token.attrs?.find((attr) => attr[0] === name)?.[1] ?? null
}

/**
 * 把 `[!NOTE] 标题` 从 inline token 里摘掉，只留下正文。
 *
 * 标题本身已经进了 blockquote 的属性，正文首行前面的换行也要一起吃掉，
 * 否则提示块正文会多出一个空段落。
 */
function stripCalloutMarker(
  inline: { content: string; children?: Array<{ type: string; content: string }> | null },
  markerLength: number
): void {
  inline.content = inline.content.slice(markerLength).replace(/^[ \t]*\n?/, '')
  let remaining = markerLength

  for (const child of inline.children ?? []) {
    if (remaining <= 0) {
      break
    }

    if (child.type !== 'text') {
      break
    }

    if (child.content.length <= remaining) {
      remaining -= child.content.length
      child.content = ''
    } else {
      child.content = child.content.slice(remaining)
      remaining = 0
    }
  }

  const leading = (inline.children ?? []).find(
    (child) => child.type === 'text' && child.content !== ''
  )

  if (leading) {
    leading.content = leading.content.replace(/^[ \t]*\n?/, '')
  }
}

function renderBulletList(
  state: Parameters<MarkdownSerializer['nodes']['bullet_list']>[0],
  node: ProseMirrorNode
): void {
  state.renderList(node, '  ', (index: number) => {
    const child = node.child(index)

    if (child.attrs.checked === true) {
      return '- [x] '
    }

    if (child.attrs.checked === false) {
      return '- [ ] '
    }

    return `${node.attrs.bullet || '*'} `
  })
}

function writeMarkdownTable(
  state: Parameters<MarkdownSerializer['nodes']['table']>[0],
  tableNode: ProseMirrorNode
): void {
  const tableMap = TableMap.get(tableNode)

  if (tableMap.width === 0 || tableMap.height === 0) {
    return
  }

  const rows = Array.from({ length: tableMap.height }, (_, rowIndex) =>
    serializeTableRow(tableNode, tableMap, rowIndex)
  )
  const alignments = Array.from({ length: tableMap.width }, (_, columnIndex) => {
    const cellPosition = tableMap.map[columnIndex]
    const cell = tableNode.nodeAt(cellPosition)

    return normalizeTableAlignment(cell?.attrs.align)
  })

  state.ensureNewLine()
  state.write(rows[0])
  state.write('\n')
  state.write(formatTableRow(alignments.map(formatTableAlignmentDelimiter)))

  for (const row of rows.slice(1)) {
    state.write('\n')
    state.write(row)
  }

  state.closeBlock(tableNode)
}

interface SerializedTableCell {
  content: string
  colspan: number
  rowspanPlaceholder?: boolean
}

function serializeTableRow(
  tableNode: ProseMirrorNode,
  tableMap: TableMap,
  rowIndex: number
): string {
  const cells: SerializedTableCell[] = []

  for (let columnIndex = 0; columnIndex < tableMap.width; columnIndex++) {
    const cellPosition = tableMap.map[rowIndex * tableMap.width + columnIndex]
    const originIndex = tableMap.map.indexOf(cellPosition)
    const originRow = Math.floor(originIndex / tableMap.width)
    const originColumn = originIndex % tableMap.width
    const cell = tableNode.nodeAt(cellPosition)

    if (!cell || originColumn !== columnIndex) {
      continue
    }

    const colspan = Math.max(Number(cell.attrs.colspan) || 1, 1)

    if (originRow === rowIndex) {
      cells.push({ content: serializeTableCell(cell), colspan })
    } else {
      cells.push({ content: '^^', colspan: 1, rowspanPlaceholder: true })
    }

    columnIndex += colspan - 1
  }

  let output = '|'

  for (const cell of cells) {
    output += ` ${cell.content.trim() || ' '} |`

    if (!cell.rowspanPlaceholder) {
      output += '|'.repeat(Math.max(cell.colspan - 1, 0))
    }
  }

  return output
}

function formatTableRow(row: string[]): string {
  return `| ${row.map((cell) => cell.trim() || ' ').join(' | ')} |`
}

function formatTableAlignmentDelimiter(alignment: TableAlignment): string {
  if (alignment === 'left') {
    return ':---'
  }

  if (alignment === 'center') {
    return ':---:'
  }

  if (alignment === 'right') {
    return '---:'
  }

  return '---'
}

type TableAlignment = 'left' | 'center' | 'right' | null

function normalizeTableAlignment(value: unknown): TableAlignment {
  const alignment = String(value ?? '')
    .trim()
    .toLowerCase()

  return alignment === 'left' || alignment === 'center' || alignment === 'right' ? alignment : null
}

function getTableCellTokenAttrs(token: {
  attrGet: (name: string) => string | null
}): Record<string, unknown> {
  const style = token.attrGet('style') ?? ''
  const alignment = /(?:^|;)\s*text-align\s*:\s*(left|center|right)/i.exec(style)?.[1]

  return {
    colspan: Math.max(Number(token.attrGet('colspan')) || 1, 1),
    rowspan: Math.max(Number(token.attrGet('rowspan')) || 1, 1),
    colwidth: null,
    align: normalizeTableAlignment(alignment)
  }
}

function serializeTableCell(cellNode: ProseMirrorNode): string {
  const parts: string[] = []

  cellNode.forEach((childNode) => {
    if (childNode.isText) {
      parts.push(serializeMarkedText(childNode.text ?? '', childNode.marks))
      return
    }

    if (childNode.type.name === 'hard_break') {
      parts.push('<br>')
      return
    }

    parts.push(escapeTableCell(childNode.textContent))
  })

  return parts.join('')
}

function serializeMarkedText(text: string, marks: readonly Mark[]): string {
  let output = escapeTableCell(text)

  for (const mark of [...marks].reverse()) {
    if (mark.type.name === 'strong') {
      output = `**${output}**`
    } else if (mark.type.name === 'em') {
      output = `*${output}*`
    } else if (mark.type.name === 'code') {
      output = `\`${output.replace(/`/g, '\\`')}\``
    } else if (mark.type.name === 'link') {
      const href = String(mark.attrs.href ?? '')
      const title = mark.attrs.title ? ` "${String(mark.attrs.title).replace(/"/g, '\\"')}"` : ''
      output = `[${output}](${href}${title})`
    } else if (mark.type.name === 'math_inline') {
      output = `$${output}$`
    }
  }

  return output
}

function escapeTableCell(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>')
}
