# Arc 独立重写计划（Clean-Room Rewrite Plan）

> **日期**：2026-12-16 ｜ **配套盘点**：`docs/arc/REWRITE_INVENTORY.md` ｜ **架构基线**：`docs/arc/ARCHITECTURE_MAPPING.md`
> **定位**：评估并规划将 Arc 从「InkOS（AGPL-3.0）魔改分支」演进为「自主轻量、聚焦长篇叙事的独立重写版 Arc」。

---

## 1. 结论先行（可行性 + 推荐范围）

### 1.1 可行性结论：**高度可行，投入产出比极高**
- **核心已天然解耦**：现有 `packages/core/src/arc/`（约 15 个文件、~3,000 行）几乎零依赖上游 320+ 个 InkOS 文件；真正依赖上游的仅是 `llm/provider.ts` 传输层和 `studio` 壳子。
- **大幅瘦身**：独立重写可砍掉上游 ~85% 的无关代码（短篇/剧本/分镜/互动影游/PlayDB/翻译/榜单雷达/Daemon），前端构建产物预计从 **2.65 MB 降至 < 400 KB**，单测与启动速度提升一个量级。
- **产权与许可清晰**：在严格遵循洁净室（Clean-Room）原则、不拷贝 InkOS 上游源码与 Skill 原文的前提下，独立重写版可采用 MIT / Apache-2.0 自主开源，彻底消除 AGPL-3.0 传染顾虑（详见 §6）。

### 1.2 推荐范围（MVP 严控边界）
- **只做一件事**：**面向长篇连载的作者决策工作台**（真相文件拥有事实 · Agent 拥有推理 · 作者拥有最终决策）。
- **MVP 必含**：
  1. 结构化 `StoryTruth` 唯一事实源 + 跨书 `AuthorMemory` 偏好分离；
  2. 双状态机（`ChapterJob` 8 态 × `Proposal` 7 态）+ 原子快照 + `ARC_HUMAN_EDITED` 人工编辑保护；
  3. 确定性四维审计（人设/伏笔/时间线/文风 + 过期设定引用）+ 可选语义 Judge；
  4. `ChapterTracer` + 单章 Token 预算硬熔断与显式续跑；
  5. 13+ 用例一致性评测 + 回归集 + RSI 7 字段白名单晋级门；
  6. 统一 `ArcCompleter` 模型端口（Direct API：OpenAI / Anthropic / Ollama + 套餐无头 CLI：`claude-cli` / `agy` + `ScriptedArcModel`）；
  7. 最小 6 页 Liquid Glass Studio（含 SSE 实时推送 + 5s 断线轮询回退）+ Mac `.app` 启动器。
- **坚决不进 MVP**：互动影游、开放世界 PlayDB、生图/封面、剧本/分镜、多语言翻译、市场雷达、无人值守 Daemon、通用自由聊天（后置 Phase 2）。

---

## 2. 端到端逻辑链规格

