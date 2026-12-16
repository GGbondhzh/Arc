# R4 检查点

更新：2026-12-16 23:20。分支 `arc/core`。

## 常驻规则（用户要求）
1. **每次汇报末尾带套餐额度剩余**：五小时窗口剩余百分比和恢复时间、周额度剩余。查不到就明说，不估。claude 的查法：`cd "$(mktemp -d)"; env -u CLAUDECODE claude -p "/usage" --output-format json --no-session-persistence </dev/null`，输出的是“已用”。
2. **测试统一用 flash**（2026-12-16 22:25）：测试、冒烟、试写验证优先用 `deepseek-flash` 或等价低档，不用 v4-pro、opus 高档。正式创作的默认分工不变。真实冒烟只跑 flash 一章，核对用量和金额，不多跑。
3. 没有 key，也不向任何人要 key。不擅自改默认分工。套餐试写仍受 200 万 token 封顶；API 金额另记。

## 已完成
见 `PROGRESS.md` 末尾和 `R4_REPORT.md`。

## 新版 App
- 桌面：`~/Desktop/Arc Next.app`（旧版仍是 `AI Agent 学习/Arc.app`，没有动）。两者名称、图标、数据目录都不同，**旧版里填的 key 新版读不到**，需要在新版「设置 → API Key」重新填。不去读旧版的 key。
- 重新打包：`cd ~/Arc/arc-next && npm run package`，产物在 `release/`。没有开发者证书，所以**每次换新包后第一次用 key，macOS 可能会问是否允许访问钥匙串**。复测结束前不要替换桌面的 App。
- 已验证：打包版冒烟 3 轮通过；从最小 PATH 启动能找到 claude 和 agy；真实钥匙串加密保存、删除正常（用的是假 key，已删）。

## 作者填好 key 之后的步骤
key 存在 `~/Library/Application Support/Arc Next/api-keys.json`（钥匙串加密，**不要打开或输出**），只检查文件在不在。然后一条命令跑完四步，已用脚本答案演练过：

```bash
cd ~/Arc/arc-next && node trials/r4-live.ts "$HOME/Desktop/Arc Next.app/Contents/MacOS/Arc Next" "$HOME/Library/Application Support/Arc Next/r4-trial"
```
1. `eval`：四组 × 3 轮。2. `improve`：一轮真实 RSI，只产生候选，**批准由作者决定**。3. `chapter`：建书加一章，全部用 flash / low。4. `replay`：在《死当》试写库的副本上重新登记第 1、3 章。

第 4 个参数可以只跑某几步，例如 `chapter,replay`。结果 JSON 在输出目录，跑完把实测数字写进 `R4_REPORT.md`，替换“推算”和“待真实复测”。当天 API 上限 ¥20，单次 ¥5。**已经跑过的步骤不要重复跑。**

遇到 `RATE_LIMITED` 或余额不足：停下，写检查点，不重试。

## 给 agy
- 契约：`arc-next/docs/UI_CONTRACT.md` 最后一节“R4 界面”。类型已在 `src/shared/ipc.ts`，引擎已实现，`ARC_NEXT_SCRIPTED=1` 可免费走完整流程（不过仍要先保存任意 16 位以上的假 key，否则会被拒绝）。
- Judge 新增**问题清单** `judged.issues`（必须改 / 可以更好，附原文和改法），见契约第 3 节。
- 请用临时的 `ARC_NEXT_DATA_DIR` 测试，别把假 key 存进默认目录。
