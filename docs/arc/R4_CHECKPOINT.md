# R4 检查点

更新：2026-12-16 23:58。分支 `arc/core`。

## 常驻规则（用户要求）
1. **每次汇报末尾带套餐额度剩余**：五小时窗口剩余百分比和恢复时间、周额度剩余。查不到就明说，不估。claude 的查法：`cd "$(mktemp -d)"; env -u CLAUDECODE claude -p "/usage" --output-format json --no-session-persistence </dev/null`，输出的是“已用”。
2. **测试统一用 flash**（2026-12-16 22:25）：测试、冒烟、试写验证优先用 `deepseek-flash` 或等价低档，不用 v4-pro、opus 高档。正式创作的默认分工不变。真实冒烟只跑 flash 一章，核对用量和金额，不多跑。
3. 作者已在本机填好 key；不读、不输出，也不向任何人要 key。不擅自改默认分工。套餐试写仍受 200 万 token 封顶；API 金额另记。

## 已完成
见 `PROGRESS.md` 末尾和 `R4_REPORT.md`。

## 新版 App
- 桌面：`~/Desktop/Arc Next.app`（旧版仍是 `AI Agent 学习/Arc.app`，没有动）。两者名称、图标、数据目录都不同，**旧版里填的 key 新版读不到**，需要在新版「设置 → API Key」重新填。不去读旧版的 key。
- 重新打包：`cd ~/Arc/arc-next && npm run package`，产物在 `release/`。没有开发者证书，所以**每次换新包后第一次用 key，macOS 可能会问是否允许访问钥匙串**。弹窗没人点时，调用会一直等（23:42 那次等了约 8 分钟）。
- 已验证：打包版冒烟 3 轮通过；从最小 PATH 启动能找到 claude 和 agy；真实钥匙串加密保存、删除正常（用的是假 key，已删）。

## flash 复测：已完成，不要重复跑
- 冒烟、抽取复测、一轮真实 RSI、四次评测都有结果，数字见 `R4_REPORT.md` 第 1、3 节。原始 JSON 在 `~/Library/Application Support/Arc Next/r4-trial/`。
- 第 4 次评测（run 4）被时限中断，109/109；安全集三轮完整。缺 11 次，没有补跑。
- RSI 补丁被拒绝，没有可批准的版本。称呼题已改代码解决（`25b9157f`），桌面 App 是改后的包。
- 以后改了提示词或题目需要重测时，只跑评测：`cd ~/Arc/arc-next && node trials/r4-live.ts "$HOME/Desktop/Arc Next.app/Contents/MacOS/Arc Next" "<新的输出目录>" eval`。不要给它设短时限。

## 下一步
1. 作者给至少 10 个样本打分（样本库现在是空的），再跑 Judge 校准。Judge 不能和样本作者同一家模型。
2. 作者批准后才进 R5。

## 给 agy（三页已完成，`567a9990`）
- 契约：`arc-next/docs/UI_CONTRACT.md` 最后一节“R4 界面”。类型已在 `src/shared/ipc.ts`，引擎已实现，`ARC_NEXT_SCRIPTED=1` 可免费走完整流程（不过仍要先保存任意 16 位以上的假 key，否则会被拒绝）。
- Judge 新增**问题清单** `judged.issues`（必须改 / 可以更好，附原文和改法），见契约第 3 节。
- 请用临时的 `ARC_NEXT_DATA_DIR` 测试，别把假 key 存进默认目录。