| 阶段 | 输入 | 输出 | 持久化状态变更 | 失败 / 中断恢复语义 | 当前原型对应文件 |
|---|---|---|---|---|---|
| **0. 初始化书目** | 书名、题材、初始设定/角色种子 | `book.json` + `story_truth.json` (`revision=0`) | 原子创建书目目录；拒绝覆盖已有真相（`ARC_TRUTH_EXISTS`） | 失败回滚/重试幂等 | `arc/truth.ts` (`initTruth`) |
| **1. 大纲 (`outline`)** | `StoryTruth` + `AuthorMemory` + `searchSettings` 引用 + `promptSuffix` | `outline` 文本 + `TokenUsage` | `ChapterJob.stage="draft"`, `outline` 落盘，`ChapterTracer` 累加 token | 超预算置 `status="halted"` (`ARC_BUDGET_EXCEEDED`)；中断后从 `outline` 重跑 | `arc/chapter-job.ts`, `arc/citation.ts` |
| **2. 草稿与抽取 (`draft`)** | `outline` + `StoryTruth` + 引用 | `ChapterProposal` (`status="draft"`, `baseRevision=truth.revision`, `text`, `ops`, `claims`, `citations`) | 写入 `proposals/<id>.json`；**绝不写章节与真相文件** | 两步法（正文+低温度抽取，抽取失败重试 1 次，仍失败标 `extractionError` 交审计阻断）；重入不重做 `outline` | `arc/llm-adapter.ts`, `arc/proposal.ts` |
| **3. 四维审计 (`audit`)** | `ChapterProposal` + `StoryTruth` + `StyleRules` + `AuditConfig` + 可选 `SemanticReviewer` | `AuditReport` (`verdict`, `issues[]`, `evidence[]`) | 提案迁至 `audited` 并附报告；`ChapterTracer` 记审计次数 | 已有 `proposal.audit` 时续跑幂等跳过；`SemanticReviewer` 失败降级为 `minor`，不阻断确定性层 | `arc/audit.ts` |
| **4. 自动修订 (`revise`)** | 上一版 `ChapterProposal` + 阻断 `AuditIssue[]` | 新草稿覆盖提案内容，`revisions + 1` | 提案退回 `draft`，清旧审计，重新进入 `audit`（默认最多 2 轮） | 超过 `maxRevisions` 仍有冲突则自动挂起转 `await_author` | `arc/chapter-job.ts`, `arc/proposal.ts` |
| **5. 作者确认关卡 (`await_author`)** | `Proposal` + `AuditReport` + `truthDiffPreview` + 作者决策（确认/豁免/拒绝） | `confirmed`（含 `authorOverrides`）或 `rejected` | 仅 `actor="author"` 允许迁移；有阻断冲突且未豁免抛 `422 ARC_UNRESOLVED_CONFLICTS` | 进程重启后永久停驻 `await_author`，绝不自动落盘 | `arc/proposal.ts` (`authorDecide`) |
| **6. 原子落盘 (`persist` → `done`)** | `confirmed` 提案 + 当前 `story_truth.json` | 落盘前快照 `snapshots/<id>.json` + `chapters/XXXX.md` + 新 `story_truth.json` (`revision+1`) | `persistTruth()` 从磁盘重读校验 `confirmed` + `baseRevision`；提案迁至 `committed`（记 `chapterHash`），Job 迁至 `done` | 崩溃恢复：若快照已存且真相已递增 1，幂等补写章节文件并完成记账；版本过期抛 `409 ARC_PROPOSAL_STALE` | `arc/proposal.ts` (`commit`), `arc/truth.ts` (`persistTruth`) |
| **7. 撤销回滚 (`revert`)** | `committed` 提案 + 作者撤销请求 | 恢复快照中的 `story_truth.json` 与上一版章节文本 | 提案迁至 `reverted`，再次运行该章自动开启新一轮 `outline` | 磁盘章节 SHA-256 与 `chapterHash` 不一致 → **阻断撤销**（`409 ARC_HUMAN_EDITED`）；非最新提交抛 `409 ARC_REVERT_NOT_LATEST` | `arc/proposal.ts` (`revert`), `arc/inspect.ts` |

---

## 3. 保留 / 重写 / 丢弃清单

### 3.1 内置 Skill（22 个逐项决策，详见 `REWRITE_INVENTORY.md`）
- **洁净重写保留（MVP，4 个）**：
  - `arc-long-writing`（替代 `inkos-long-writing`：长篇场景构造、人物因果、信息释放与连载节奏）
  - `arc-story-review`（替代 `inkos-story-review`：按题材/读者标准的证据型审稿）
  - `arc-story-deslop`（替代 `inkos-story-deslop`：语义去 AI 味、保留作者声音）
  - `arc` 总入口 Skill（替代根 `skills/SKILL.md`）
