# Arc 市场雷达方案（arc-next · 只出方案不写代码）

> **文档归属**：仓库正本（`~/Arc/docs/arc/Arc市场雷达方案.md`）；桌面副本为 `~/Desktop/AI Agent 学习/Arc市场雷达方案.md`。修改以本文件为准。
> 日期：2026-12-17。适用：`~/Arc/arc-next`（R5 收官后的下一个能力）。
> 性质：设计方案。本次**未改 arc-next 任何代码**，只读了上游 InkOS 代码 / Skill 和 arc-next 现有架构，并对公开榜单页面做了低频实测。
> 数字口径：**【实测】**= 本机今天亲手请求或读代码得到；**【读码】**= 从仓库源码直接读出；**【二手】**= 搜索引擎摘要或第三方文章转述，未打开原始出处核对；**【估算】**= 推算，附推算依据。

---

## 0. 一句话结论

InkOS 的市场研究 **Skill 写得对**（证据/解读/建议分离、不把爆款当公式、研究不改 canon、进书要显式绑定），但它的 **Radar 代码没做到**：数据源硬编码在番茄 App 私有接口和起点 HTML 正则上，失败时静默吞掉，建议里直接带对标书名，结果落在项目根的 JSON 文件里，定时每 6 小时跑一次。

Arc 版的设计点是：**把 Skill 里的"提示词约定"变成"代码与数据库保证"**，和 Arc 的铁律一致：数据库守卫事实，模型只做推理与提案，作者拥有最终决策。

- 数据源**分档、有出处标签**，只有实测合规的公开页面才允许自动抓取；
- 报告结构上**强制三段分离**，并由确定性规则核查（数字必须能在证据里找到、对标书名不得出现在建议里、没有证据的档位不准写市场数字）；
- 研究产物存在**独立的追加式表**里，写章上下文组装器根本不读这些表；
- 想让研究影响一本书，只能由作者**显式绑定**一张自己改过的「定位卡」（关键级操作，绑定内容哈希），或者作者把建议当成自己的指令再走现有的建书 / 写章提案确认流程。

---

## 1. 上游 InkOS 的做法（读码提炼）

### 1.1 读了哪些东西

| 文件 | 作用 |
|---|---|
| `packages/core/skills/inkos-long-market-research/SKILL.md` + `references/research-rubric.md` | 长篇市场研究方法（arc-next 已原样收录于 `arc-next/assets/inkos-skills/`，带 SHA-256 校验） |
| `packages/core/skills/inkos-short-market-research/SKILL.md` + `references/short-market-rubric.md` | 短篇对标方法（标题承诺、首屏压力、反转因果……） |
| `packages/core/src/agents/radar.ts` / `radar-source.ts` / `radar-tool.ts` | Radar 代理、数据源、结构化输出 schema |
| `packages/core/src/pipeline/runner.ts:467` `runRadar()`、`pipeline/scheduler.ts` | Radar 依赖 market Skill；守护进程定时扫描 |
| `packages/cli/src/commands/radar.ts`、`project-bootstrap.ts` | `inkos radar scan`，结果存 `radar/scan-<时间>.json`；默认 `radarCron: "0 */6 * * *"` |
| `packages/core/src/agent/agent-tools.ts`（`research_web` / `ingest_material` / `retrieve_material` / `manage_book_reference`） | 研究报告、资料入库、按书绑定 |
| `packages/core/src/references/reference-context.ts` | 已绑定资料如何进入写章上下文 |

### 1.2 五个问题上的做法

