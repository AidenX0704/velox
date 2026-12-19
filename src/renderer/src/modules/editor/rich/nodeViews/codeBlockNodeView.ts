import type { Node as ProseMirrorNode } from 'prosemirror-model'
import type { EditorView, NodeView } from 'prosemirror-view'
import {
  commonCodeLanguages,
  getCodeLanguageMeta,
  type CodeLanguageMeta
} from '../../markdown/codeLanguage'
import { createCodeBlockShell, type CodeBlockShell } from '../../rendering/codeBlockDom'
import { highlightCodeSync, onHighlightLanguagesChanged } from '../../rendering/codeHighlight'
import { handleCodeBlockAction } from '../../rendering/blockActions'
import { getCodeLineCount, renderCodeLineNumbers } from '../../rendering/codeBlockModel'
import {
  detectCodeLineKind,
  parseCodeFenceMeta,
  resolveCodeBlockVariant,
  type CodeBlockVariant
} from '../../rendering/codeBlockLines'
import {
  getMermaidColorMode,
  getMermaidErrorMessage,
  isMermaidLanguage,
  renderMermaidDiagram
} from '../../services/mermaidRenderer'

export function createCodeBlockNodeView(
  initialNode: ProseMirrorNode,
  view: EditorView,
  getPos: () => number | undefined
): NodeView {
  if (isMermaidLanguage(getCodeBlockLanguage(initialNode))) {
    return createMermaidCodeBlockNodeView(initialNode)
  }

  return createEditableCodeBlockNodeView(initialNode, view, getPos)
}

/**
 * 可编辑代码块。
 *
 * 视觉与只读预览完全共用 modules/markdown-render/content.css 里的 `.md-code`；
 * 这里只做编辑态需要的叠加：一块不可见光标层 + 一层 shiki 高亮。两层用同样的
 * 字体、行高、padding 与换行规则，所以逐字符对齐。
 */
