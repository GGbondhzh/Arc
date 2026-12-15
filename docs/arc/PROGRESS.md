# Arc 阶段进度（仓库内副本）

主进度文件：`~/Desktop/AI Agent 学习/Arc进度.md`（含 commit hash 与下一步）。

- 阶段 A（落地基 + 架构映射）：完成，`docs/arc/ARCHITECTURE_MAPPING.md`。
- 阶段 B（核心闭环）：完成，代码在 `packages/core/src/arc/`，测试 `packages/core/src/__tests__/arc-*.test.ts`，演示 `pnpm arc:demo`（3 章），评测 `pnpm arc:eval`（13/13）。
- 环境：Node v26.14.0 + `npx pnpm@9`（9.15.9，非全局）；全仓 build / typecheck / test 通过。
- 未完成项见映射文档末尾“尚未做”。
