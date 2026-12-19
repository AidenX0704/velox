import { Suspense, lazy, useMemo, useRef, useState } from 'react'
import 'katex/dist/katex.min.css'
import 'markdown-it-texmath/css/texmath.css'
import 'prosemirror-view/style/prosemirror.css'
import './styles/editor.css'
import type { CursorPosition, EditorMode, MarkdownEditorPreferences } from './model/types'
import { FormatToolbar } from './rich/FormatToolbar'
import { RichMarkdownEditor } from './rich/RichMarkdownEditor'
import { DocumentOutline } from './outline/DocumentOutline'
import { collectHeadingAnchors, type HeadingAnchor } from './rendering/headingAnchors'
import type { SourceMarkdownEditorHandle } from './source/SourceMarkdownEditor'

/**
 * CodeMirror and ProseMirror are ~915 KB and ~720 KB of minified JS. They were
 * imported side by side behind a single lazy boundary, so opening any document
 * paid for both — even though the default mode (`preview-edit`) never touches
 * CodeMirror. The source editor now gets its own chunk and is only fetched
 * when the user actually switches to source mode.
 */
const SourceMarkdownEditor = lazy(() =>
  import('./source/SourceMarkdownEditor').then((module) => ({
    default: module.SourceMarkdownEditor
  }))
)

interface MarkdownEditorProps {
  mode: EditorMode
  dirty: boolean
  content: string
  externalRevision?: number
  settings: MarkdownEditorPreferences
  currentPath?: string
  workspaceRoot?: string | null
  anchorTarget?: string | null
  searchQuery?: string
  searchCaseSensitive?: boolean
  activeSearchMatchIndex?: number
  searchNavigationRequestId?: number
  initialScrollTop?: number
  onSearchMatchCountChange?: (count: number) => void
  onChange: (content: string) => void
  onCursorChange: (position: CursorPosition) => void
  onScrollTopChange?: (scrollTop: number) => void
  onOpenDocumentLink?: (path: string, anchor?: string) => boolean | void | Promise<boolean | void>
  onLinkError?: (message: string) => void
}

export function MarkdownEditor({
  mode,
  dirty,
  content,
  externalRevision = 0,
  settings,
  currentPath,
  workspaceRoot,
  anchorTarget,
  searchQuery = '',
  searchCaseSensitive = false,
  activeSearchMatchIndex = 0,
  searchNavigationRequestId = 0,
  initialScrollTop = 0,
  onSearchMatchCountChange,
  onChange,
  onCursorChange,
  onScrollTopChange,
  onOpenDocumentLink,
  onLinkError
}: MarkdownEditorProps): React.JSX.Element {
  const sourceEditorRef = useRef<SourceMarkdownEditorHandle | null>(null)
  const [sourceVisibleLine, setSourceVisibleLine] = useState(1)
  const headingAnchors = useMemo(() => collectHeadingAnchors(content), [content])
  const sourceActiveHeadingIndex = findHeadingIndexAtOrBeforeLine(headingAnchors, sourceVisibleLine)

  if (mode === 'source') {
    return (
      <div className="editor-mode-shell" data-editor-view="source">
        <FormatToolbar
          onMarkdownFormat={(action) => sourceEditorRef.current?.applyFormat(action)}
        />
        <div className="editor-with-outline">
          <DocumentOutline
            headings={headingAnchors}
            dirty={dirty}
            activeHeadingIndex={sourceActiveHeadingIndex}
            onHeadingSelect={(heading) => sourceEditorRef.current?.scrollToLine(heading.line)}
          />
          <Suspense fallback={<SourceEditorFallback />}>
            <SourceMarkdownEditor
              ref={sourceEditorRef}
              value={content}
              currentPath={currentPath}
              wordWrap={settings.wordWrap}
              showLineNumbers={settings.showLineNumbers}
              fontSize={settings.editorFontSize}
              lineHeight={settings.editorLineHeight}
              onChange={onChange}
              onCursorChange={onCursorChange}
              onScrollRatioChange={() => {
                setSourceVisibleLine(sourceEditorRef.current?.getVisibleLine() ?? 1)
              }}
              initialScrollTop={initialScrollTop}
              onScrollTopChange={onScrollTopChange}
              searchQuery={searchQuery}
              searchCaseSensitive={searchCaseSensitive}
              activeSearchMatchIndex={activeSearchMatchIndex}
              searchNavigationRequestId={searchNavigationRequestId}
              onSearchMatchCountChange={onSearchMatchCountChange}
            />
          </Suspense>
        </div>
      </div>
    )
  }

  return (
    <RichMarkdownEditor
      dirty={dirty}
      content={content}
      externalRevision={externalRevision}
      settings={settings}
      currentPath={currentPath}
      workspaceRoot={workspaceRoot}
      anchorTarget={anchorTarget}
      searchQuery={searchQuery}
      searchCaseSensitive={searchCaseSensitive}
      activeSearchMatchIndex={activeSearchMatchIndex}
      searchNavigationRequestId={searchNavigationRequestId}
      initialScrollTop={initialScrollTop}
      onSearchMatchCountChange={onSearchMatchCountChange}
      onChange={onChange}
      onCursorChange={onCursorChange}
      onScrollTopChange={onScrollTopChange}
      onOpenDocumentLink={onOpenDocumentLink}
      onLinkError={onLinkError}
    />
  )
}

function findHeadingIndexAtOrBeforeLine(anchors: HeadingAnchor[], line: number): number {
  let currentIndex = -1

  for (let index = 0; index < anchors.length; index += 1) {
    if (anchors[index].line > line) {
      break
    }

    currentIndex = index
  }

  return currentIndex
}

/** Placeholder while the CodeMirror chunk is fetched for source mode. */
function SourceEditorFallback(): React.JSX.Element {
  return (
    <div className="editor-loading" aria-label="正在加载源码编辑器">
      <div className="editor-loading-body editor-loading-body--single">
        <div className="editor-loading-column">
          <span />
          <span />
          <span />
          <span />
        </div>
      </div>
    </div>
  )
}
