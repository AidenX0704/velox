# Velox 启动与渲染性能

本文件记录 **冷启动** 的性能基线、根因分析、已落地的修复，以及被否决的方案。
目标是让"双击一个 .md 文件 → 文档可读"这条路径尽可能短。

---

## 1. 怎么测（先测量，再优化）

两个守卫脚本，各自负责一件事：

| 脚本 | 守什么 | 命令 |
|---|---|---|
| `scripts/check-startup-budget.mjs` | **体积**：关键路径上的字节数 | `npm run check:bundle` |
| `scripts/check-cold-start.mjs` | **耗时**：冷启动各阶段的中位数 | `npm run check:coldstart` |

### 1.1 关键路径体积

`check:bundle` 会解析 `out/renderer/assets` 的真实 import 图，算出两条路径：

- **首屏（initial）** — `index.html` 里 entry + modulepreload + stylesheet。
  决定壳子多快出现。
- **文档路径（document path）** — 入口 + 编辑器分块 + 编辑器分块的静态依赖。
  决定"双击 .md → 文档可读"要多久。

同时硬性守住一条：**CodeMirror 分块不得出现在文档路径上**。源码模式用的
CodeMirror（约 915 KB）一旦被静态依赖回编辑器分块，每打开一个文档都会白付
这笔钱。

### 1.2 冷启动耗时

`check:coldstart` 会真的把应用启动 N 次，从主进程日志里解析启动时间线。

- 每次用**独立的 `--user-data-dir`**，保证 profile 是冷的（没有 V8 code cache、
  全新数据库），同时不污染真实用户数据。
- **先跑一次不计入的预热**。构建之后第一次启动读到的文件不在 OS cache 里、
  也没被杀毒软件扫过，那是"构建"的属性而不是"应用"的属性，会盖住我们要测的
  差异。真实使用时应用的代码早就被读过很多次了。
- **必须优雅关闭**。`taskkill /F` 会丢掉 electron-log 还没落盘的缓冲，最后一个
  标记会静默丢失（曾因此让 3/5 次采样缺少 `document-visible`）。
- 传 `--no-background-throttling`。窗口被遮挡时 Chromium 会把后台页面的定时器
  节流到约 1 秒一次、并完全暂停 `requestAnimationFrame`。这是后台窗口的正确
  行为，但会让测量读到 Chromium 的节流策略而不是应用本身。**发布版不带这个
  开关**，只有测量脚本会传。

### 1.3 冷启动预算怎么定的

预算不是拍脑袋定的，是从**三轮独立的 5 次冷启动**里标定出来的：

| 轮次 | `document-visible` 中位数 | 最慢单次 |
|---|---|---|
| 第 1 轮（优化后，未压缩） | 1125.3 ms | — |
| 第 2 轮（优化后，压缩） | 1137.8 ms | 1190.5 ms |
| 第 3 轮（守卫脚本自身） | 1112.7 ms | 1187.8 ms |
| 第 4 轮（守卫脚本自身，标定后） | 1144.1 ms | 1176.9 ms |

四轮优化后中位数：1112.7 / 1125.3 / 1137.8 / 1144.1 ms，全部落在 1083–1191 ms
的区间里。

于是预算定在 `document-visible ≤ 1250ms` / `renderer-ready ≤ 750ms` /
`window-created ≤ 400ms` / `services-ready ≤ 450ms` —— 覆盖 ~±120ms 的运行间
波动，但一个整库的回归或重新引入的阻塞步骤一定会撞线。

**已知局限（必须写下来）**：优化前的基线是 1144.6 ms，**就在这个噪声带里面**。
所以把 payload 优化整个回退掉，这个耗时守卫是抓不到的 —— 它抓的是字节数
预算抓不到的那类问题（阻塞步骤、事件循环被占住）。真正的字节信号由
`check:bundle` 守住。

### 1.4 启动时间线（埋点）

主进程拥有启动时钟，渲染进程的每个里程碑都回传一次，因此所有标记落在**同一条
时间轴**上：

