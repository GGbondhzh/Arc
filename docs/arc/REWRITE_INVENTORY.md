# Arc 独立重写盘点清单（Skill · Studio 页面 · UI 可复用资产）

> **盘点方式**：基于 `~/Arc` 与 `~/Arc-ui` 真实源码逐文件实测（不凭印象），供 `REWRITE_PLAN.md` 决策保留 / 重写 / 后置 / 丢弃使用。
> **核心定位基准**：Arc 聚焦 **「长篇叙事作者工作台」**（真相文件拥有事实 · Agent 拥有推理 · 作者拥有最终决策）。

---

## 一、内置 Skill 全清单（共 21 个核心 Skill + 1 个根入口 Skill）

所有内置 Skill 均以纯 Markdown（`SKILL.md` + 可选 `references/*.md`）存于 `packages/core/skills/<id>/`（及根 `skills/SKILL.md`），由 `packages/core/src/skills/{builtin-loader,activations,registry}.ts` 按 `WorkProfile.requiredSkillIds` / `recommendedSkillIds` 与 `WorkManifest.metadata.creationKind` 激活。**Skill 本身只注入方法论指导（Prompt Guidance），不直接持有写文件权限**。

### 1.1 长篇核心与治理相关（建议保留 / 精简重写）

| Skill ID | 位置与引用数 | 用途（实测 frontmatter） | 依赖的上下文与工具 | 重写版保留难度 | 建议决策 |
|---|---|---|---|---|---|
| `inkos-long-writing` | `packages/core/skills/inkos-long-writing` (`refs=4`) | 长篇小说的场景构造、人物因果、信息释放与连载节奏 | `StoryTruth`、大纲、前文摘要、`longform` 写作 worker | **低**（纯方法论 Markdown，改写为 Arc 术语即可） | **保留（MVP 必留）** |
| `inkos-story-review` | `packages/core/skills/inkos-story-review` (`refs=1`) | 按题材、目标读者和用户标准审稿，展示具体问题并协作修订 | 章节草稿、题材规范、审稿/修订工具 | **低**（可与 Arc 四维确定性审计 + LLM Judge 协同） | **保留（MVP 必留）** |
| `inkos-story-deslop` | `packages/core/skills/inkos-story-deslop` (`refs=1`) | 识别并修复空泛、模板化、总结腔等 AI 写作痕迹，保留作者声音 | 章节正文、作者文风规则（`AuthorMemory`） | **低**（纯提示词方法论） | **保留（MVP 必留）** |
| `inkos-story-import` | `packages/core/skills/inkos-story-import` (`refs=1`) | 导入已有小说、逆向重建设定与续写工程 | 外部 TXT/MD 正文导入工具、正典抽取管线 | **中**（需对接 Arc 结构化 `StoryTruth` 逆向抽取） | **后置（Phase 2）** |
| `inkos-continuation-writing` | `packages/core/skills/inkos-continuation-writing` (`refs=0`) | 从导入正文重建正典与运行时状态，在续写边界内创作 | `creationKind="continuation"`、`story-import` 产物 | **中**（依赖导入重建 `StoryTruth`） | **后置（Phase 2）** |
| `inkos-fanfic-writing` | `packages/core/skills/inkos-fanfic-writing` (`refs=0`) | 基于外部正典创作同人，管理正典边界与允许偏离 | `creationKind="fanfic"`、外部正典文件 | **中**（复用 `StoryTruth` 即可承载正典约束） | **后置（Phase 2）** |
| `inkos-spinoff-writing` | `packages/core/skills/inkos-spinoff-writing` (`refs=0`) | 从既有 Work 正典派生番外，共享母本事实 | `creationKind="spinoff"`、母本 Work 真相 | **中**（需跨书引用只读母本真相） | **后置（Phase 2）** |
| `inkos-imitation-writing` | `packages/core/skills/inkos-imitation-writing` (`refs=0`) | 从参考文本提取可迁移文体方法建立风格指纹 | `creationKind="imitation"`、`StyleRules` / `AuthorMemory` | **低**（仅产出风格指南，不改故事事实） | **后置（Phase 2）** |
| `inkos-long-story-analysis` | `packages/core/skills/inkos-long-story-analysis` (`refs=1`) | 长篇小说拆稿、文风分析与可迁移机制提炼 | 导入参考长文本、分析输出 | **低**（纯阅读分析提示词） | **后置（Phase 2）** |

### 1.2 长尾多模态 / 跨品类 Skill（非 Arc 长篇核心，建议丢弃或长期后置）