| 问题 | Skill 里怎么说（方法层） | 代码里怎么做（实现层）【读码】 |
|---|---|---|
| **数据来源** | 当前判断用 `research_web`；用户给的报告 / URL 用 `ingest_material` | `FanqieRadarSource` 调 `api-lf.fanqiesdk.com/.../rank_list/v2/?aid=13&side_type=10/13`（番茄 SDK 接口，热门榜 / 黑马榜各 15 条），UA 填 `InkOS/0.1`；`QidianRadarSource` 抓 `www.qidian.com/rank/` 用正则抠书名（最多 20 条）；另有 `TextRadarSource` 把外部文字当数据源注入。`research_web` 走 Tavily 搜索（需要 `TAVILY_API_KEY`），只搜一条查询（`buildQueries` 原样返回 topic）。**数据源失败一律 `catch {}` 静默跳过** |
| **证据 / 解读 / 建议分离** | "Separate observed evidence, interpretation, and creative recommendation"；rubric 要求记录来源、发布日期、观察窗口、平台、一手 / 三方 / 推断；市场级结论至少两个来源；缺证据就说缺 | Radar 输出 schema 只有 `{platform, genre, concept, reasoning, benchmarkTitles[]}` + `marketSummary`：**没有证据条目和 id**，三段分离只靠提示词一句"每条判断必须引用输入中的具体证据" |
| **不把爆款当公式** | "Do not treat rankings, popularity, or one successful book as a writing formula. Extract mechanisms and uncertainty"；交付物要有风险 / 饱和 / 反信号，给 2–3 个差异化方向；不得照抄书名、人物配置、名场面、措辞 | schema 字段 `benchmarkTitles` **鼓励把对标书名直接放进建议**；没有反信号字段；没有任何代码层检查 |
| **研究不污染 canon** | "Research never mutates book canon" | `research_web` 报告写到 `.inkos/research/*.md`，Radar 写到 `radar/*.json`，都不碰书和真相文件 ✅ |
| **进书要作者显式动作** | 要在写章时可用，先归档，再用 `manage_book_reference` 显式绑定 | `manage_book_reference bind` 写 `reference_bindings.json`（带 `uses` / `note`），资料本体只存一份；写章时由选择器挑相关小节进上下文，标记 `compressible`，"不覆盖作者意图和 canon" ✅。但 **bind 是模型可调用的工具**，"显式"依赖模型自觉，没有独立的作者确认关口 |

**提炼**：InkOS 在"隔离"上做得扎实（独立目录 + 绑定清单）；在"证据纪律"和"防公式"上停在提示词层；数据源层既脆又有合规风险。arc-next 重写时 `REWRITE_INVENTORY.md` 把市场研究 Skill 和 `RadarView` 都标为**丢弃**（原因：强依赖外部抓取、非核心）。本方案就是在 R5 之后把它以 Arc 的方式**重新拿回来**。

---

## 2. 中文网文市场数据可得性调研

### 2.1 实测：公开榜单页面（2026-12-17 约 19:45，本机）

方法：每个 URL **只发 1 次 GET**，间隔 2 秒，不带 Cookie、不登录，请求头为普通桌面浏览器 UA；先读 `robots.txt`。**遇到人机验证/挑战页即停止，不尝试绕过**。

| 平台 | robots.txt | 榜单页 | 页面可读性 | 结论 |
|---|---|---|---|---|
| **番茄** `fanqienovel.com/rank` | 200，`User-agent: * Allow:/` | 200，81,266 字节，服务端渲染 | 页面明文可读：榜单说明、男频 19 / 女频 18 个分类名、"在读"数字（如 22.5万）、"统计时间截止至 12-16 24:00"、"排行榜每天下午3点前更新截止到上一日的排名数据"、"仅排1000在读以上的作品"、阅读榜 = 30 万字以上 / 新书榜 = 30 万字以下。**书名与简介使用自定义字体混淆**：页面里有 3,842 个私用区字符，纯文本里书名残缺 | **部分可用**：分类结构、在读数、榜单规则可以自动读到；书名 / 简介要用户从浏览器里自己复制。**解码混淆字体就是绕过技术保护措施，不做** |
| **起点** `qidian.com/rank/`、`/rank/yuepiao/` | **robots.txt 本身也返回挑战页** | 均为 HTTP 202，209 字节，正文只有一个加载 `/C2WF946J0/probe.js` 的脚本（JS 人机挑战） | 拿不到任何内容 | **不能自动抓取**，只能用户粘贴。推断：InkOS `QidianRadarSource` 的同款请求在今天大概率返回空列表（未实际运行 InkOS 代码验证） |
| **晋江** `jjwxc.net` | 200，`Allow: /`，仅 `Disallow: /sp` | `topten.php` 返回 200，16,527 字节（gzip，GB18030 编码） | 默认返回编辑「看文指南」页 + 完整榜单导航（月榜 / 季榜 / 收入金榜 / 新晋作者榜……）；**具体榜单子页这次没有逐个实测** | **待逐页确认**：robots 允许、页面是传统 HTML，可以列为候选，接入前先逐页实测 |
| **纵横** `zongheng.com/rank` | 404（没有 robots.txt） | 200，83,871 字节 | 月票 / 畅销 / 新书 / 点击 / 推荐等榜单的书名与票数**均为明文** | **可用**（无 robots 时按保守频率处理） |
| **七猫** `qimao.com/paihang` | 200，`Allow:/` | 200，106,335 字节 | 大热榜（"基于昨日书籍热度排行"）的书名、作者、分类、字数、简介、热度值**均为明文** | **可用** |