function createEditableCodeBlockNodeView(
  initialNode: ProseMirrorNode,
  view: EditorView,
  getPos: () => number | undefined
): NodeView {
  let currentNode = initialNode
  let wrapped = false
  let collapsed = false
  const shell = createCodeBlockShell({
    variant: 'editor',
    extraClassName: 'preview-edit-code-block'
  })
  const languagePicker = createLanguagePicker(getCodeBlockLanguage(currentNode), (language) => {
    const position = getPos()

    if (position === undefined) {
      return
    }

    view.dispatch(
      view.state.tr.setNodeMarkup(position, undefined, { ...currentNode.attrs, params: language })
    )
    view.focus()
  })
  const highlightLayer = document.createElement('pre')
  const contentDOM = document.createElement('pre')
  const rowsLayer = document.createElement('span')
  let lastRenderedCode = ''
  let lastRenderedHighlightLanguage = ''

  rowsLayer.className = 'md-code__rows'
  rowsLayer.setAttribute('aria-hidden', 'true')
  highlightLayer.className = 'md-code__highlight shiki'
  highlightLayer.setAttribute('aria-hidden', 'true')
  highlightLayer.contentEditable = 'false'
  contentDOM.className = 'md-code__editor'
  contentDOM.dataset.rawCode = ''
  contentDOM.spellcheck = false
  contentDOM.setAttribute('autocorrect', 'off')
  contentDOM.setAttribute('autocomplete', 'off')
  contentDOM.setAttribute('autocapitalize', 'off')
  contentDOM.setAttribute('translate', 'no')

  shell.langSlot.replaceWith(languagePicker.dom)
  shell.stage.append(rowsLayer, highlightLayer, contentDOM)

  const syncChrome = (): void => {
    const { languageMeta, variant } = updateCodeBlockChrome(shell, languagePicker, currentNode)

    shell.dom.dataset.wrap = String(wrapped)
    shell.dom.dataset.collapsed = String(collapsed)
    shell.wrapButton.setAttribute('aria-pressed', String(wrapped))
    shell.foldButton.textContent = collapsed ? '展开' : '折叠'
    shell.foldButton.title = collapsed ? '展开代码' : '折叠代码'
    shell.foldButton.setAttribute('aria-expanded', String(!collapsed))
    contentDOM.style.setProperty('--code-language', languageMeta.displayName)
    highlightLayer.dataset.codeVariant = variant
  }

  const syncRenderedCode = (): void => {
    const code = contentDOM.textContent ?? ''
    const language = getCodeBlockLanguage(currentNode)
    const languageMeta = getCodeLanguageMeta(language)
    const lineCount = getCodeLineCount(code)
    const { variant, highlightedLines } = readCodeBlockMeta(currentNode, languageMeta.kind)

    contentDOM.dataset.rawCode = encodeURIComponent(code)
    shell.dom.dataset.lineCount = String(lineCount)
    shell.gutter.textContent = renderCodeLineNumbers(lineCount)

    if (
      code !== lastRenderedCode ||
      languageMeta.highlightLanguage !== lastRenderedHighlightLanguage
    ) {
      lastRenderedCode = code
      lastRenderedHighlightLanguage = languageMeta.highlightLanguage
      highlightLayer.innerHTML = highlightCodeSync(code, languageMeta.highlightLanguage)
    }

    decorateHighlightLines(highlightLayer, code, variant, highlightedLines)
    renderDiffRows(rowsLayer, code, variant, highlightedLines)
  }

  // Grammars are fetched on demand. Until one lands the block shows escaped
  // plain text; once it arrives we forget the render memo and re-highlight.
  const disposeHighlightListener = onHighlightLanguagesChanged(() => {
    lastRenderedCode = ''
    syncRenderedCode()
  })

  const contentObserver = new MutationObserver(syncRenderedCode)

  contentObserver.observe(contentDOM, {
    characterData: true,
    childList: true,
    subtree: true
  })
  contentDOM.addEventListener('scroll', () => {
    highlightLayer.style.transform = `translate(${-contentDOM.scrollLeft}px, ${-contentDOM.scrollTop}px)`
  })
  shell.stage.addEventListener('scroll', () => {
    contentDOM.scrollLeft = shell.stage.scrollLeft
    contentDOM.scrollTop = shell.stage.scrollTop
    highlightLayer.style.transform = `translate(${-shell.stage.scrollLeft}px, ${-shell.stage.scrollTop}px)`
  })

  const handleWrapToggle = (event: Event): void => {
    event.preventDefault()
    event.stopPropagation()
    wrapped = !wrapped
    syncChrome()
  }
  const handleFoldToggle = (event: Event): void => {
    event.preventDefault()
    event.stopPropagation()
    collapsed = !collapsed
    syncChrome()
  }
  const handleCopyClick = (event: Event): void => {
    event.preventDefault()
    event.stopPropagation()

    if (event.currentTarget instanceof HTMLButtonElement) {
      handleCodeBlockAction(event.currentTarget)
    }
  }
  const stopButtonMouseDown = (event: Event): void => {
    event.stopPropagation()
  }

  shell.wrapButton.addEventListener('click', handleWrapToggle)
  shell.foldButton.addEventListener('click', handleFoldToggle)
  shell.copyButton.addEventListener('click', handleCopyClick)
  for (const button of [shell.wrapButton, shell.foldButton, shell.copyButton]) {
    button.addEventListener('mousedown', stopButtonMouseDown)
  }

  syncChrome()
  syncRenderedCode()

  return {
    dom: shell.dom,
    contentDOM,
    stopEvent(event) {
      if (!(event.target instanceof HTMLElement)) {
        return false
      }

      return Boolean(event.target.closest('.md-code__head, .md-code__lang-menu'))
    },
    update(nextNode) {
      if (nextNode.type !== initialNode.type || isMermaidLanguage(getCodeBlockLanguage(nextNode))) {
        return false
      }

      currentNode = nextNode
      syncChrome()
      syncRenderedCode()
      return true
    },
    ignoreMutation(mutation) {
      if (mutation.type === 'selection') {
        return false
      }

      const target = mutation.target

      if (!(target instanceof Node)) {
        return true
      }

      if (target === contentDOM || contentDOM.contains(target)) {
        return mutation.type === 'attributes'
      }

      return true
    },
    destroy() {
      contentObserver.disconnect()
      disposeHighlightListener()
      shell.wrapButton.removeEventListener('click', handleWrapToggle)
      shell.foldButton.removeEventListener('click', handleFoldToggle)
      shell.copyButton.removeEventListener('click', handleCopyClick)
      languagePicker.destroy()
    }
  }
}

