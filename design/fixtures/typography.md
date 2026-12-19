# Markdown 渲染设计令牌

这套令牌定义了 Velox 实时预览的**全部排印决策**：纸面、墨色、层级、节奏、代码与图表。组件样式里不再出现任何字面色值——换主题、换字号、换品牌色，都只改令牌。==标记==、<ins>新增</ins>、~~删除~~、<u>下划线</u>、*斜体*、**粗体**、`inline_code()`、<kbd>Ctrl</kbd> + <kbd>K</kbd>、<var>velocity</var>、<samp>output</samp>、<abbr title="Application Programming Interface">API</abbr>、H<sub>2</sub>O、E<sup>2</sup>、[外部链接](https://velox.app) 与 [内部文档](./design.md) 共享同一套行内规则。

## 一、层级与节奏

### 三级标题 H3

标题使用固定模数比（≈1.25），不随窗口宽度插值；正文测量宽度锁定在 `68ch`。

#### 四级标题 H4

正文采用 `text-wrap: pretty` 避免孤字，标题采用 `text-wrap: balance` 保持均衡。

##### 五级标题 H5

H5 仍与正文同号，仅靠字重与留白区分。

###### 六级标题 H6

H6 使用字距放大与次级墨色，作为分组标签而非标题。

## 二、列表

- 无序列表，标记使用强调色
- 嵌套层级
  - 二级：圆点
  - 三级：方点
    - 四级内容

1. 有序列表
2. 嵌套有序列表
   1. 字母序
   2. 罗马序
      1. 最深一层

- [x] 已完成的任务
- [ ] 待办的任务
- [ ] 带子项的任务

## 三、引用

> 排印的本质是让内容隐形。层级靠明度台阶而不是描边，间距靠节奏而不是分割线。

> 引用可以嵌套，但嵌套引用退回透明底，只保留左边线：
>
> > 第二层引用，用于旁证。

## 四、提示块

五种提示块对应 GitHub 的 `[!NOTE]` / `[!TIP]` / `[!IMPORTANT]` / `[!WARNING]` / `[!CAUTION]`。

> [!NOTE]
> 中性提示，用于补充上下文与操作指引，不打断阅读节奏。

> [!TIP]
> 可执行的小技巧，通常一句话就能说清。

> [!WARNING]
> 可能被忽略、但会导致结果错误的信息。

> [!CAUTION]
> 会造成不可逆后果的操作前必读。

> [!IMPORTANT]
> 核心结论，建议在阅读时停下来。

## 五、代码块

行内代码 `npm run lint:design` 使用单层浅底，不加描边。代码块改为**行式结构**——行号与文本同行，于是 diff、高亮行、终端提示符、折叠、自动换行都能落在同一套 DOM 上，不需要为每种代码块再写一套壳。

```ts title="src/renderer/src/modules/editor/markdown/pipeline.ts" {3}
export const useMarkdownTokens = () => {
  const mode = usePref('colorMode')
  const tokens = readTokens('--md-*') // 只读令牌层
  return { mode, tokens, dark: true } // 暗色补偿：字重 −40
}
```

**diff** 与**高亮行**：新增/删除用成功/危险色的低透明底，行首 `+` / `-` 符号不参与选区；高亮行用左侧强调色竖条。

```diff title="src/renderer/src/styles/tokens.css"
@@ -18,7 +18,9 @@
---md-flow-body: 0.9em;
+--md-flow-body: 0.78em;
 --md-flow-block: 1.2em;
```

**终端会话**变体：提示符走强调色；**折叠**与**自动换行**是代码块头部的两个开关。

```bash
$ npm run lint:design
✓ design guard 通过（12 个样式表，48 个源文件）
```

## 六、表格

| 分组 | 命名 | 条数 | 说明 |
| --- | --- | :-: | --- |
| base 表面 | `--surface-*` | 5 | 明度台阶分层，禁止纯黑 |
| base 文本 | `--text-*` | 4 | 三级墨色，正文对比度 ≥ 7:1 |
| base 强调 | `--accent-*` | 2 | 填充与文本分离，单独控制对比度 |
| base 状态 | `--success` 等 | 4 | 成功 / 警告 / 危险 / 重要 |
| md 表面 | `--md-surface-*` | 11 | 纸面、代码底、引用底、提示块底 |
| md 文本 | `--md-text-*` | 5 | 正文 / 次级 / 弱化 / 强调 / 行内代码 |
| md 线条 | `--md-line-*` | 7 | 发丝线，层级靠明度而非描边 |
| md 标记 | `--md-mark-bg` 等 | 7 | 高亮、插入、删除、下划线、按键 |
| md 提示块 | `--md-callout-*` | 5 | 对应 GitHub 五种提示块 |
| md 排版 | `--md-size-*` | 27 | 字号 / 行高 / 字重 / 字距 |
| md 间距 | `--md-space-*` | 18 | 8 级标尺 + 块级节奏 |
| md 语法 | `--md-syntax-*` | 11 | 浅深两套，shiki 主题映射 |

## 七、图示与媒体

> 图 1 · 令牌分层：base → md → 组件，依赖单向向下

## 八、折叠与定义

<details>
<summary>展开查看渲染细则</summary>

折叠块使用「表面台阶 + 内嵌发丝线」代替描边，展开时箭头旋转 90°，动效 140ms。

- 不占用边框预算
- 与暗色补偿规则一致

</details>

## 九、公式与脚注

行内公式 $E = mc^2$ 与块级公式共用同一套数学字体。

$$
\frac{\partial f}{\partial x} = \frac{\partial f}{\partial y} = -\frac{z}{\sqrt{x^2 + y^2}}
$$

脚注引用[^1]会在文末生成脚注区[^2]，行内与文末使用同一枚强调色。

---

## 脚注

[^1]: 脚注引用使用上标锚点，hover 时展示目标文档段落。

[^2]: 文末脚注区以发丝线分隔，字号 0.9em，墨色降一级。