> InkOS 用的番茄 `api-lf.fanqiesdk.com` 接口属于 App 端 SDK 接口，不是公开网页、也没有公开文档。本次**未实测**，Arc **不采用**。

### 2.2 公开聚合与第三方（【二手】，均未逐一打开原文核对）

| 类别 | 例子 | 能提供什么 | 层级与使用建议 |
|---|---|---|---|
| 年度行业报告 | 中国社科院《中国网络文学发展研究报告》、中国音数协相关年度报告（搜索摘要提到 2025 年用户规模、作者规模、市场规模等数字） | 大盘规模、题材大类占比、平台格局 | **公开聚合 / 二手**。只能做背景，不能代替榜单证据；引用时要让用户提供原文链接，作为 L1 资料入库 |
| 平台官方作者渠道 | 番茄作家专区 / 作家助手的题材指南、征文；阅文作家专区 / 作家助手 | 官方风向、征文主题；作者后台自己书的数据（读完率、追读等） | 一手，但**需要登录**：Arc 不代登录，只接收作者自己导出或复制的内容 |
| 第三方榜单聚合站 | 起点图（qidiantu）、BookLink 等（搜索摘要提到可看历史榜单、月票复盘等） | 历史榜单、跨站聚合 | **三方 / 二手**，数据本身也是抓来的，合规链条不清。**不做程序化接入**；用户自己粘贴时标"三方" |
| 商业数据服务 | 艺恩等文娱数据商（搜索摘要提到 IP 热度指数） | IP 改编热度、跨平台指数 | 没查到面向个人的公开 API 或价格，**未核实**，不纳入规划 |
| 盗版 / 搬运站 | — | — | **一律不碰**（不抓取，也不接收这类来源当证据） |

### 2.3 合规边界（【二手】律所 / 法规解读文章摘要，不构成法律意见）

- **"公开"不等于可以随意抓取**：绕过反爬或技术管理措施、无视 robots、造成"实质性替代"（用户不用回原站就能拿到同样的内容）的抓取，在司法实践中容易被认定为不正当竞争；新修订的《反不正当竞争法》增加了数据获取条款。
- 网文正文和付费章节受著作权保护；抓取正文搬运属于刑事高发区。
- 由此 Arc 定下**六条硬规则**：
  1. 只读公开、无需登录的榜单页；
  2. 先查 robots，被禁止就不抓；
  3. 遇到挑战页、混淆字体、签名接口一律停下，转成"请用户粘贴"，不逆向；
  4. 频率不超过平台自己的更新节奏（番茄榜单每天更新一次，那就每榜每天最多抓 1 次）；
  5. 只存提取后的结构化条目和简短摘录，不存整页 HTML，不抓正文；
  6. 研究结果只在本机给作者自己用，不再分发，不拿去训练模型。

---

## 3. Arc 市场雷达：定位

**它不是"爆款预测器"，而是"带出处的选题与定位助手"。** 三个阶段各有边界：