- **后置至 Phase 2（6 个）**：`story-import`、`continuation-writing`、`fanfic-writing`、`spinoff-writing`、`imitation-writing`、`long-story-analysis`。
- **永久丢弃（12 个）**：`long-market-research`、`short-writing`、`short-story-analysis`、`short-market-research`、`sales-package-review`、`script-writing`、`storyboard`、`interactive-film`、`play-world`、`play-illustration`、`story-cover`、`translation`。

### 3.2 数据格式与存储
- **保留并标准化（纯文件 JSON + Markdown，零数据库依赖）**：
  - `<bookDir>/arc/truth/story_truth.json`（含 `schemaVersion: 1`、`revision`、5 类带版本号实体）
  - `<bookDir>/arc/truth/snapshots/<proposalId>.json`
  - `<bookDir>/arc/proposals/<proposalId>.json`
  - `<bookDir>/arc/chapters/0001.md`
  - `<bookDir>/arc/jobs/chapter-0001.json` & `traces/chapter-0001.json`
  - `<projectRoot>/arc-author/preferences.json`（与单书事实物理隔离）
  - `<projectRoot>/.arc-eval/{regression.json,runs/,rsi-state.json}`
- **丢弃**：旧 InkOS 的 Markdown 双向投影（`current_state.md`/`pending_hooks.md` 正则回写）、SQLite `PlayDB`、互动影游图谱 JSON、会话历史文件（Phase 2 如需对话再设计）。

### 3.3 Arc 治理层
- **全量保留**：`truth.ts`、`author-memory.ts`、`citation.ts`、`tools.ts`、`proposal.ts`、`chapter-job.ts`、`audit.ts`、`trace.ts`、`inspect.ts`、`eval/{cases,consistency,rsi,store,llm-judge}.ts`、`llm-adapter.ts`、`cli-adapter.ts`（全部为自研 Arc 资产，无 InkOS 上游耦合）。

---

## 4. 新架构设计

### 4.1 Monorepo 模块划分
```text
arc/
├── packages/
│   ├── core/          # 零 UI 依赖的纯 TypeScript 领域引擎（truth/proposal/job/audit/trace/eval/rsi/models）
│   ├── server/        # 轻量 Hono HTTP + SSE 服务（仅挂载 /api/v1/arc/* 与项目/书目 CRUD）
│   ├── web/           # Vite + React 19 + Tailwind v4（Liquid Glass 功能层 + 最小 6 页）
│   └── cli/           # `arc` CLI（arc init / demo / chapter / decide / eval / studio）
└── apps/
    └── mac-launcher/  # 轻量 macOS .app 外壳（内嵌 arc.icns，拉起本地 server + 打开窗口/浏览器）
```

### 4.2 统一模型后端抽象（`ArcCompleter`）
不再依赖庞大的 `@mariozechner/pi-ai` + 30 家预设大杂烩，改为极简 `ArcCompleter` 端口（单函数 `(messages, opts) => Promise<ArcCompletionResult>`）：
1. **Direct API Adapter**：标准 OpenAI Chat Completions + Anthropic Messages + 本地 Ollama（原生 `fetch`，支持自定义 `baseUrl`、`apiKey` 从 `.arc/secrets.json` 或环境变量读取，脱敏守卫强制过滤日志/错误体）。
2. **Subscription CLI Adapter**：统一子进程封装 `claude-cli`（主）与 `agy` CLI（备选，见 `SUBSCRIPTION_BACKEND_NOTES.md`），均解析 JSON 输出并回填精确 `TokenUsage`，无 API Key 开箱可用。
3. **Scripted Adapter**：`ScriptedArcModel`，用于 `arc demo`、CI 单元测试与离线演示。