| 标记 | 含义 |
|---|---|
| `app-ready` | Electron 运行时起来 |
| `window-created` | 窗口已建（静态骨架可以画了） |
| `db-ready` / `services-ready` | SQLite、偏好设置、IPC handler 就绪 |
| `renderer-entry` | 入口 bundle 解析并执行完毕 |
| `renderer-first-frame` | React 第一帧提交 |
| `renderer-ready` | 壳子可交互 |
| `renderer-init-ipc` | 初始化那批 IPC 返回 |
| `renderer-content` | 文件内容到达渲染进程 |
| `renderer-editor-chunk` | 编辑器分块下载 + 求值完毕 |
| `renderer-editor-mounted` | ProseMirror 视图建好 |
| `document-visible` | **文档真的画出来了** |

> `document-visible` 是关键指标。`renderer-ready` 只证明壳子出现了，而用户等
> 的是文档。在补上这个标记之前，所有启动优化其实都在优化错误的数字。

---

## 2. 根因与修复

### 2.0 整个发布版从未压缩过（−73% 文档路径）

**这是最大的一笔。**

electron-vite 对 main / preload / renderer 三个构建的默认值都是 `minify: false`
（见 `node_modules/electron-vite/dist/chunks/lib-q6ns0vZr.js`），而项目的
`electron.vite.config.ts` 没有覆盖它。结果是发布出去的包里全是未混淆源码：

- 渲染进程入口 chunk **691 KB**，其中 React DOM 一家就占 540 KB
- 产物总量 **15.9 MB**
- 首屏样式表 186 KB 的 CSS 也没有压缩

冷启动时这些都是要解析的字节。

**修复**：只在生产构建里开启压缩，开发服务器保持可读输出（调试时堆栈仍然有用）。
主进程**故意不压缩** —— 它只有 106 KB，而 `main.log` 是排查线上问题的主要
依据，可读的堆栈比那几毫秒的解析时间值钱。

| | 未压缩 | 已压缩 |
|---|---|---|
| 渲染进程入口 chunk | 691 KB | 256 KB |
| 首屏 JS + CSS | 931 KB | 422 KB |
| 文档路径 JS | 2641 KB | 1190 KB |
| 产物总量 | 15673 KB | 9430 KB |

### 2.1 CodeMirror 出现在默认路径上（−915 KB）

`MarkdownEditor.tsx` 把 `RichMarkdownEditor`（ProseMirror）和
`SourceMarkdownEditor`（CodeMirror）**静态并排导入**，外面只包了一层 `lazy()`，
于是两者永远一起加载。但双击 .md 的默认模式是 `preview-edit`，根本不碰
CodeMirror。

**修复**：源码编辑器单独一个 `lazy()` 边界，CodeMirror 只在切到源码模式时加载。

### 2.2 KaTeX 被打包了两份（−585 KB）

`katex` 的 `exports` map 会给不同导入方不同的构建：ESM 导入方拿到
`dist/katex.mjs`，CommonJS 导入方拿到 `dist/katex.js`。而
`markdown-it-texmath` 是 CommonJS（内部 `require('katex')`），于是两份都进了
bundle —— **585 KB 是同一个库的第二份拷贝**。

**修复**：`electron.vite.config.ts` 里用精确正则 `/^katex$/` 把所有导入方钉到
同一个构建。正则必须精确匹配：普通别名会连 `katex/dist/katex.min.css` 一起
吞掉。

> 两个构建的导出形状完全一致（都只有 `renderToString` 等具名导出，没有
> `default`），所以换构建不改变调用方式。

### 2.3 设置面板与工作区树在入口 chunk 里（−85 KB）

`SettingsPanel`（50 KB 源码）和 `WorkspaceTree` 只在用户主动打开时才需要，却
被 `MainLayout` 静态导入，于是它们的 JS 在第一帧之前就要解析。

**修复**：两者都改成 `lazy()`，各自带 Suspense 兜底。

### 2.4 `electron-updater` 在 `app.whenReady()` 之前就被加载