| 阶段 | 能帮什么 | 明确不做 |
|---|---|---|
| **选题前**（还没想好写什么） | ① 赛道地图：某平台有哪些分类、榜单规则怎么排（例如番茄"按在读排、仅排 1000 在读以上"）、各分类头部在读量级；② 新书榜 vs 阅读榜对照，找"新书里冒头、阅读榜还少"的方向，作为**待验证信号**；③ 平台适配：免费按在读排序 vs 付费按月票排序，对应不同的读者承诺；④ 输出 2–3 个差异化方向 + 每个方向的反信号 + 要问作者的问题 | 不给"必火题材"，不给单一答案，不排"成功概率" |
| **开书前**（有了 premise） | ① 对标拆机制：用户喂几本对标作品的简介 / 开篇，按 InkOS 短篇 rubric 拆"标题承诺、首屏压力、主角欲望、信息差、爽点前的情绪缺口、反转因果"；② 差异化检查：自己的 premise 和榜单简介是否撞车（规则 + 模型双判）；③ 作者确认一张**「定位卡」**（目标平台、读者承诺、核心机制、刻意避开的套路）；④ 定位卡可以**预填建书 premise**，由作者修改后再发起现有的建书任务 | 不生成书名清单去模仿，不复制人物配置或名场面 |
| **连载中**（已有章节） | ① 低频"承诺体检"：拿已绑定的定位卡对照最近 N 章，看读者承诺有没有跑偏（主要用自己书的数据，市场数据只是参照）；② 重跑雷达时提示"赛道变化"（同一分类本周 vs 上周的变化）；③ 建议只以"给作者的选项"呈现，作者采纳后变成作者自己的写章指令 | **不因为追热点自动改设定、改伏笔**；不自动生成提案 |

---

## 4. 数据来源分级（供拍板）

| 档位 | 内容 | 谁发起网络请求 | 证据标签 | 允许写进报告的内容 |
|---|---|---|---|---|
| **L0 纯定性** | 不联网；作者描述 + 模型先验 + InkOS 方法 | 无 | `prior`（模型先验） | 只能写机制、问题清单、方向假设。**报告里出现排名或数字就被规则拦下** |
| **L1 用户喂料** | 用户粘贴榜单文字 / 对标简介 / 报告；或给一个公开 URL，由作者点击后 Arc 抓**这一页、一次** | 作者显式触发 | `user_pasted` / `user_url`，再细分 `first_party`（平台页面）/ `third_party`（聚合站）/ `report`（行业报告） | 可以写数字，但每个数字必须能在对应证据里原样找到 |
| **L2 公开榜单白名单** | 只接实测通过的页面：纵横、七猫、番茄（只取分类结构、在读数、榜单规则）；晋江逐页实测后再加；起点不接 | 作者手动点"刷新"；不做定时守护 | `observed`（适配器抓取），带抓取时间、URL、榜单统计截止时间 | 同 L1；市场级结论要 ≥2 个来源，否则降级为"单源信号" |
| **L3 第三方 / 付费** | 第三方聚合站、商业数据服务 | — | `third_party` | **本期不做**；只接受 L1 方式手工喂入 |

**推荐**：最小可用版只做 **L0 + L1**；L2 作为第二阶段。理由：L1 已经覆盖起点（作者自己浏览器能看就能复制），零维护，也不改变"Arc 只连模型接口"的现状。

---

## 5. 与 Arc 现有架构的接法

### 5.1 现状约束（读码确认）

- arc-next 有**三类记忆、物理分表**：故事事实（`entity_versions` / `chapter_revisions`，触发器要求必须有已确认提案）、作者偏好（`preferences`，跨书）、参考资料（`reference_versions`，追加式版本）。
- **关键发现**：`queries.ts:145` 的 `references(bookId)` 查询是 `WHERE book_id IS NULL OR book_id=?`，也就是说**不挂书的全局资料会自动进入每一本书的写章检索候选**（`context/assemble.ts:98`，归入"参考资料"区）。所以**市场报告绝不能存成全局 reference**，否则就是最典型的污染路径。
- IPC 四级：`read / reversible / external（花模型额度或钱）/ critical（改可信事实或上限）`；`preferences.add` 就是 critical。
- 模型后端（claude / agy CLI）都以禁用工具模式运行，**模型自己不能联网**；目前引擎对外只连模型 API。
- `inkos-long-market-research` / `inkos-short-market-research` 已随 21 个 Skill 原样收录并做了哈希校验，但 `engine/skills/packs.ts` 里还没有分配给任何步骤。

