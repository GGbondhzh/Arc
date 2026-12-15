# Arc UI 重塑与视觉验证进度（`arc/ui-liquid-glass`）

- **工作目录**：`/Users/hzh/Arc-ui`（git worktree，分支 `arc/ui-liquid-glass`，未触碰 `~/Arc` 及 `packages/core`）
- **本地设计规范检查**：已排查 `~/.claude`、`~/.codex`、`~/.agents`、`~/.t3`、`~/.config`，本机无 Apple Design / Liquid Glass skill，严格遵循 Apple HIG Liquid Glass 原则实现。

## 已完成项

1. **品牌重塑与上游署名（AGPL-3.0-only）**
   - 页面标题与图标更新为 **Arc Studio**（`packages/studio/index.html`）。
   - 新增 `ArcLogo`（`packages/studio/src/components/InkosLogo.tsx`，保留 `InkosLogo` 兼容别名）。
   - 新增「关于 Arc」弹窗（`packages/studio/src/components/AboutArcDialog.tsx`），并在侧边栏底部、顶栏信息按钮、工作台页脚与语言选择页保留 **基于 InkOS (AGPL-3.0-only)** 上游署名与核心铁律说明。

2. **Apple HIG Liquid Glass 功能层与无障碍降级**
   - `packages/studio/src/index.css` 新增 `.arc-glass-regular` / `.arc-glass-elevated` / `.arc-glass-capsule` / `.arc-glass-pill-active` 材质令牌与类：仅用于浮动侧边栏与浮动顶栏胶囊工具栏，无固有色底，单色高对比文字，同心圆角（`24px` 外壳 + `14px`/胶囊内控件）。
   - 内容层（章节管线、真相文件、审计结果、确认提案、书籍卡片）统一使用 `.arc-surface-card` 标准不透明材质，绝不滥用毛玻璃。
   - 顶栏下方与侧边栏滚动区上下边缘配置 `.arc-scroll-edge-top` / `.arc-scroll-edge-bottom` 渐隐过渡。
   - 完整支持 `@media (prefers-reduced-transparency: reduce)` 实体降级、`@media (prefers-reduced-motion: reduce)` 减动效及 `:focus-visible` 键盘焦点可见。

3. **作者工作流主界面重塑（一等公民）**
   - 新增 `packages/studio/src/components/workbench/ArcWorkbenchData.ts` 与重塑 `packages/studio/src/pages/Dashboard.tsx`：
     - **章节管线状态**：可视化 6 阶段轨道（`大纲 → 草稿 → 审计 → 修订 → 确认 → 落盘`），优先映射真实 `/api/v1/books/:id` 章节数据，无章节时展示带清晰标注的示例占位数据。
     - **真相文件**：按 `全部 / 角色 / 设定 / 伏笔 / 时间线` 分类，优先接入真实 `/api/v1/books/:id/truth` 并支持跳转 `TruthFiles` 编辑。
     - **审计结果**：展示高/中/低优先级连续性与设定冲突，优先读取真实章节 `observations`，无数据时展示带明确标注的示例审计条目。
     - **确认提案**：提供变更前/后 diff 预览与可交互的 `确认 / 拒绝 / 撤销` 状态流转。

4. **实机启动与视觉截图验证**
   - 使用干净测试目录 `test-project` 启动本地服务（无密钥/隐私信息），通过 headless Chrome + Playwright 截取桌面宽屏（浅色/深色/确认提案区）与 390px 窄屏共 4 张截图并完成人工目视核验：
     - `/Users/hzh/Arc-ui/docs/arc/screenshots/arc-desktop-light.png`
     - `/Users/hzh/Arc-ui/docs/arc/screenshots/arc-desktop-proposals-light.png`
     - `/Users/hzh/Arc-ui/docs/arc/screenshots/arc-desktop-dark.png`
     - `/Users/hzh/Arc-ui/docs/arc/screenshots/arc-narrow-light.png`

## 未完成 / 占位项（待核心后端接口接通）

- **章节管线 6 阶段状态机**：当前 `GET /api/v1/books/:id` 仅返回章节基础元数据与 `observations`，尚无独立 `pipelineStage` 字段；真实书籍目前基于字数/审计数/SSE 写作态推演，无书时使用标注清晰的示例数据。
- **结构化审计接口**：当前优先展示章节 `observations`，若为空则显示标注「示例数据 · 待接入核心审计接口」的占位条目。
- **作者确认提案接口**：后端尚无提案列表与 `approve / reject / undo` 落盘 API，目前为前端本地交互预览（UI 中已显式标注「示例交互预览 · 待接入核心提案确认接口」），待 `arc/core` 提供接口后直接替换数据源即可。