function createMermaidCodeBlockNodeView(initialNode: ProseMirrorNode): NodeView {
  let currentNode = initialNode
  let renderTimer: number | undefined
  let renderRequest = 0
  const dom = document.createElement('figure')
  const canvas = document.createElement('div')
  const status = document.createElement('div')
  const statusTitle = document.createElement('strong')
  const statusMessage = document.createElement('span')

  dom.className = 'md-diagram md-diagram--embedded'
  dom.contentEditable = 'false'
  dom.setAttribute('aria-label', 'Mermaid 图表')
  canvas.className = 'md-diagram__canvas'
  canvas.setAttribute('role', 'img')
  status.className = 'md-diagram__status'
  status.append(statusTitle, statusMessage)
  dom.append(canvas, status)

  const scheduleRender = (delay = 260): void => {
    const requestId = ++renderRequest
    dom.dataset.diagramState = canvas.childElementCount > 0 ? 'updating' : 'loading'
    statusTitle.textContent = '正在渲染图表…'
    statusMessage.textContent = ''
    window.clearTimeout(renderTimer)

    renderTimer = window.setTimeout(() => {
      void renderMermaidDiagram(currentNode.textContent, getMermaidColorMode()).then(
        (result) => {
          if (requestId !== renderRequest) {
            return
          }

          canvas.innerHTML = result.svg
          dom.dataset.diagramState = 'ready'
          dom.dataset.diagramType = result.diagramType
        },
        (error) => {
          if (requestId !== renderRequest) {
            return
          }

          canvas.replaceChildren()
          dom.dataset.diagramState = 'error'
          dom.removeAttribute('data-diagram-type')
          statusTitle.textContent = '图表渲染失败'
          statusMessage.textContent = getMermaidErrorMessage(error)
        }
      )
    }, delay)
  }

  const themeObserver = new MutationObserver(() => scheduleRender(0))
  themeObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-color-mode', 'style']
  })
  scheduleRender(0)

  return {
    dom,
    stopEvent() {
      return true
    },
    update(nextNode) {
      if (
        nextNode.type !== initialNode.type ||
        !isMermaidLanguage(getCodeBlockLanguage(nextNode))
      ) {
        return false
      }

      currentNode = nextNode
      scheduleRender()
      return true
    },
    ignoreMutation() {
      return true
    },
    destroy() {
      renderRequest += 1
      window.clearTimeout(renderTimer)
      themeObserver.disconnect()
    }
  }
}

interface CodeBlockChromeMeta {
  languageMeta: CodeLanguageMeta
  variant: CodeBlockVariant
}

function readCodeBlockMeta(
  node: ProseMirrorNode,
  languageKind: string
): { variant: CodeBlockVariant; highlightedLines: number[] } {
  const fenceMeta = parseCodeFenceMeta(String(node.attrs.params ?? ''))
  const variant = resolveCodeBlockVariant(fenceMeta.variant, languageKind)

  return { variant, highlightedLines: fenceMeta.highlightedLines }
}

