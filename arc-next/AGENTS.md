# AGENTS.md — `arc-next/` 子目录说明

本目录是 Arc Next 重写版主开发目录。项目铁律、贡献边界、当前状态、开发/打包/密钥/额度规则与完整文档地图请先阅读仓库根目录的唯一入口 [`../AGENTS.md`](../AGENTS.md)；后续规划与待拍板项见 [`../docs/arc/ROADMAP.md`](../docs/arc/ROADMAP.md)，阶段实测记录见 [`../docs/arc/PROGRESS.md`](../docs/arc/PROGRESS.md)。

## 常用命令（在 `~/Arc/arc-next` 执行）

- 类型检查：`npm run typecheck`
- 构建：`npm run build`
- 系统 Node 测试：`npm test`
- Electron Node 测试：用 Electron 二进制配合 `ELECTRON_RUN_AS_NODE=1` 运行 Vitest（与系统 Node 双运行时均需全过，基线 12 文件 / 202 项）
- 打包 `.app`：`npm run package`（自动使用 `Arc Next Local Signing` 证书并设置 Helper `LSBackgroundOnly`；详见 `docs/SIGNING.md`）
- 打包 `.dmg`：`npm run dmg`

## 子目录硬约束

- 不引用仓库根 `packages/*` 旧代码。
- 严禁修改 `assets/inkos-skills/` 下任何上游 Skill 原文（启动时有 SHA-256 校验）。
- 联调/评测/耐久测试使用 `deepseek-flash / low`，不得擅自更改正式创作默认全 `claude` 配置。
