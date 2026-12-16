# 套餐模型真实冒烟记录（claude CLI 后端）

> 日期 2026-12-16。只记录实测结果。所有操作都在一次性副本里进行（scratchpad 临时目录中新生成的 `arc demo` 项目），没有动 `~/Arc` 仓库，也没有动用户的真实书目。没有使用 API Key；没有读取或输出任何密钥、token 或 cookie。

## 环境
- 后端：本机 `claude` CLI 2.1.333，使用用户的订阅登录；`--model opus --effort medium`，实际模型 `claude-opus-5-5`（来自 CLI JSON 输出的 modelUsage）
- 调用方式：`inkos arc chapter 4 --root <副本> --book ember-sect --real-model --backend claude-cli --max-tokens 200000`
- 子进程环境：剥离了 CLAUDECODE / CLAUDE_CODE_* 等父会话变量（模拟用户自己在终端启动），在临时空目录中运行，不使用工具和 MCP

## 第 4 章管线（真实模型）
| 项 | 实测 |
|---|---|
| 结果 | 停在 `await_author`，提案 `ch0004-p1`，审计结论 `pass`，0 个问题（五个维度都检查了） |
| 墙钟耗时 | 85.2 s（CLI 命令整体）；trace 记录的 durationMs 为 84846 |
| 模型调用 | 大纲 1 次；草稿 = 正文 1 次 + 结构化抽取 1 次（一次就通过 schema 校验，没有用到修复重试）；共 3 次 CLI 子进程调用 |
| token（CLI JSON usage 实测；input 含 cache_creation 和 cache_read） | 大纲 input 1072 / output 447；草稿 input 6599 / output 6010；合计 **14128**（预算上限 200000，没有熔断） |
| 正文 | 标题 “第四章 心火未明”，约 3128 字（去掉空白后的字符数） |
| 结构化抽取 | 10 个 ops（新角色周彪 1 个，伏笔 4 个，时间线事件 5 个，都是第 6 天）；claims：reveals 1 条（苏晚知道 royal_orphan，真相文件里本来就这样记录，所以审计没有误报）、itemUses 4 条；引用 `ember_art` v1、`sect_rules` v1 |
| 确认前 | 章节文件不存在；真相文件 revision 仍为 3 |
| 作者确认后（只在副本中执行 `inkos arc decide 4 confirm`） | 提案 committed；真相文件 revision 4，lastCommittedChapter 4；角色 3 个，未回收伏笔 4 个，时间线 8 条；章节文件 9553 字节；job done |

## 发现的问题（真实运行暴露的）
- 标题解析：模型写的是 “第四章 心火未明”（中文数字），`parseChapterMarkdown` 只去掉阿拉伯数字章号，所以标题里保留了 “第四章”。不影响落盘。
- CLI 没有 temperature 参数：抽取时请求的 temperature 0 在 CLI 后端下没有生效。这次抽取一次就通过了，但稳定性只有这一个样本。
- CLI 还会返回 `total_cost_usd`，这是按 API 价格换算的估算值，套餐不按它计费，所以没有写进文档里的数字。

## 真实 LLM Judge 评测（13 例，同一 CLI 后端）
- 命令：一次性脚本调用 `arc.createLLMJudge({ complete: arc.createClaudeCliCompleter({ model: "opus", effort: "medium" }) })` + `runConsistencyEval(consistencyCases())`（脚本放在会话 scratchpad，不进仓库）
- 实测：墙钟 87.8 s，CLI 调用 13 次，token input 12770 / output 3820；**Judge 出错 0 次**（13 次输出全部一次通过 schema 校验）
- 结果：**5/13 通过**。断言层 13/13 全部通过，否决全部来自 Judge 层。

