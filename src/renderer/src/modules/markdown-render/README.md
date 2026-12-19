# markdown-render · Markdown 渲染样式模块

Markdown 渲染样式的**唯一来源**。预览栏、富编辑器、导出所用的样式全部来自这里，
与编辑器外壳（工具栏、大纲、搜索）完全解耦。

设计规格：`docs/design/markdown-render-tokens.html`（渲染令牌 v1）。

```
tokens.css    渲染语义令牌 --md-*
content.css   .md 组件层：结构 + 排印，只引用 --md-*
surface.css   容器层：把 .md 接到预览栏 / 富编辑器
index.css     入口（= 上面三个的顺序）
```

## 分层与依赖

```
base 调色板  styles/tokens.css        --surface-* / --text-* / --success …
      ↓      只读依赖
渲染令牌     tokens.css               --md-surface-* / --md-text-* / --md-size-* …
      ↓      只读依赖
组件层       content.css              .md / .md-code / .md-table / .md-callout …
      ↓
容器层       surface.css              .markdown-preview / .preview-edit-prosemirror
```

规则只有一条：**组件层不出现字面色值**。需要新颜色就在 `tokens.css` 里加一条
`--md-*`，不在 `content.css` 里写 `#rrggbb`。`npm run lint:design` 会强制这一点。

## DOM 契约

渲染根是 `.md`。两个渲染面都挂这个类，所以同一套规则同时生效：

| 渲染面 | 根元素 |
| --- | --- |
| 只读预览（导出、最近文件预览） | `article.md.markdown-preview` |
| 富编辑器预览 | `div.preview-edit-prosemirror > div.ProseMirror.md` |

主要类名：

| 类名 | 用途 |
| --- | --- |
| `.md` | 渲染根，负责字号/行高/墨色/测量宽度 |
| `.md-code` | 代码块外壳，`data-code-variant="code\|terminal\|diff"` |
| `.md-code__head` / `__file` / `__lang` / `__btn` / `__body` | 代码块头部与主体 |
| `.md-code__line` / `__no` / `__text` / `__sign` | 逐行代码（只读预览） |
| `.md-code__gutter` / `__stage` / `__highlight` / `__editor` | 可编辑代码块（富编辑器） |
| `.md-table-wrap` / `.tableWrapper` | 表格容器：圆角、发丝外框、横向滚动；`.md-table-wrap--tall` 为长表变体 |
| `.md-table` | 表格本体；`.md-table--zebra` / `--key` 为变体。表格的视觉规则挂在 `.md table` 上，因为富编辑器的表格由 prosemirror-tables 自建 DOM，不带类名 |
| `.md-callout` + `--note\|tip\|warning\|caution\|important` | 提示块 |
| `.md-details` / `.md-details__body` | 折叠块 |
| `.md-diagram` | 图表容器 |
| `.md-math` / `.md-math__block` / `.md-frac` | 公式 |
| `.md-badge` | 行内徽标 |

## 自定义渲染样式

两种做法，可以叠加。

### 1）只改令牌 —— 整体换肤

放到设置面板「预览 → 自定义 CSS」（写入 `preferences.customPreviewCss`），
这一段会被注入到两个渲染面内部：

```css
:root {
  --md-measure: 74ch;                 /* 更宽的阅读列 */
  --md-size-body: 17px;               /* 更大的正文 */
  --md-font: 'Source Han Serif SC', serif;
  --md-surface-code: #f3f1ec;
  --md-line-quote: #d9c9a8;
  --md-radius-code: 4px;
}
```

暗色想单独调整，覆盖同名令牌即可：

```css
:root[data-color-mode='dark'] {
  --md-surface-code: #12100e;
}
```

### 2）改组件 —— 挑着改

```css
.md h2 {
  box-shadow: none;                   /* 去掉 h2 的下发丝线 */
  border-bottom: 2px solid var(--md-line);
}

.md-code__head {
  display: none;                      /* 不要代码块头部 */
}
```

## 已知差异（有意为之）

- 富编辑器不能渲染原始 HTML（`markdown-it` 以 `html: false` 解析），因此
  `<details>`、`<kbd>`、`<ins>`、`<abbr>` 这类写法在**编辑态**显示为字面文本；
  导出与只读预览走 `remark + rehype-raw`，这些标签是正常渲染的。
- 可编辑代码块是「一整块可编辑文本 + 高亮层」，没有逐行元素，所以 diff 行底色
  落在高亮层的 `span.line` 上（块级化后与原设计逐行等价），行首 `+`/`-` 符号由
  源码本身提供，不做额外的装饰性插入。