`updater-service.ts` 顶层 `import { autoUpdater } from 'electron-updater'`，
而 `create-app.ts` 顶层导入它 —— 于是这棵依赖树在窗口存在之前就解析完了，
直接计入 `app-ready`。

**修复**：改成动态 `import()`，且推迟到文档可见之后再加载。

> 坑：`electron-updater` 是 CommonJS，动态 import 时命名导出的位置取决于打包器
> 的 interop，直接取 `module.autoUpdater` 会得到 `undefined`，然后
> `autoUpdater.logger = logger` 抛 "cannot set properties of undefined"。
> 必须同时兜底 `module.default.autoUpdater`。

### 2.5 主进程在文档取回的关键窗口里干重活

主进程是 Electron 的 **browser process**：渲染进程的合成、IPC 都要经过它。
在"壳子已就绪 → 文档取回"这几百毫秒里，主进程必须空着。

**修复**：菜单与更新器的安装从 `renderer-ready` 推迟到 **document-visible**，
并保留 3 秒兜底（万一文档一直没就绪，菜单仍会出现）。

### 2.6 打开文件时的同步数据库写入

`DocumentService.openPath` 同步执行 `recordOpen` + `recordImport`，后者把
**整篇文档内容**作为 blob 写进 SQLite，还包在事务里。这段在 IPC 响应之前，
直接推迟内容返回给渲染进程。

**修复**：改成写后（write-behind）——先回复内容，再在下一个 tick 落库。

### 2.7 shiki 语法注册阻塞编辑器挂载

代码块节点视图在创建时同步调用 `highlightCodeSync`。语法没就绪时它会触发
`ensureLanguage`，而 `createHighlighterCoreSync()` + `loadLanguage()` 是**同步
的**——于是注册一个语法会把正在挂载的编辑器卡住几百毫秒。

**修复**：取到语法后先 `requestIdleCallback` 让出主线程，再注册。代码块在语法
到达前本来就显示为纯文本，视觉上无差别。

### 2.8 冷启动会打开一个已经不存在的文件

`session.getLastDocument()` 返回上次打开的文档，不管文件还在不在。文件被删或
移动之后，每次冷启动都会去开一个不存在的路径，弹一条红色错误。

**修复**：返回之前校验文件确实存在。

---

## 3. 被否决的方案（别再试一遍）

| 想法 | 结果 | 结论 |
|---|---|---|
| 启动时预取编辑器分块（`import()` 提前触发） | `renderer-ready` 从 ~600ms 恶化到 1110–1703ms | **否决**。分块的**求值**也在渲染主线程上。提前拉取不是并行，是把解析成本搬进了首帧窗口。 |
| 把 `services-ready` > 600ms 的样本当成噪声 | 12 次真实样本里，`services-ready` ≤ 600ms 时 `renderer-ready` 均值 646ms，> 600ms 时 3619ms | **是真实信号**，主进程与渲染进程抢 CPU。 |
| 抽出设置面板的 CSS，让首屏样式表变小 | 设置面板的 CSS 和 `main.css` 混在一起，抽取会动到整套设计令牌 | **暂缓**。首屏 CSS 在本地磁盘上解析只占几十毫秒，收益远小于风险。 |
| 把 KaTeX 改成"文档里有数学公式才加载" | `markdown-it-texmath` 的 engine 是同步注入的，要异步就得重写整个解析管线 | **暂缓**。可省约 260 KB（未压缩口径），但属于功能改动，风险大于收益。 |
| `prosemirror-tables`（72 KB）按需加载 | 表格节点 schema 是编辑器启动时静态定义的 | **不可行**。 |
| 连主进程一起压缩 | 主进程只有 106 KB，收益是几毫秒的解析时间 | **不做**。`main.log` 是排查线上问题的主要依据，可读的堆栈比那几毫秒值钱。渲染进程与 preload 压缩，主进程保持可读。 |
| 用 `--no-background-throttling` 改善真实体验 | Chromium 对被遮挡窗口的节流是**正确行为**，不该在发布版里关掉 | **只在测量时开**。开关本身留在代码里，由测量脚本传入。 |

