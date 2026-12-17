# R5 检查点（打包与收尾）

更新：2026-12-17 13:58。分支 `arc/core`。**R5 已全部收官**，详报见 `R5_REPORT.md`。

## 已完成
- [x] **dmg 打包与实机验收**（`b491c94f`）：
  - 脚本：`arc-next/scripts/dmg.mjs`（`npm run dmg`）
  - 产物：`~/Arc/arc-next/release/Arc-Next-0.0.1-arm64.dmg` 与桌面副本 `~/Desktop/AI Agent 学习/Arc-Next-0.0.1-arm64.dmg`（135 MB，内含 264 MB `Arc Next.app` 与 `/Applications` 软链，ad-hoc 签名 `codesign --verify --deep --strict` 通过）。
  - 实机验收：挂载 dmg → 剥离 `ELECTRON_RUN_AS_NODE` 后 `open -n` 启动（隔离数据目录 `/tmp/arc-dmg-test`）→ **0 个 TCP 监听端口** → `osascript` 干净退出后 **0 残留进程** → 正常卸载。
- [x] **演示脚本与三篇新版文档**（已写入 `docs/arc/` 并同步至 `~/Desktop/AI Agent 学习/`，未覆盖旧版文档）：
  - `Arc演示脚本_新版.md`
  - `Arc项目解析_新版.md`
  - `Arc架构与面试深度QA指南_新版.md`
  - `Arc评测体系与RSI QA_新版.md`
  - 已严格区分 InkOS 上游 / Arc 旧魔改 / `arc-next` 重写三层贡献边界，保留 AGPL-3.0-only 与 Narcooo 署名；已如实写明 Judge 第 1 轮校准 7/10 及局限（漏 2 个 1 分、缺 0 分样本、区分力未验证）；10 章耐久测试数字标明「待实测」，无任何估算或编造。
- [x] **双 Node 全量测试 + typecheck + build**：
  - `npm run typecheck`：通过
  - `npm test`（系统 Node 26.14.0）：**12 文件 / 202/202 通过**（57.48s）
  - `npm run test:electron`（Electron Node 24.22.3）：**12 文件 / 202/202 通过**（57.33s）
  - `npm run build`：`electron-vite build` 通过

## 已完成（续 · 2026-12-17 13:58 接力收官）
- [x] **连续 10 章耐久测试（`deepseek-flash / low`）**：
  - 在 `r5-trial` 隔离副本上断点续跑完成第 4–13 章（合计 24,347 字，均 2,435 字/章），修订号 `r4 → r14` 连续递增，实体增至 191，全程 `block=0`、`problems=[]`。
  - 10 章成稿合计 **¥3.8082**（单章 ¥0.3029–¥0.4710，均 ¥0.3808，远低于 ¥5 上限）；含 4 次网络断连/重启重试共 **¥4.2967**（与 `verification.json` 一致）；当日总 API 花费 ¥5.4791（远低于 ¥20 上限）；套餐账本 `1,282,918` 零变动。
  - Phase 2 验收通过：重启一致（`chapters=13 / rev=r14 / entities=191 / problems=[]`）、撤销第 13 章（`r14 → r15`，`chapters=12`）、重确认第 13 章（`r15 → r16`，`chapters=13`，正文逐字一致，`problems=[]`）。
- [x] **实测数据回填与 `R5_REPORT.md`**：
  - 已回填至 `Arc演示脚本_新版.md`、`Arc项目解析_新版.md`，撰写 `R5_REPORT.md`，全部同步至 `~/Desktop/AI Agent 学习/`。

## 注意事项
- 工作区另有 2 个未提交改动（`arc-next/src/engine/eval/runner.ts`、`arc-next/tests/eval.test.ts`）属于并发的另一个 agy Judge 样本录入线程，本次未触碰、未提交。
- 旧版 `Arc.app` 未动；未 push 远端；未读取或打印任何 API Key；正式创作默认分工仍为全 `claude`。