| Skill ID | 位置与引用数 | 用途（实测 frontmatter） | 依赖的上下文与工具 | 重写版保留难度 | 建议决策 |
|---|---|---|---|---|---|
| `inkos-long-market-research` | `packages/core/skills/inkos-long-market-research` (`refs=1`) | 长篇网文市场、榜单与平台趋势研究 | 外部搜索（`research-search` / Radar） | **中**（强依赖外部搜索与榜单抓取） | **丢弃** |
| `inkos-short-writing` | `packages/core/skills/inkos-short-writing` (`refs=1`) | 商业短篇一次写完、整篇审改与包装 | `short-fiction` WorkProfile | **低**（但偏离长篇状态一致性主战场） | **丢弃** |
| `inkos-short-story-analysis` | `packages/core/skills/inkos-short-story-analysis` (`refs=1`) | 商业短篇拆稿、情绪链与反转机制分析 | 短篇参考文本 | **低** | **丢弃** |
| `inkos-short-market-research` | `packages/core/skills/inkos-short-market-research` (`refs=1`) | 商业短篇市场与移动端阅读趋势研究 | 外部搜索 | **中** | **丢弃** |
| `inkos-sales-package-review` | `packages/core/skills/inkos-sales-package-review` (`refs=0`) | 核对短篇简介、卖点和封面说明能否交付成稿 | 短篇成稿 + 封面说明 | **低** | **丢弃** |
| `inkos-script-writing` | `packages/core/skills/inkos-script-writing` (`refs=2`) | 小说/创意到可演剧本、短剧改编方法 | `script` WorkProfile | **中** | **丢弃** |
| `inkos-storyboard` | `packages/core/skills/inkos-storyboard` (`refs=1`) | 剧本到可拍/可画/可生图分镜拆解 | `storyboard` WorkProfile、生图提示词 | **中** | **丢弃** |
| `inkos-interactive-film` | `packages/core/skills/inkos-interactive-film` (`refs=1`) | 互动影游剧情树、变量旗标与多结局 | `interactive-film` 图引擎、SQLite、ReactFlow | **高**（整套独立图谱与播放引擎） | **丢弃** |
| `inkos-play-world` | `packages/core/skills/inkos-play-world` (`refs=1`) | 开放世界与分支互动推进方法 | `PlayStore` / `PlayDB`（SQLite）、HUD | **高**（独立互动引擎与持久化） | **丢弃** |
| `inkos-play-illustration` | `packages/core/skills/inkos-play-illustration` (`refs=0`) | 互动世界场景与实体插画生成 | `createPlayImageTool`、生图模型配置 | **高**（强依赖生图供应商与 Play 状态） | **丢弃** |
| `inkos-story-cover` | `packages/core/skills/inkos-story-cover` (`refs=2`) | 作品封面设计与生成 | `COVER_PROVIDER_PRESETS`、生图密钥 | **中**（独立生图供应商体系） | **后置 / 丢弃** |
| `inkos-translation` | `packages/core/skills/inkos-translation` (`refs=1`) | 长文任意语言互译、术语表与分段续跑 | `translation` worker、术语表、分段断点 | **高**（整套独立翻译管线） | **丢弃** |
| `inkos`（根入口） | `skills/SKILL.md` (`refs=0`) | InkOS Pi-agent 总入口说明（面向 OpenClaw/外部 Agent） | InkOS 全局能力描述 | **低** | **重写为 `arc/SKILL.md`** |

> **Skill 盘点结论**：22 个内置 Skill 中，**仅 3 个是 Arc 长篇 MVP 核心**（`long-writing`、`story-review`、`story-deslop`），6 个属于长篇衍生/导入（Phase 2 后置），其余 **12 个跨品类/多模态 Skill 在重写版可直接丢弃**，砍掉 80%+ 无关复杂度。

---

## 二、Studio 全部页面 & 侧边栏入口清单（共 25 个页面组件）

### 2.1 页面清单（对照 `packages/studio/src/pages/*.tsx` 与 `App.tsx`）