---

## 4. 现状与结论

### 4.1 体积（`npm run check:bundle`）

| 路径 | 优化前 | 优化后 | 变化 |
|---|---|---|---|
| 首屏 JS | 827 KB | 289 KB | −65% |
| 首屏 JS + CSS | 1014 KB | 422 KB | −58% |
| **文档路径 JS** | **4125 KB** | **1190 KB** | **−71%** |
| 产物总量 | 15996 KB | 9430 KB | −41% |

### 4.2 耗时（`npm run check:coldstart`，5 次冷启动中位数）

| 阶段 | 基线 | 优化后 |
|---|---|---|
| Electron 进程启动 | 102.7 ms | 102.2 ms |
| 建窗口 | 234.1 ms | 247.9 ms |
| SQLite + IPC 就绪 | 258.4 ms | 269.1 ms |
| 渲染进程启动 + 入口 bundle | 593.1 ms | 626.4 ms |
| React 第一帧 | 595.6 ms | 628.8 ms |
| 初始化 IPC 往返 | 638.7 ms | 671.3 ms |
| 文件内容到达 | 652.3 ms | 684.4 ms |
| 编辑器分块就绪 | 716.6 ms | 728.9 ms |
| 编辑器挂载（ProseMirror） | 1001.3 ms | 1027.5 ms |
| **文档可见** | **1144.6 ms** | **1137.8 ms** |

优化后另有两次独立复测（守卫脚本自身跑的第三轮）：中位 **1112.7 ms**、单次最慢
1187.8 ms。三轮优化后中位数：1112.7 / 1125.3 / 1137.8 ms。

**结论要说清楚：体积降了 71%，这台机器上的冷启动耗时基本没变（基线 1144.6ms →
优化后 1137.8ms，差 −7ms，在 ±40ms 的运行间波动之内）。**

这不是测量问题，是**瓶颈不在 payload**：

- 冷启动的 ~1140ms 里，约 340ms 是 Chromium 渲染进程自己起来（固定成本），
  约 120ms 是 Electron 主进程与窗口创建（固定成本），约 290ms 是 ProseMirror
  建视图（应用代码），约 140ms 是首帧绘制。其余才是 JS/CSS 解析与 IPC。
- 这些分块从**本地磁盘**读（OS page cache 已热），1 MB 的 JS 在这台机器上解析
  只要几十毫秒。换成慢磁盘或低端 CPU，同样的削减会明显得多。

所以这一轮的价值是：

1. **把 payload 降到原来的 29%**——安装包、增量更新、内存占用、慢机器上的
   启动时间都直接受益，并且给后续功能留出了空间。
2. **修掉了几个真正会咬人的缺陷**：双份 KaTeX、源码模式才会用到的 CodeMirror
   出现在默认路径、打开文件时同步写整篇文档进 SQLite、语法注册卡住编辑器挂载、
   冷启动去打开一个已被删除的文件。
3. **把测量补上了**——`document-visible` 之前根本没有埋点，所有启动优化都在
   优化一个错误的数字。现在每一段都能看见。

### 4.3 下一步（按预估收益排序）

1. **编辑器挂载 ~290ms**。目前最大的一块应用代码开销。方向：代码块节点视图
   懒初始化（现在每个代码块都会建一套语言选择器 DOM + MutationObserver +
   全局高亮监听）；`collectHeadingAnchors` 等首帧用不上的计算挪出挂载路径。
2. **初始化 IPC 往返 ~40ms**。四个并行查询合并成一次。
3. **首帧之后到文档可见的 ~140ms**。代码块高亮、图片解析、mermaid 都在这里。
4. **首屏 CSS 133 KB**。仍然阻塞首次绘制；把 `main.css` 按"壳子 / 编辑器 /
   设置"切成三份，后两份跟着各自的 lazy chunk 走。
5. 剩下的都是固定成本（Chromium 启动），除非换启动方式，否则动不了。
