# Arc 阶段进度（仓库内副本）

主进度文件：`~/Desktop/AI Agent 学习/Arc进度.md`。

- 阶段 A：架构映射 `docs/arc/ARCHITECTURE_MAPPING.md`
- 阶段 B：核心闭环 `packages/core/src/arc/`（d68041d1）
- 阶段 C：合并 UI 分支 arc/ui-liquid-glass（af11c907 → merge d377e3a5）；三篇文档：
  - `docs/arc/Arc项目解析.md`
  - `docs/arc/Arc架构与面试深度QA指南.md`
  - `docs/arc/Arc评测体系与RSI QA.md`
- 合并后：build / typecheck / test 通过（core 849、studio 311、cli 88），arc:eval 13/13，arc:demo 3 章通过。
- 未完成：真实模型适配器；接入上游 runner / Studio API；Node 22 / pnpm 正式安装待用户决定。