| 页面文件 | 路由（`use-hash-route.ts`） | 来源 | 当前职责 | 重写版建议 | 理由 |
|---|---|---|---|---|---|
| `Dashboard.tsx` | `#/` | **上游原有 → Arc 重塑** | Arc 作者工作台（真相、6 阶段管线、审计、提案确认/拒绝/撤销、自动刷新、SSE、套餐模型状态） | **保留（核心首页）** | Arc 价值核心承载面 |
| `ArcEvalPage.tsx` | `#/arc-eval` | **Arc 新增** | 一致性评测触发、历史记录、回归集守卫、RSI 白名单晋级门、Judge 状态标注 | **保留（MVP 必留）** | 评测与 RSI 闭环可视入口 |
| `ChapterReader.tsx` | `#/chapter`（内部态） | 上游原有 | 单章阅读、手动编辑、版本历史、重写 | **保留并简化** | 作者必看/必改章节正文（改动后触发 `ARC_HUMAN_EDITED` 保护） |
| `TruthFiles.tsx` | `#/truth`（内部态） | 上游原有 | Markdown 真相文件浏览与编辑 | **重写为结构化 Truth Inspector** | 改为直接检视 `story_truth.json`（只读浏览 + 通过提案修改，不绕过 `persistTruth`） |
| `ServiceListPage.tsx` | `#/services` | 上游原有 | 模型服务商列表与连接状态 | **保留并精简** | 支持 API 服务商 + 本地 CLI 套餐后端（`claude-cli` / `agy`）切换 |
| `ServiceDetailPage.tsx` | `#/services/:id` | 上游原有 | 单个服务商 BaseURL / Key / 模型测试 | **保留并精简** | 配合 `ServiceListPage` |
| `ProjectSettings.tsx` | `#/settings` | 上游原有 | 项目语言、默认模型、通知等设置 | **保留并精简** | 仅保留语言、默认模型后端、作者偏好（`AuthorMemory`）与单章预算上限 |
| `BookCreate.tsx` | `#/book/new`（走 Chat） | 上游原有 | 新建书籍（当前实际走 `ChatPage mode="book-create"`） | **重写为轻量表单** | 1 屏填书名/题材/种子真相，直接初始化 `story_truth.json` |
| `BookDetail.tsx` | `#/book/:id/settings` | 上游原有 | 单书设置与章节列表 | **合并进工作台 / 后置** | 避免与 `Dashboard` 重复 |
| `LanguageSelector.tsx` | 启动门控 | 上游原有（Arc 换标） | 首次启动中/英语言选择 | **保留（精简）** | 保留中英双语开箱体验 |
| `ChatPage.tsx` | `#/chat`, `#/book/:id`, `#/work-chat/...` | 上游原有 | 通用 Pi-agent 对话页（含工具流、流式渲染） | **后置（Phase 2）** | Arc MVP 以结构化工作台+提案为主；自由对话协作可作为 Phase 2 增强 |
| `Analytics.tsx` | `#/analytics` | 上游原有 | 字数/Token/观察统计 | **后置（合并进 Trace 视图）** | 用 `ChapterTrace` 替代老统计 |
| `LogViewer.tsx` | 内部态 `logs` | 上游原有 | 运行日志查看 | **后置** | 可用轻量 Trace / 诊断抽屉替代 |
| `DoctorView.tsx` | 内部态 `doctor` | 上游原有 | 环境与模型连通性自检 | **后置（精简）** | 合并到「模型配置」的探测按钮 |
| `StyleManager.tsx` | 内部态 `style` | 上游原有 | 风格指南管理 | **合并进作者偏好设置** | 直接映射 `arc-author/preferences.json` |
| `ImportManager.tsx` | `#/import` | 上游原有 | 导入已有章节/正典/同人/续写 | **后置（Phase 2）** | 随 `story-import` Skill 一起后置 |
| `DaemonControl.tsx` | 内部态 `daemon` | 上游原有 | 定时无人值守写章守护进程 | **丢弃** | 与 Arc「作者确认关卡」铁律冲突 |
| `TranslationManager.tsx` | `#/translation` | 上游原有 | 长文多语言翻译管理 | **丢弃** | 非 Arc 核心定位 |
| `RadarView.tsx` | 内部态 `radar` | 上游原有 | 网文市场榜单雷达 | **丢弃** | 依赖外部抓取，非核心 |
| `WorkInspector.tsx` | `#/work/:id` | 上游原有 | 通用 Work 产物检视（短篇/剧本/分镜） | **丢弃** | 多品类泛化产物 |
| `CreativeMethodsEditor.tsx` | 内部组件/页 | 上游原有 | 外部 Skill 编辑管理 | **后置 / 丢弃** | MVP 内置 3 个核心 Skill 即可 |
| `FilmWizard.tsx` | `#/studio/film/:id` | 上游原有 | 互动影游向导 | **丢弃** | 独立重型品类 |
| `FlowView.tsx` | `#/flow/:id` | 上游原有 | ReactFlow 剧情流程图 | **丢弃** | 依赖 `@xyflow/react` + `dagre`，仅互动影游用 |
| `StoryGraphTree.tsx` | `#/film/:id` | 上游原有 | 互动影游剧情树 | **丢弃** | 同上 |
| `StoryPlayer.tsx` | `#/play/:id` | 上游原有 | 互动世界播放器 | **丢弃** | 依赖 PlayDB SQLite，非长篇创作 |

### 2.2 侧边栏入口清单（对照 `packages/studio/src/components/Sidebar.tsx`）

