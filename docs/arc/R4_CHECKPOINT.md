# R4 检查点

更新：2026-12-16 22:55。分支 `arc/core`。

## 常驻规则（用户要求）
1. **每次汇报末尾带套餐额度剩余**：五小时窗口剩余百分比和恢复时间、周额度剩余。查不到就明说，不估。claude 的查法：`cd "$(mktemp -d)"; env -u CLAUDECODE claude -p "/usage" --output-format json --no-session-persistence </dev/null`，输出的是“已用”。
2. **测试统一用 flash**（2026-12-16 22:25）：测试、冒烟、试写验证优先用 `deepseek-flash` 或等价低档，不用 v4-pro、opus 高档。正式创作的默认分工不变。真实冒烟只跑 flash 一章，核对用量和金额，不多跑。
3. 没有 key，也不向任何人要 key。不擅自改默认分工。套餐试写仍受 200 万 token 封顶；API 金额另记。

## 已完成
见 `PROGRESS.md` 末尾和 `R4_REPORT.md`。

## 作者填好 key 之后的步骤
key 存在 `~/Library/Application Support/Arc Next/api-keys.json`（钥匙串加密，**不要打开或输出**）。只检查文件在不在。

1. `cd ~/Arc/arc-next && npm run build`，启动 App（不设 `ARC_NEXT_SCRIPTED`）。
2. 评测：四组、3 轮、`deepseek-flash` / `low`。单次上限 ¥5。看 `engine.status.apiSpend` 和 `evals.get` 的金额是否一致，并与 DeepSeek 后台核对。
3. 有失败项就跑 `evals.improve` 一轮。批准由作者决定。
4. 冒烟：新建一本测试书，把各阶段设成 `deepseek-flash` / `low`，建书并写**一章**，核对每次调用的 token、缓存、思考、金额。跑完恢复原设置。
5. 抽取复测：`ARC_NEXT_DATA_DIR=".../Arc Next/r3-trial" ARC_NEXT_KEY_FILE=".../Arc Next/api-keys.json"` 启动，对《死当》第 1、3 章跑 `evals.replay`。它不改动书，但打开时会把试写库升级到新版结构，先复制一份目录再用。
6. 把实测数字写进 `R4_REPORT.md`，替换“推算”和“待真实复测”。

遇到 `RATE_LIMITED` 或余额不足：停下，写检查点，不重试。

## 给 agy
- 契约：`arc-next/docs/UI_CONTRACT.md` 最后一节“R4 界面”。类型已在 `src/shared/ipc.ts`，引擎已实现，`ARC_NEXT_SCRIPTED=1` 可免费走完整流程（不过仍要先保存任意 16 位以上的假 key，否则会被拒绝）。
- 请用临时的 `ARC_NEXT_DATA_DIR` 测试，别把假 key 存进默认目录。