### 5.2 总体数据流

```mermaid
flowchart LR
  subgraph IN["来源（分档）"]
    P["L1 用户粘贴 / 单页 URL"]
    A["L2 白名单适配器（手动刷新）"]
    Z["L0 无证据（模型先验）"]
  end
  P --> S[("market_sources<br/>追加式快照：URL/时间/档位/哈希/摘录")]
  A --> S
  S --> J["market.analyze 任务<br/>挂载 market Skill，结构化输出"]
  Z --> J
  J --> C["确定性检查<br/>数字溯源 / 书名泄漏 / L0 禁数字 / 单源降级 / 过期"]
  C --> R[("market_reports<br/>证据 / 解读 / 建议 三段，带 id 互引")]
  R -->|"作者编辑 + 显式绑定（critical，绑定 contentHash）"| K["定位卡 → 按书资料<br/>reference_versions(book_id 必填)"]
  R -->|"作者采纳某条建议"| F["预填建书 premise / 写章 instruction<br/>（作者自己的文字）"]
  F --> JOB["现有 foundation / chapter 任务"]
  JOB --> PR["现有提案 awaiting_author → confirmed → committed"]
  K --> CTX["写章上下文组装（只读已绑定的卡）"]
  R -. "组装器不读，测试守护" .-x CTX
```

### 5.3 研究产物存哪（新增 3 张追加式表，沿用现有触发器风格）

| 表 | 关键字段 | 守卫 |
|---|---|---|
| `market_sources` | `id, tier(prior/user_pasted/user_url/observed), origin(first_party/third_party/report), platform, list_name, url, fetched_at, window_end(榜单统计截止时间), entries(JSON：名次/书名/作者/分类/字数/指标/简介摘录≤N 字), content_hash` | 不允许 UPDATE / DELETE（`ARC_APPEND_ONLY`），不存整页 HTML |
| `market_reports` | `id, version, scope(选题/开书/连载), book_id NULL 或指定, sources(JSON id 列表), evidence[], interpretations[], recommendations[], gaps[], counter_signals[], checks(JSON), content_hash, model_call_id` | 只追加；每个 interpretation 必须引用 ≥1 个 evidence id；每个 recommendation 必须引用 interpretation id，且附反信号 |
| `market_bindings` | `id, version, book_id NOT NULL, report_id, report_hash, card_text(作者改后的定位卡), reference_id, reference_version, confirmed_by, created_at` | 只追加；解绑 = 新版本 + 对应 reference 写 NULL 版本（复用现有资料删除方式） |

报告 JSON 的核心形状（示意）：

```text
evidence:        [{ id:"E1", source:"S3", quote_or_number:"在读 22.5万", window:"截至 12-16 24:00" }]
interpretations: [{ id:"I1", cites:["E1","E4"], claim:"…", confidence:"low|mid|high", alternative:"另一种解释…" }]
recommendations: [{ id:"R1", cites:["I1"], direction:"…", mechanism:"…", counter_signal:"…", saturation_risk:"…", avoid:["不要照搬的元素"] }]
gaps:            ["看不到的东西：落榜书的分母、付费转化、留存……"]
```

### 5.4 如何不污染真相文件（四道闸）

1. **物理隔离**：market 三张表不在 `assemble.ts` 的读取范围里；新增一个测试，断言"未绑定时，任何写章上下文里都不出现 market source / report 的 id 或摘录"（和现有 `FORBIDDEN` 越权测试一个思路）。
2. **不走全局资料**：绑定只能写**挂书的** reference（`book_id` 必填），从代码层面堵死 §5.1 里 `book_id IS NULL` 那条全局路径。
3. **不进偏好**：雷达**永远不调用** `suggestPreference` / `insertCandidate`，不生成跨书偏好候选（测试守护）。
4. **不直接产生提案**：雷达没有写 `proposals` 的入口。它影响故事的方式只有两种，都经过作者的手：
   - 作者把建议改写成建书 premise 或写章 instruction → 走现有任务 → 现有提案状态机 + 四维核验 + 同事务确认；
   - 作者绑定定位卡 → 只作为"资料"按需检索进上下文，标"市场定位（作者绑定，非故事事实）"，和事实冲突时事实优先（沿用 `packs.ts` 里 BOUNDARY 的写法）。

