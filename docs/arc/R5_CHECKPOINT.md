# R5 检查点（打包与收尾）

更新：2026-12-17 02:06。分支 `arc/core`。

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

## 未完成与阻塞原因（供 Claude / 用户接力）
- [ ] **连续 10 章耐久测试（`deepseek-flash / low`）**：
  - 脚本已就绪并提交：`arc-next/trials/r5-endurance.ts`（复制 `r3-trial`《死当》r4 副本到 `~/Library/Application Support/Arc Next/r5-trial/data`，不动真实书目；全阶段设为 `deepseek-flash / low`，不改正式创作默认分工；连续写 10 章逐章确认并验证修订号连续递增、三账一致、重启后数据一致、撤销最后一章再重确认）。
  - **阻塞点**：2026-12-17 01:34 启动后，第 4 章 `localize` 调用在发出前停住超过 30 分钟；查库 `model_calls.id=39` 停在 `status='sent'`，查进程发现 macOS `SecurityAgent`（PID 8673，自 01:31 起）正在等待桌面钥匙串弹窗授权（另一个 agy 线程 01:31 也在运行桌面版 `Arc Next.app`）。已于 02:05 取消该挂起任务，无残留 `r5-trial` 进程。
  - **接力步骤**：
    1. 请用户在桌面点击 macOS 钥匙串弹窗的 **「始终允许」**；
    2. 确认无其他线程占用 `Arc Next` 钥匙串后，运行：
       ```bash
       rm -rf "$HOME/Library/Application Support/Arc Next/r5-trial"
       node ~/Arc/arc-next/trials/r5-endurance.ts "$HOME/Desktop/Arc Next.app/Contents/MacOS/Arc Next" "$HOME/Library/Application Support/Arc Next/r5-trial" 10
       ```
    3. 跑完后从 `~/Library/Application Support/Arc Next/r5-trial/verification.json` 取出逐章 10 章数据表，回填到 `Arc演示脚本_新版.md`、`Arc项目解析_新版.md` 并同步桌面，补写 `docs/arc/R5_REPORT.md` 即可收官 R5。

## 注意事项
- 工作区另有 2 个未提交改动（`arc-next/src/engine/eval/runner.ts`、`arc-next/tests/eval.test.ts`）属于并发的另一个 agy Judge 样本录入线程，本次未触碰、未提交。
- 旧版 `Arc.app` 未动；未 push 远端；未读取或打印任何 API Key；正式创作默认分工仍为全 `claude`。