function updateCodeBlockChrome(
  shell: CodeBlockShell,
  languagePicker: CodeLanguagePicker,
  node: ProseMirrorNode
): CodeBlockChromeMeta {
  const language = getCodeBlockLanguage(node)
  const languageMeta = getCodeLanguageMeta(language)
  const fenceMeta = parseCodeFenceMeta(String(node.attrs.params ?? ''))
  const variant = resolveCodeBlockVariant(fenceMeta.variant, languageMeta.kind)

  shell.dom.dataset.language = languageMeta.displayName
  shell.dom.dataset.languageKind = languageMeta.kind
  shell.dom.dataset.codeVariant = variant

  if (fenceMeta.title) {
    shell.fileSlot.hidden = false
    shell.fileSlot.textContent = fenceMeta.title
    shell.fileSlot.title = fenceMeta.title
  } else {
    shell.fileSlot.hidden = true
    shell.fileSlot.textContent = ''
    shell.fileSlot.removeAttribute('title')
  }

  languagePicker.setValue(getSelectLanguageValue(language), languageMeta)

  return { languageMeta, variant }
}

/**
 * 给高亮层的每一行打上 diff / 高亮标记。
 *
 * shiki 输出 `<span class="line">`，行号与源码行一一对应，所以这里不需要
 * 重新分词，只要按顺序标注就能让逐行底色与原设计的「行式结构」等价。
 */
function decorateHighlightLines(
  highlightLayer: HTMLElement,
  code: string,
  variant: CodeBlockVariant,
  highlightedLines: number[]
): void {
  const sourceLines = code.split(/\r\n|\r|\n/)
  const highlighted = new Set(highlightedLines)

  highlightLayer.querySelectorAll<HTMLElement>('.line').forEach((element, index) => {
    const kind = detectCodeLineKind(sourceLines[index] ?? '', variant)

    if (kind === 'normal') {
      delete element.dataset.lineKind
    } else {
      element.dataset.lineKind = kind
    }

    if (highlighted.has(index + 1)) {
      element.dataset.highlighted = 'true'
    } else {
      delete element.dataset.highlighted
    }
  })
}

/**
 * diff / 高亮行的底色条。
 *
 * 可编辑代码块是一整块文本，没有逐行元素，所以按「行高是常量」这一点直接算出
 * 每一行条的纵向位置，不需要测量 DOM。
 */
function renderDiffRows(
  rowsLayer: HTMLElement,
  code: string,
  variant: CodeBlockVariant,
  highlightedLines: number[]
): void {
  const sourceLines = code.split(/\r\n|\r|\n/)
  const highlighted = new Set(highlightedLines)
  const fragment = document.createDocumentFragment()

  sourceLines.forEach((sourceLine, index) => {
    const kind = detectCodeLineKind(sourceLine, variant)
    const isHighlighted = highlighted.has(index + 1)
    // 只有 add / del / hunk 有底色；terminal 的 command 行不画
    const tinted = kind === 'add' || kind === 'del' || kind === 'hunk'

    if (!tinted && !isHighlighted) {
      return
    }

    const row = document.createElement('i')
    row.style.setProperty('--line-index', String(index))

    if (tinted) {
      row.dataset.lineKind = kind
    }

    if (isHighlighted) {
      row.dataset.highlighted = 'true'
    }

    fragment.append(row)
  })

  rowsLayer.replaceChildren(fragment)
}

function getCodeBlockLanguage(node: ProseMirrorNode): string {
  const params = String(node.attrs.params ?? '').trim()
  return params.split(/\s+/)[0] || 'text'
}

interface CodeLanguagePicker {
  dom: HTMLElement
  setValue: (language: string, meta: CodeLanguageMeta) => void
  destroy: () => void
}