### 5.5 作者显式绑定 = 一次 critical 操作

- 新 IPC：`market.bind`（**critical**）和 `market.unbind`（critical）。
- 交互：报告页 → 作者勾选要带走的条目 → 系统生成一张草稿定位卡 → **作者必须编辑或确认全文**（默认去掉所有对标书名）→ 点"绑定到《某书》"。
- 绑定时记录 `report_hash`：报告如果被重新生成，旧的绑定在界面上标 `stale`，提示作者复核（照搬提案 `contentHash` 的思路）。
- 绑定后定位卡作为该书的 reference 版本存在，自动享受现有的**引用版本 + SHA-256 + "依据变更后列出受影响旧章（只提醒不自动改）"**能力，不用新写上下文代码。

### 5.6 新增 IPC 与工具分级

| 方法 | 级别 | 说明 |
|---|---|---|
| `market.sources.add` | reversible | 用户粘贴文本 / 上传 |
| `market.sources.fetchUrl` | external | 作者点击后抓单个公开 URL；先查 robots，遇挑战页返回 `NEEDS_PASTE` |
| `market.refresh` | external | L2：按白名单适配器刷新；每榜每天限 1 次（缓存命中直接返回） |
| `market.analyze` | external | 模型分析；沿用现有调用前按最坏情况预占预算、双轨账本、Trace（`skillHash` 记录 market Skill 哈希） |
| `market.reports.list/get`、`market.sources.list` | read | — |
| `market.bind` / `market.unbind` | **critical** | 见 §5.5 |

实现位置建议：`src/engine/market/`（`sources.ts` 适配器、`checks.ts` 确定性规则、`analyze.ts` 步骤、`store` 扩展）；`packs.ts` 新增 `market` 包（`inkos-long-market-research/SKILL.md` + `references/research-rubric.md`，开书阶段对标再加 `inkos-short-market-research` 的 rubric）。

### 5.7 防"爆款当公式"：规则先行（沿用 Arc 的确定性规则引擎思路）

| 规则 | 动作 |
|---|---|
| `NUMBER_UNGROUNDED`：解读或建议里的数字在引用的证据里找不到 | 阻断，要求重写 |
| `L0_HAS_NUMBER`：L0 报告出现排名 / 在读 / 票数等数字 | 阻断 |
| `TITLE_LEAK`：快照里任一书名（≥3 字）出现在建议或定位卡里 | 警告，定位卡默认删除 |
| `SINGLE_SOURCE_MARKET_CLAIM`：市场级结论只有 1 个来源 | 降级标"单源信号" |
| `NO_COUNTER_SIGNAL` / `ONE_DIRECTION`：建议缺反信号，或只给 1 个方向 | 阻断（rubric 要求 2–3 个差异化方向） |
| `STALE_EVIDENCE`：证据的榜单截止时间超过 N 天（默认 14 天，可调） | 标过期 |
| `SURVIVORSHIP_GAP`：报告缺"看不到的东西"段落 | 阻断（榜单只展示赢家，没有分母） |

这些规则会同时写进 Arc 评测集，作为**新增的规则用例**（见 §6 M0）。

---

## 6. 分阶段落地

### M0 最小可用版（推荐先做）

**范围**

1. 数据源只做 **L0 + L1**：粘贴文本 + 单页 URL 抓取（作者点击、先查 robots、遇挑战页提示粘贴）。不写任何站点适配器，不做定时任务。
2. 三张追加式表 + 触发器。
3. `market.analyze`：一次结构化调用，挂 `market` Skill 包，输出证据 / 解读 / 建议 / 缺口 / 反信号；跑 §5.7 的 7 条规则。
4. 报告页（只读展示 + 勾选生成定位卡）+ `market.bind` / `unbind`（critical）。
5. "用定位卡预填建书 premise"按钮（只填进输入框，作者改完再自己点"建书"）。
6. 测试与评测：隔离测试（未绑定不进上下文、不产生偏好候选、不写提案）；规则用例约 7–9 条进评测集（规则组，零模型成本）。

