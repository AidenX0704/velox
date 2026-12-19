import katex from 'katex'

/**
 * 公式渲染（KaTeX）。
 *
 * 编辑态与只读预览共用同一套输出，保证两处排版一致；失败时退回源码，
 * 让用户至少能看到自己写了什么。
 */
export function renderMathHtml(tex: string, displayMode: boolean): string {
  const source = tex.trim()

  if (!source) {
    return ''
  }

  try {
    return katex.renderToString(source, {
      displayMode,
      throwOnError: false,
      strict: false,
      trust: false,
      output: 'html'
    })
  } catch {
    return ''
  }
}
