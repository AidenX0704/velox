/**
 * 代码块 DOM 骨架。
 *
 * 结构与文档设计稿一致（docs/design/markdown-render-tokens.html 第五节）：
 *
 *   figure.md-code
 *     div.md-code__head        文件名 · 语言 · 开关 · 复制
 *     pre.md-code__body        gutter（行号） + stage（代码本体）
 *
 * 只读预览和富编辑器共用这套外壳，唯一的差别是 stage 里装什么：
 * 预览装逐行 <ol>，编辑器装「高亮层 + 可编辑层」。
 */

export interface CodeBlockShell {
  dom: HTMLElement
  head: HTMLElement
  fileSlot: HTMLElement
  langSlot: HTMLElement
  actions: HTMLElement
  wrapButton: HTMLButtonElement
  foldButton: HTMLButtonElement
  copyButton: HTMLButtonElement
  body: HTMLElement
  gutter: HTMLElement
  stage: HTMLElement
}

interface CreateCodeBlockShellOptions {
  /** 再挂一个类名，用来区分只读预览 / 富编辑器。 */
  extraClassName?: string
  /** 富编辑器用 editor：外壳带 gutter + stage。 */
  variant?: 'preview' | 'editor'
}

export function createCodeBlockShell(options: CreateCodeBlockShellOptions = {}): CodeBlockShell {
  const { variant = 'editor' } = options
  const dom = document.createElement('figure')
  const head = document.createElement('div')
  const fileSlot = document.createElement('span')
  const langSlot = document.createElement('span')
  const spacer = document.createElement('span')
  const actions = document.createElement('span')
  const wrapButton = document.createElement('button')
  const foldButton = document.createElement('button')
  const copyButton = document.createElement('button')
  const body = document.createElement('div')
  const gutter = document.createElement('span')
  const stage = document.createElement('span')

  dom.className = ['md-code', options.extraClassName].filter(Boolean).join(' ')
  dom.dataset.variant = variant
  head.className = 'md-code__head'
  head.contentEditable = 'false'
  fileSlot.className = 'md-code__file'
  fileSlot.hidden = true
  langSlot.className = 'md-code__lang'
  spacer.className = 'md-code__spacer'
  actions.className = 'md-code__actions'

  wrapButton.className = 'md-code__btn md-code__btn--wrap'
  wrapButton.type = 'button'
  wrapButton.textContent = '自动换行'
  wrapButton.title = '自动换行'
  wrapButton.setAttribute('aria-pressed', 'false')

  foldButton.className = 'md-code__btn md-code__btn--fold'
  foldButton.type = 'button'
  foldButton.textContent = '折叠'
  foldButton.title = '折叠代码'

  copyButton.className = 'md-code__btn md-code__btn--copy'
  copyButton.type = 'button'
  copyButton.dataset.codeAction = 'copy'
  copyButton.title = '复制代码'
  copyButton.setAttribute('aria-label', '复制代码')
  copyButton.textContent = '复制'

  body.className = 'md-code__body'
  gutter.className = 'md-code__gutter'
  gutter.setAttribute('aria-hidden', 'true')
  stage.className = 'md-code__stage'

  actions.append(wrapButton, foldButton, copyButton)
  head.append(fileSlot, langSlot, spacer, actions)
  body.append(gutter, stage)
  dom.append(head, body)

  return {
    dom,
    head,
    fileSlot,
    langSlot,
    actions,
    wrapButton,
    foldButton,
    copyButton,
    body,
    gutter,
    stage
  }
}