**验收标准**：用《死当》副本跑一遍"粘贴番茄悬疑分类榜文字 → 报告 → 绑定定位卡 → 写下一章"，Trace 里能看到定位卡以"资料"身份被引用，并附版本和哈希；解绑后下一章不再引用；全程 `entity_versions` 没有任何由雷达产生的写入。

**工作量【估算】**：约 800–1,200 行 TS + 300 行测试（参照：arc-next 现有源码 11,862 行 / 测试 2,273 行，覆盖了远多于此的能力）。

### M1 公开榜单白名单（L2）

- 适配器：纵横、七猫（明文）；番茄（只取分类结构 + 在读数 + 统计截止时间，书名和简介留给用户粘贴）；晋江逐页实测后再决定。**起点不做适配器。**
- 每个适配器配一份保存下来的页面夹具，做解析测试；运行时先查 robots；解析失败就明确报"未取到"，**不静默吞掉**（对比 InkOS 的 `catch {}`）。
- 快照对比："同一分类本周 vs 上周"的变化，作为连载中的"赛道变化提醒"素材。

### M2 连载承诺体检 + 资料扩展

- 定位卡 vs 最近 N 章的读者承诺对照（复用 Judge 和 `reader-contract-and-progression` 方法）。
- 行业报告 / 第三方聚合内容以 L1 方式入库，并标层级。
- 可选：接入搜索 API（会新增一个 Key，需要单独拍板）。

### 明确不做

起点自动抓取、字体解码、App 私有接口、代登录、盗版站、定时守护扫描、把抓取内容用于训练、"爆款概率"打分。

---

## 7. 成本

| 项 | 数值 | 依据 |
|---|---|---|
| 单次分析 token | **【估算】约 1–2 万 token** | 输入：3 个榜单 × 30 条 × 约 60 字 ≈ 5,400 字，再加 market Skill + rubric（约 1–2 千字）和指令；输出 2–3 千 token。参照【实测】R0 中 agy 单次固定约 10,100 输入 token |
| DeepSeek flash 金额 | **【估算】约 ¥0.03–0.05 / 次** | 用 R5 实测的综合单价推算：¥3.8082 ÷ 1,475,739 token ≈ ¥0.0026 / 千 token |
| claude 套餐 | **【估算】约 1–2 万套餐 token / 次** | 同上 token 估算；不影响 API 金额账本 |
| 规则检查 / 隔离测试 | 0 模型成本 | 确定性代码 |
| 抓取维护（M1） | **【估算】每个适配器约 50–100 行 + 1 份夹具**；改版频率未知，没法给出维护周期 | 页面一改版，夹具测试就会失败，转人工修。M0 不涉及 |
| 网络 | 每榜每天 ≤1 次 | 番茄榜单页面自述"每天下午3点前更新"【实测】，更频繁抓取没有新信息 |

---

## 8. 风险与合规

| 风险 | 缓解 |
|---|---|
| 抓取违反平台规则 / 不正当竞争 | §2.3 六条硬规则；M0 不做适配器；挑战页 / 混淆字体一律转粘贴 |
| 著作权（简介、开篇是他人作品） | 只存短摘录，不抓正文；对标拆解只提炼机制；`TITLE_LEAK` 规则 + 定位卡默认去掉书名 |
| 模型编造市场事实（L0 尤其容易） | `L0_HAS_NUMBER`、`NUMBER_UNGROUNDED` 阻断；L0 报告整体标"无实时证据" |
| 幸存者偏差 / 追热点导致同质化 | 强制写"看不到的东西"和反信号；至少 2 个差异化方向；连载阶段只做承诺体检，不建议改设定 |
| 时效 | 证据带榜单截止时间，超期标过期；报告页显示"数据截至" |
| 研究污染 canon / 偏好 | §5.4 四道闸 + 测试 |
| 适配器脆弱 | 夹具测试；失败明确报错；M1 才引入 |
| 隐私与密钥 | M0 不需要新 Key；引擎沿用现有 Key 隔离；单页抓取不带 Cookie |
| 许可证 | market Skill 已在 AGPL 范围内原样收录，并带来源提交和哈希，无新增问题 |

