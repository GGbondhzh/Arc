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