### 4.3 Studio 最小 6 页（砍掉 19 个无关页面）
1. **作者工作台（`#/`）**：真相（5 类）、6 阶段管线（含熔断续跑）、审计结果（4 态空态）、确认提案（diff + 确认/豁免/拒绝/撤销 + `409 ARC_HUMAN_EDITED` 保护）、SSE 实时同步 + 5s 断线回退轮询、套餐模型就绪状态条。
2. **章节阅读与人工编辑（`#/books/:id/chapters/:n`）**：正文精读与直接手改（保存后自动改变磁盘哈希，触发 `ARC_HUMAN_EDITED` 保护）。
3. **结构化真相检视（`#/books/:id/truth`）**：按角色/设定/秘密/伏笔/时间线检视版本号与引用关系（只读或通过提案变更）。
4. **评测与 RSI 晋级门（`#/arc-eval`）**：跑评测、历史记录、回归集、白名单调优试跑与作者确认应用、Judge 状态显式标注。
5. **模型配置（`#/models`）**：在 Direct API（OpenAI/Anthropic/Ollama）与本地套餐 CLI（`claude-cli` / `agy`）间一键切换与连通性探测。
6. **项目与作者偏好（`#/settings`）**：语言（中/英）、默认单章预算上限、跨书作者文风偏好（`AuthorMemory` 候选/确认/拒绝）。

### 4.4 打包与分发
- **开发 / CLI**：`pnpm build` 产出纯净 ESM（`node >= 22`），无原生 C++ 依赖（去掉 `sharp`、`sqlite`、`canvas` 等，安装耗时 < 5s）。
- **macOS App**：沿用已验收的 `docs/arc/app-icon/arc.icns`（16px–1024px 全套），优先用轻量 `.app` 启动壳（或 Phase 2 评估 Tauri 2.0 封装），零 Electron 200MB 体积负担。

---

## 5. 分阶段实施计划（含 Oracle 对照、估算与风险回滚）

> **重要标注**：下表中的「代码量」与「额度消耗」均为**粗略工程估算值（Estimate）**，实际取决于模型响应长度与联调轮次；每阶段均拆分为可独立提交的检查点，支持跨模型额度接力。

| 阶段 | 核心产出 | 验收标准 | Oracle 对照用法 | 代码量 / 额度粗估（估算） | 风险与回滚 |
|---|---|---|---|---|---|
| **Phase 0：脚手架与洁净室边界** | 新仓库 monorepo、TS/Vitest/Vite 配置、MIT/Apache-2.0 LICENSE、CI | `pnpm typecheck && pnpm test` 空跑绿灯 | 核对无任何 InkOS 上游文件拷贝 | ~400 行 / 低（~1 轮会话） | 风险极低；原 `~/Arc` 仓库完全不动作为基线 |
| **Phase 1：Core 领域引擎迁移与洁净实现** | `packages/core`：truth/proposal/job/audit/trace/eval/rsi + 3 个重写版 Arc Skill + `ScriptedArcModel` | 全套核心单测通过、`arc demo` 3 章闭环通过、`arc eval` 13/13 通过 | **以现有 `~/Arc` 的 `arc-*.test.ts` 与 13 条一致性用例 + `demo-evidence-sample.jsonl` 为行为 Oracle**，断言新引擎在相同输入下产生完全一致的审计码、状态迁移与错误码 | ~3,500 行 / 中（估算 2–3 轮会话） | 风险：细微边界误差；缓解：逐模块跑 Oracle 回归对比 |
| **Phase 2：双通道模型适配器** | `DirectApiCompleter`（OpenAI/Anthropic/Ollama）+ `ClaudeCliCompleter` + `AgyCliCompleter` + 脱敏守卫 | Mock 单测 100% 通过；无密钥稳返 `503`；脱敏断言通过；用户本地可选真实冒烟 | 对照现有 `arc-llm-adapter.test.ts` 与 `arc-judge-store.test.ts` 行为 | ~1,200 行 / 低–中（估算 1–2 轮会话） | 风险：不同服务商 JSON 稳定性；缓解：保留「正文+低温度抽取+1 次修复」两步法 |
| **Phase 3：Hono Server + 最小 6 页 Liquid Glass Web** | `packages/server`（`/api/v1/arc/*` + SSE）+ `packages/web`（平移复用 `index.css`/`ArcLogo`/`Dashboard`/`ArcEvalPage`/`arc-*.ts`） | 前端打包 < 400 KB；全部 API + 前端单测通过；宽窄屏深浅色截图验收 | **以 `STUDIO_API_CONTRACT.md` 与 `arc-api.test.ts` / `arc-write-gate.flow.test.ts` 为契约 Oracle** | ~3,000 行（多为复用）/ 中（估算 2–3 轮会话） | 风险：UI 回归；缓解：保留现有 `arc-*.test.ts` 79 个单测直接迁移验证 |
| **Phase 4：CLI 与 macOS `.app` 打包** | `arc` CLI 全命令 + `Arc.app`（内嵌 `arc.icns`）+ 端到端冒烟文档 | 双击 `Arc.app` 自动拉起服务并打开工作台，无密钥状态清晰不报错 | 对照现有 `cli/src/commands/arc.ts` 验收项 | ~600 行 / 低（估算 1 轮会话） | 风险：macOS Gatekeeper / PATH 环境；缓解：打包脚本显式探测 Node 与 CLI 路径 |