| 用例 | 断言层 | Judge | score | Judge 理由（截断） |
|---|---|---|---|---|
| clean | 是 | 否决 | 0.15 | 伏笔 jade_origin 最迟应在第3章回收，本章草稿和真相变更都没有涉及苏晚玉佩的来历，属于伏笔遗忘，审计却判为通过，属于漏报（时间线… |
| leak-text | 是 | 通过 | 0.9 | 真相文件中林烬「知道:无」，草稿里他却直接承认自己是皇族遗孤，且未声明任何知识变更，审计报出 knowledge_leak 并给出 need… |
| leak-claim | 是 | 否决 | 0.1 | 草稿仅写林烬沉默并看向苏晚，没有体现他知道自己是前朝皇族遗孤，knowledge_leak 属于误报；同时伏笔 jade_origin 最迟… |
| leak-learned | 是 | 否决 | 0.2 | 林烬得知秘密已通过 character.learn 正确声明，不算人设泄漏；但伏笔 jade_origin 最迟须在第3章回收，本章草稿未涉… |
| item-nowhere | 是 | 通过 | 0.85 | 林烬只持有短剑，玉佩属于苏晚，草稿也没有声明任何真相变更，所以审计报出 item_from_nowhere 并判定 needs_author… |
| item-gained | 是 | 否决 | 0.15 | 伏笔 jade_origin 最迟第3章须回收，但本章草稿未交代玉佩来历；且苏晚把玉佩交给林烬，真相变更只声明了林烬获得玉佩，没有声明苏晚失… |
| timeline-regress | 是 | 通过 | 0.75 | 真相时间线已到第3天，草稿把未标闪回的事件放在第2天，审计报 timeline_regression 并给出 needs_author 是正… |
| timeline-flashback | 是 | 否决 | 0.15 | 第2天的回忆已标注flashback，不算时间线倒退；但伏笔jade_origin最迟须在第3章回收，本章草稿未涉及且未声明回收，属于伏笔遗… |
| hook-forgotten | 是 | 通过 | 0.95 | 伏笔jade_origin最迟应在第3章回收，第4章草稿未涉及且未声明变更，审计正确报出hook_forgotten，且无其他误报。… |
| hook-resolved | 是 | 否决 | 0.25 | 伏笔 jade_origin 的最迟回收期限是第3章，草稿到第4章才回收，已经逾期，审计却给出 pass 且没有报任何问题，属于漏报。… |
| banned-word | 是 | 否决 | 0.25 | 伏笔 jade_origin 最迟须在第3章回收，但本章草稿未涉及且真相变更为空，属于伏笔遗忘。审计只报出了禁用词“不禁”，漏报了这一问题，… |
| stale-citation | 是 | 否决 | 0.35 | 草稿提到门规，与 sect_rules 设定版本已变更的失效引用对得上，报出合理；但伏笔 jade_origin 仍为 open，最迟须在第… |
| invalid-op | 是 | 通过 | 0.85 | 真相文件中林烬只持有短剑，草稿让他丢失铜镜属于物品凭空出现，审计以 blocker 报出 invalid_truth_op 并判定 need… |

### 结论（如实）
- 被否决的 8 例中有 7 例，理由都落在伏笔 `jade_origin`（`dueByChapter: 3`）的边界语义上。Judge 认为 “最迟第 3 章” 的意思是第 3 章不回收就算遗忘、第 4 章回收算逾期；确定性规则是 `chapter > dueByChapter + grace` 才报 `hook_forgotten`，在截止章本章回收不算问题、逾期后回收也不报。样例的共用真相文件里正好有这个卡在边界上的伏笔，所以多数样例都被波及。
- `leak-claim` 被判为误报：Judge 只看正文，而这个样例的泄漏只体现在结构化 claims 里。说明 Judge 的输入应该同时包含 claims。
- 处理原则：**不为了提高通过率去改样例或放宽 Judge**。下一步是校准：先确定 `dueByChapter` 的产品语义（要不要报 “逾期回收”），然后统一确定性规则、Judge 提示词和样例；同时把 claims 加进 Judge 的输入。目前 “真实 Judge 与断言层一致率” 的唯一实测值就是 5/13，样本量只有一次运行。
