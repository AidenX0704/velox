## 五、代码块

行内代码 `npm run lint:design` 使用单层浅底，不加描边。代码块改为**行式结构**。

```ts title="pipeline.ts" {3}
export const useMarkdownTokens = () => {
  const mode = usePref('colorMode')
  const tokens = readTokens('--md-*') // 只读令牌层
  return { mode, tokens, dark: true }
}
```

**diff** 与**高亮行**：

```diff title="tokens.css"
@@ -18,7 +18,9 @@
- --md-flow-body: 0.9em;
+ --md-flow-body: 0.78em;
  --md-flow-block: 1.2em;
```

```bash
$ npm run lint:design
✓ design guard 通过（12 个样式表，48 个源文件）
```

## 六、表格

| 分组 | 命名 | 条数 | 说明 |
| --- | --- | :-: | --- |
| base 表面 | `--surface-*` | 5 | 明度台阶分层，禁止纯黑 |
| base 文本 | `--text-*` | 4 | 三级墨色，正文对比度 ≥ 7:1 |
| base 强调 | `--accent-*` | 2 | 填充与文本分离 |
| base 状态 | `--success` 等 | 4 | 成功 / 警告 / 危险 / 重要 |
| md 表面 | `--md-surface-*` | 11 | 纸面、代码底、引用底 |
| md 文本 | `--md-text-*` | 5 | 正文 / 次级 / 弱化 |
| md 线条 | `--md-line-*` | 7 | 发丝线 |
| md 标记 | `--md-mark-bg` 等 | 7 | 高亮、插入、删除 |
| md 提示块 | `--md-callout-*` | 5 | GitHub 五种提示块 |
| md 排版 | `--md-size-*` | 27 | 字号 / 行高 / 字重 |

## 九、公式与脚注

行内公式 $E = mc^2$ 与块级公式共用同一套数学字体。

$$
\frac{\partial f}{\partial x} = \frac{\partial f}{\partial y} = -\frac{z}{\sqrt{x^2 + y^2}}
$$
