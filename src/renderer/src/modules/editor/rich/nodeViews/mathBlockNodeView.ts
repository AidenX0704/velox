import type { Node as ProseMirrorNode } from 'prosemirror-model'
import type { NodeView } from 'prosemirror-view'
import { renderMathHtml } from '../../rendering/mathRenderer'

/**
 * 块级公式。
 *
 * 渲染成 KaTeX 之后仍然可编辑：源码放在下面一层，节点被选中或光标进入时
 * 显示（`:focus-within`），其余时候只显示排版结果。
 */
export function createMathBlockNodeView(initialNode: ProseMirrorNode): NodeView {
  let currentNode = initialNode
  const dom = document.createElement('div')
  const renderLayer = document.createElement('div')
  const sourceLayer = document.createElement('pre')

  dom.className = 'md-math__block'
  dom.dataset.mathBlock = 'true'
  renderLayer.className = 'md-math__render'
  renderLayer.contentEditable = 'false'
  renderLayer.setAttribute('aria-hidden', 'true')
  sourceLayer.className = 'md-math__source'

  dom.append(renderLayer, sourceLayer)
  renderMath()

  function renderMath(): void {
    renderLayer.innerHTML = renderMathHtml(currentNode.textContent, true)
    dom.dataset.mathEmpty = String(currentNode.textContent.trim() === '')
  }

  return {
    dom,
    contentDOM: sourceLayer,
    update(nextNode) {
      if (nextNode.type !== initialNode.type) {
        return false
      }

      currentNode = nextNode
      renderMath()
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

      if (target === sourceLayer || sourceLayer.contains(target)) {
        return false
      }

      return true
    }
  }
}
