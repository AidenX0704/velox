# Editor Module

`modules/editor` owns all Markdown editing surfaces. Application layout code should depend on `MarkdownEditor` and shared model types only; it should not import CodeMirror, ProseMirror, Markdown rendering, or editor CSS directly.

Rendered Markdown **styling does not live here** — it lives in `modules/markdown-render`
(see its README). This module only owns editor mechanics.

## Boundaries

- `MarkdownEditor.tsx` composes source and preview-edit modes.
- `source/` adapts CodeMirror for Markdown source editing.
- `preview/` owns read-only preview behavior and code block actions.
- `rich/` adapts ProseMirror for preview editing.
- `markdown/` owns Markdown rendering, language normalization, sanitization, math, tables, task lists, callouts, and code highlighting.
- `rendering/` contains the shared, React-free rendering helpers (code blocks, math, anchors, clipboard actions).
- `services/` contains browser/Electron integration helpers shared across surfaces.
- `styles/` contains editor-only styles (toolbar, outline, search, ProseMirror mechanics). Anything that decides how rendered
  Markdown *looks* belongs in `modules/markdown-render`.

## Extension Rules

- Add Markdown syntax support in `markdown/` first, then expose matching UI in `preview/` or `rich/`.
- Keep Markdown text as the canonical document value passed through `onChange`.
- Share cross-surface actions such as clipboard, code block state, and language aliases through module services/utilities.
- Share cross-surface classes: both rendering surfaces use the `md` root class and the `.md-*` class names documented in
  `modules/markdown-render/README.md`, so a new rendered element gets its styling for free.
- Do not add editor-specific selectors back to `assets/main.css` unless they are application shell layout concerns.