- **保留（MVP 最小侧边栏，仅 5–6 个入口）**：
  1. `Arc` 品牌 Logo + **作者工作台**（`#/`，Arc 新增）
  2. **我的书目**（书籍切换 + 「新建书籍」按钮）
  3. **评测与 RSI**（`#/arc-eval`，Arc 新增）
  4. **模型配置**（`#/services`，含 API 与套餐 CLI 后端状态）
  5. **项目与作者偏好**（`#/settings`，含预算上限与禁用词/文风偏好）
  6. 底部固定 **关于 Arc（上游署名 / 许可）**（Arc 新增，若独立重写不复用 InkOS 代码则按新许可声明；若基于 InkOS 衍生则保留 AGPL-3.0 与 InkOS 署名）
- **丢弃的侧边栏区块**：
  - 「开始创作」12 宫格（短篇/剧本/分镜/互动影游/同人/番外/仿写/续写/翻译/分支互动/开放世界）→ 改为单一「新建长篇书目」按钮；
  - 「互动影游」列表区 → 丢弃；
  - 「会话记录」历史列表 → Phase 2 引入对话时再加；
  - 「系统」里的 Daemon / Logs 与「工具」里的翻译/雷达/导入 → 丢弃或后置。

---

## 三、UI 层可复用资产盘点（`~/Arc-ui/packages/studio`）

以下资产均在阶段 A–N 实测验证过（79/79 前端单测 + 宽窄屏深浅色截图验收），独立重写版可**直接平移复用**，几乎零重写成本：

| 资产类别 | 文件路径 | 核心内容 | 可直接复用度 & 脱钩说明 |
|---|---|---|---|
| **Liquid Glass 设计系统** | `packages/studio/src/index.css` | `.arc-glass-regular` / `.arc-glass-elevated` / `.arc-glass-capsule` / `.arc-glass-pill-active`、同心圆角、`.arc-scroll-edge-top/bottom`、`.arc-surface-card`（内容层实体）、`prefers-reduced-transparency` / `prefers-reduced-motion` 无障碍降级、深浅色 OKLCH 令牌 | **100% 直接复用**（移除末尾 `streamdown` / `chat-*` 动画即可，体积减半） |
| **品牌与图标资产** | `src/components/InkosLogo.tsx` (`ArcLogo`)、`src/components/AboutArcDialog.tsx`、`docs/arc/app-icon/{arc-icon.svg,arc-icon-1024.png,arc.icns,arc-icon-preview.png}` | 几何故事弧线 SVG、1024px 透明 PNG、macOS 原生多尺寸 `.icns`、关于弹窗 | **100% 直接复用**（重命名 `InkosLogo.tsx` → `ArcLogo.tsx`） |
| **Arc 数据层与客户端** | `src/lib/arc-api.ts`、`src/lib/arc-eval-api.ts`、`src/lib/arc-polling.ts`、`src/lib/arc-sse.ts` + 对应 4 份 `.test.ts` | 全套契约类型、`ArcApiError` + 中文错误格式化（`409 ARC_HUMAN_EDITED`/`422`/`503`/`429`）、`resolveModelBannerState`、5s 轮询与错误保留、SSE 订阅与断线自动回退 | **95% 直接复用**（仅把 `fetchJson` 依赖抽离为独立轻量 `http.ts`，去掉对旧 `use-api.ts` 的耦合） |
| **工作台数据映射纯函数** | `src/components/workbench/ArcWorkbenchData.ts` | Core 8 态→6 阶段映射、5 类结构化真相映射、`resolveDisplayedChapterCount`、`deriveAuditEmptyState`（4 态区分）、提案 diff 投影 | **95% 直接复用**（删去末尾 `Legacy Markdown Truth Fallbacks` 即可） |
| **核心页面组件** | `src/pages/Dashboard.tsx`、`src/pages/ArcEvalPage.tsx` | 作者工作台 4 大一等公民卡片 + 评测/RSI 4 区块面板 | **90% 直接复用**（去掉 `Dashboard.tsx` 中 `otherWorks`、`BookMenu` 导出与旧 InkOS `/books/:id/truth` 回退代码） |
| **基础 UI 原语** | `src/components/ui/{dialog,button,badge,alert,dropdown-menu,tooltip,input,textarea,select,separator}.tsx`、`ConfirmDialog.tsx` | 基于 Base UI / Tailwind v4 的通用无障碍组件 | **100% 直接复用**（丢弃未用的 `ai-elements/`、`film/`、`chat/play-hud/`、`mermaid`、`@xyflow/react`、`shiki` 重型依赖，前端打包体积可从 **2.65 MB 降至 < 400 KB**） |