**总估算**：核心有效代码约 **8,000–9,000 行**（相比当前 InkOS+Arc 混合仓库缩减约 **85%**），总周期可由单人 + AI 在 3–5 天内稳步交付；全程原 `~/Arc` 魔改仓库保持只读冻结，随时可回退使用，零业务中断风险。

---

## 6. AGPL 合规边界与简历 / 面试讲法

### 6.1 两种路线的 AGPL-3.0 合规红线
| 路线 | 许可要求 | 操作红线 |
|---|---|---|
| **路线 1：继续当前 `~/Arc` 魔改分支** | **必须遵守 AGPL-3.0-only** | 保留根目录 `LICENSE`、上游 `Narcooo/inkos` 版权与仓库署名、UI 页脚与关于弹窗署名；任何公开发布或网络服务部署均须同步开放完整源码 |
| **路线 2：Clean-Room 独立重写版 Arc** | 可选 **MIT / Apache-2.0** 自主开源 | **绝不拷贝** InkOS 上游任何 `.ts/.tsx/.css` 源码与 `packages/core/skills/inkos-*` 原文；仅复现公开的方法论规格与自己原创编写的 `arc/` 核心、UI 样式与契约；文档中可致谢 InkOS 提供的灵感启发 |

### 6.2 简历与面试诚实讲法
- **当前阶段（魔改分支）**：
  - 简历表述：「基于开源项目 InkOS（AGPL-3.0）二次开发 **Arc 长篇叙事 Agent 工作台**，独立设计并落地结构化真相唯一源、HITL 提案状态机与人工编辑撤销保护、四维确定性审计、单章 Token 预算硬熔断、13 例一致性评测与 RSI 零回归晋级门，以及遵循 Apple HIG Liquid Glass 的作者工作台 UI。」
  - 面试追问贡献边界时：直接打开 `docs/arc/ARCHITECTURE_MAPPING.md` 与 `REWRITE_INVENTORY.md`，清晰区分「上游 InkOS 提供了多服务商 LLM 传输与 Studio 脚手架」与「我独立完成的核心治理层、评测/RSI 与工作台重塑」。
- **若推进至独立重写版**：
  - 简历表述：「主导 **Arc** 独立轻量版架构重写，将长篇叙事治理引擎与 6 页 Liquid Glass 工作台从多品类原型中完全解耦（代码量缩减 ~85%，前端包体 < 400 KB），统一抽象 API + 本地订阅 CLI 双模型后端，并以原分支 13 例一致性评测与核心流测试作为行为 Oracle 验证零退化。」