---

## 9. 面试讲法

**一句话**：InkOS 把"研究别当公式、别改 canon"写进了提示词；我把它变成了 schema、确定性规则和数据库隔离，并且把数据源合规当成一等设计约束。

| 维度 | InkOS Radar | Arc 市场雷达 |
|---|---|---|
| 数据源 | 硬编码番茄 SDK 接口 + 起点正则；失败静默跳过；每 6 小时定时跑 | 四档来源 + 出处标签；适配器上线前先实测 robots 和页面结构；起点今天实测为 JS 挑战页，所以只接受粘贴；失败明确报错；不定时 |
| 证据纪律 | 提示词要求引用证据，输出 schema 里没有证据结构 | 证据 / 解读 / 建议三段带 id 互引；7 条确定性规则先行 |
| 防公式 | schema 里有 `benchmarkTitles` 字段 | 反信号、≥2 个方向、幸存者偏差段落都是必填；书名泄漏检查 |
| 隔离 | 独立目录 + 绑定清单（做得好） | 独立追加式表；绑定只能挂书；组装器不读；三条隔离测试 |
| 显式绑定 | `manage_book_reference` 是模型能调用的工具 | `market.bind` 是 **critical** 级，只能由作者在界面上触发，绑定内容哈希，报告变化后标 stale |
| 进故事的路径 | 绑定资料进上下文 | 定位卡进上下文（标非事实）；建议只有经作者改写成 premise / instruction 才进入**现有**提案确认流 |
| 可评测 | 无 | 规则用例进评测集（零成本回归） |

**可以展开讲的三个设计点**

1. **找到一条真实的污染路径**：arc-next 的全局资料（`book_id IS NULL`）会进入所有书的检索候选。如果"市场报告存成资料"这种看似合理的做法上线，所有书都会被污染。所以绑定强制挂书，报告单独建表。
2. **合规当约束，而不是事后补丁**：同一天实测了 5 个平台，按"明文可读 / 部分混淆 / 挑战页"分档；遇到挑战页和混淆字体就停，转成用户粘贴。数据少一点，换来的是可解释、可持续。
3. **和 Arc 已有机制同构**：critical 级 IPC、内容哈希绑定、追加式表、确定性规则先行、评测集回归、Trace 记录 Skill 哈希，都是复用，不是另起炉灶。

---

## 10. 需要拍板的问题

1. **数据源档位**：A. 只做 L0 + L1（推荐）；B. M0 就加 L2 白名单；C. 引入第三方 / 付费（不推荐）。
2. **是否允许引擎主动发起非模型的网络请求**（L1 单页 URL 抓取就需要）。不允许的话，M0 就只接受粘贴。
3. **定位卡进上下文的方式**：复用按书资料（推荐，零新上下文代码），还是单开一个"市场定位"区并给独立预算（和偏好一样不挤占事实）。
4. **分析默认用哪个模型**：`deepseek-flash`（便宜）还是 `claude`（和正式创作一致）。
5. **晋江是否进入 M1**：需要先逐页实测榜单子页。

---

## 附：本次调研证据

- 实测脚本：每个 URL 发 1 次 GET、间隔 2 秒、不带 Cookie，原始返回保存在本地临时目录（未入库）。
- 读码位置：`~/Arc/packages/core/src/agents/radar*.ts`、`~/Arc/packages/core/skills/inkos-*-market-research/`、`~/Arc/packages/core/src/agent/agent-tools.ts`、`~/Arc/packages/core/src/references/*.ts`、`~/Arc/arc-next/src/engine/{db/schema.ts,queries.ts,context/assemble.ts,skills/packs.ts}`、`~/Arc/arc-next/src/shared/ipc.ts`、`~/Arc/docs/arc/REWRITE_INVENTORY.md`。
- 网上调研是通过搜索引擎摘要完成的（第三方聚合站、行业报告数字、法律解读），文中都已标【二手】。