function createLanguagePicker(
  language: string,
  onSelect: (language: string) => void
): CodeLanguagePicker {
  const root = document.createElement('span')
  const trigger = document.createElement('button')
  const triggerText = document.createElement('span')
  const menu = document.createElement('div')
  const search = document.createElement('div')
  const searchInput = document.createElement('input')
  const list = document.createElement('div')
  const normalizedLanguage = normalizeSelectedLanguage(language)
  const languageOptions = commonCodeLanguages.includes(
    normalizedLanguage as (typeof commonCodeLanguages)[number]
  )
    ? commonCodeLanguages
    : [normalizedLanguage, ...commonCodeLanguages]
  let currentLanguage = getSelectLanguageValue(language)
  let isOpen = false

  root.className = 'md-code__lang-picker'
  root.contentEditable = 'false'
  trigger.className = 'md-code__lang md-code__btn md-code__lang-trigger'
  trigger.type = 'button'
  trigger.title = '切换代码语言'
  trigger.setAttribute('aria-label', '切换代码语言')
  trigger.setAttribute('aria-haspopup', 'listbox')
  trigger.setAttribute('aria-expanded', 'false')
  trigger.append(triggerText)
  menu.className = 'md-code__lang-menu'
  menu.hidden = true
  search.className = 'md-code__lang-search'
  searchInput.type = 'search'
  searchInput.placeholder = '搜索'
  searchInput.setAttribute('aria-label', '搜索代码语言')
  list.className = 'md-code__lang-list'
  list.setAttribute('role', 'listbox')
  search.append(searchInput)
  menu.append(search, list)
  root.append(trigger, menu)

  const close = (): void => {
    isOpen = false
    menu.hidden = true
    trigger.setAttribute('aria-expanded', 'false')
    searchInput.value = ''
    renderOptions('')
  }

  const open = (): void => {
    isOpen = true
    menu.hidden = false
    trigger.setAttribute('aria-expanded', 'true')
    renderOptions(searchInput.value)
    window.requestAnimationFrame(() => searchInput.focus())
  }

  const toggle = (): void => {
    if (isOpen) {
      close()
      return
    }

    open()
  }

  const handleDocumentPointerDown = (event: PointerEvent): void => {
    if (!root.contains(event.target as Node | null)) {
      close()
    }
  }

  const renderOptions = (query: string): void => {
    const normalizedQuery = query.trim().toLowerCase()
    const filteredLanguages = languageOptions.filter((optionLanguage) => {
      const meta = getCodeLanguageMeta(optionLanguage)
      return (
        optionLanguage.includes(normalizedQuery) ||
        meta.displayName.toLowerCase().includes(normalizedQuery)
      )
    })

    list.replaceChildren()

    for (const optionLanguage of filteredLanguages) {
      const meta = getCodeLanguageMeta(optionLanguage)
      const option = document.createElement('button')
      option.className = 'md-code__lang-option'
      option.type = 'button'
      option.dataset.value = optionLanguage
      option.setAttribute('role', 'option')
      option.setAttribute('aria-selected', String(optionLanguage === currentLanguage))
      option.textContent = meta.displayName
      option.addEventListener('click', () => {
        currentLanguage = optionLanguage
        onSelect(optionLanguage)
        close()
      })
      list.append(option)
    }

    if (filteredLanguages.length === 0) {
      const empty = document.createElement('span')
      empty.className = 'md-code__lang-empty'
      empty.textContent = '没有匹配的语言'
      list.append(empty)
    }
  }

  trigger.addEventListener('click', toggle)
  searchInput.addEventListener('input', () => renderOptions(searchInput.value))
  searchInput.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      close()
      trigger.focus()
    }
  })
  document.addEventListener('pointerdown', handleDocumentPointerDown)
  renderOptions('')

  return {
    dom: root,
    setValue(nextLanguage, meta) {
      currentLanguage = nextLanguage
      triggerText.textContent = meta.displayName
      renderOptions(searchInput.value)
    },
    destroy() {
      document.removeEventListener('pointerdown', handleDocumentPointerDown)
    }
  }
}

function getSelectLanguageValue(language: string): string {
  const normalized = normalizeSelectedLanguage(language)
  return normalized || 'text'
}

function normalizeSelectedLanguage(language: string): string {
  const normalized = language.trim().toLowerCase()
  return normalized === 'text' || normalized === 'plaintext' ? 'text' : normalized
}
