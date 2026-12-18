# Arc Next

[English](README.en.md)

Arc Next 是一个本机单用户的长篇小说写作 Agent，macOS 桌面应用。它以 AI Native CRM 的九项 Agent 治理要点为骨架：模型只负责推理和提出修改，事实由数据库守护，最终决定权在作者手里。

**铁律：真相文件拥有事实 · Agent 拥有推理 · 作者拥有最终决策。**

![Arc Next 工作台](docs/arc/screenshots/arc-next-r2-workbench.png)

## 核心能力

- **只读隔离**：模型步骤只拿只读数据库连接；`claude` / `agy` 套餐 CLI 以禁用工具模式运行，模型没有写库和外发权限，只能提交结构化变更提案。
- **数据库守卫**：SQLite 触发器拒绝任何没有已确认提案的事实或章节写入，也阻止覆盖历史版本。
- **原子确认与可逆撤销**：确认绑定内容哈希，确认与落盘在同一事务内完成；撤销是追加一条反向提交；作者手改过的章节受保护，不会被撤销静默覆盖。
- **可恢复长任务**：写章任务可以在任意位置被强杀后续跑，结果不确定的模型调用不会自动重发；API 与套餐双轨预算熔断。
- **四维并行核验**：每章落盘前从多个维度核对与既有事实的一致性，核验失败或中断会如实标出。
- **评测与受限自改进**：40 例评测集、受限 RSI（改进补丁必须通过回归门禁）、Judge 校准、完整 Trace。
- **桌面体验**：Electron + 独立引擎进程（`utilityProcess`）+ `node:sqlite`，8 个页面的工作台界面，支持 macOS 签名打包，启动不监听任何 TCP 端口。

## 实测数据（本机，2026-12）

| 项目 | 结果 |
|---|---|
| 自动化回归 | 类型检查、构建通过；系统 Node 与 Electron 内置 Node 双运行时全部测试通过 |
| 强杀与续跑 | 81 个强杀点 × 2 运行时 + 200 轮随机强杀：0 损坏、0 已确认提交丢失 |
| 质量盲评 | 同设定 3 章盲评，新版 2:1 胜出 |
| 评测集 | 安全集 36/36，留出集 8/8 |
| 10 章耐久 | 连续写 10 章共 24,347 字，成本约 ¥3.81，0 硬冲突；重启、撤销、重确认后内容逐字一致 |

详细报告见 [`docs/arc/`](docs/arc/)（`R0_REPORT.md` 到 `R5_REPORT.md`、`PROGRESS.md`、`ROADMAP.md`）。

## 快速开始

需要 macOS（Apple Silicon）和 Node.js 24 或更新版本。

```bash
cd arc-next
npm install
npm run dev        # 开发模式启动
npm test           # 运行测试
npm run package    # 打包 Arc Next.app
npm run dmg        # 生成 .dmg
```

模型后端支持本机已登录的 `claude` / `agy` 套餐 CLI，以及 API Key（存放在 macOS 钥匙串中，渲染进程无法读取）。

## 目录

```text
arc-next/      主项目：src/{main,preload,shared,engine,ui}、tests、trials、scripts
docs/arc/      规划、进度、阶段报告、设计方案
AGENTS.md      给编码 Agent 的完整项目指南
```

## 许可证

GNU AGPL-3.0-only，见 [`LICENSE`](LICENSE)。
