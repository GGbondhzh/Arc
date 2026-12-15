# Arc Studio API 接口契约（Core ↔ UI）

> **状态**：阶段 D 已按本契约实现后端（`packages/studio/src/api/arc-routes.ts`）。与原稿不一致之处以代码为准，见文末 **§5 实现对照与修正**。
> **Core 参考源**：`packages/core/src/arc/{proposal,chapter-job,audit,truth,trace,citation,hash,paths}.ts`
> **UI 对照源**：`packages/studio/src/components/workbench/ArcWorkbenchData.ts`、`packages/studio/src/pages/Dashboard.tsx`

---

## 1. 设计约定与通用规则

### 1.1 路由命名空间
所有 Arc 专用接口统一挂载在 `/api/v1/books/:bookId/arc/...` 下，与既有 InkOS 路由（`/api/v1/books/:id/truth`、`/api/v1/books/:id/chapters/:num` 等）完全正交，互不覆盖。

### 1.2 铁律与权限边界
- **真相文件拥有事实**：`story_truth.json` 只能由 `persistTruth()` 在作者确认后写入，HTTP 层绝不提供绕过提案直接覆写 `story_truth.json` 的接口。
- **作者拥有最终决策**：`approve` / `reject` / `undo` 端点在服务端固定传入 `actor: "author"`，不允许客户端伪造或放宽 `actor` 校验。
- **原子与幂等**：`approve` 后若支持一步落盘（`autoCommit: true`），须依次调用 `authorDecide("confirm")` → `commit()`；若 `commit()` 因 `ARC_PROPOSAL_STALE` 失败，提案停留在 `confirmed` 并如实返回错误。

### 1.3 统一错误响应格式（对齐 `ArcError`）
`packages/core/src/arc/hash.ts` 定义 `ArcError(code, message, details?)`。所有非 2xx 响应统一返回：

```json
{
  "error": {
    "code": "ARC_HUMAN_EDITED",
    "message": "Chapter 11 was changed after commit; revert blocked to protect human edits",
    "details": {
      "expectedHash": "a1b2c3...",
      "actualHash": "d4e5f6..."
    }
  }
}
```

#### 核心错误码与 HTTP 状态码映射表

| Core Error Code | HTTP | 触发场景 | `details` 字段（Core 已有） | UI 处理建议 |
|---|---:|---|---|---|
| `ARC_HUMAN_EDITED` | `409` | 撤销已落盘提案时，磁盘章节文件 SHA-256 与 `proposal.commit.chapterHash` 不一致（作者落盘后人工改过） | `{ expectedHash: string, actualHash: string \| null }` | 阻断撤销并弹出明确提示：「第 N 章在落盘后已被人工修改，为保护人工编辑已阻止自动撤销」；引导作者打开章节对比/手工处理 |
| `ARC_PROPOSAL_STALE` | `409` | `commit()` 时 `proposal.baseRevision !== currentTruth.revision`（真相文件已被其他提交推进） | `{ baseRevision?: number, currentRevision?: number }`（建议补齐到 `details`） | 提示「真相版本已更新（提案基于 rX，当前为 rY）」，引导作者重新审计/修订后再确认 |
| `ARC_REVERT_NOT_LATEST` | `409` | `revert()` 时 `currentTruth.revision !== proposal.baseRevision + 1`（不是最新一次落盘） | `{ currentRevision?: number, expectedRevision?: number }` | 提示「只能撤销最新落盘的提案，请先撤销后续章节的提交」 |
| `ARC_UNRESOLVED_CONFLICTS` | `422` | `approve` 时存在 `blocker`/`major` 审计问题，且未在 `overrideIssueCodes` 中逐项豁免 | `{ missing: string[] }` | 弹出冲突豁免确认框，列出 `missing` 中的每个 issue code，由作者勾选确认豁免后重发 `approve` |
| `ARC_JOB_HALTED` | `409` | 章节管线已处于 `status: "halted"`（预算熔断），未显式传 `resumeHalted: true` 试图续跑 | `{ chapter?: number, lastError?: { code, message } }` | 展示「预算熔断」横幅与当前 token 消耗，提供「提高预算并续跑」表单调用 `/resume` |
| `ARC_BUDGET_EXCEEDED` | `429` | 执行中 token 超出 `ChapterBudget.maxTokens`，`ChapterJob.status` 置为 `"halted"` | `{ chapter: number, used: number, limit: number }` | 同上，管线卡片高亮「熔断」状态，显示 `used / limit` tokens |
| `ARC_ILLEGAL_TRANSITION` | `409` | 提案状态机不允许的迁移（如已 `rejected`/`reverted` 再次操作） | `{ from: ProposalStatus, to: ProposalStatus }` | 刷新提案列表并提示当前最新状态 |
| `ARC_NOT_AWAITING_AUTHOR` | `409` | `decideChapter` 时章节 job 不在 `await_author` 阶段 | — | 刷新管线状态 |
| `ARC_COMMIT_UNAUTHORIZED` | `409` | 非 `confirmed` 提案尝试落盘，或真相哈希校验不匹配 | `{ status?: ProposalStatus }` | 阻止操作并提示先经作者确认 |
| `ARC_REVERT_UNAUTHORIZED` | `409` | 非 `committed` 提案尝试撤销，或快照不匹配 | — | 刷新状态 |
| `ARC_ACTOR_FORBIDDEN` | `403` | 非 `author` 角色调用确认/拒绝/撤销 | — | 提示权限错误 |
| `ARC_PROPOSAL_MISSING` | `404` | `proposalId` 不存在 | — | 提示提案不存在并刷新 |
| `ARC_TRUTH_MISSING` | `404` | 该书尚未初始化 `<bookDir>/arc/truth/story_truth.json` | — | UI 切换为「未初始化 Arc 真相」空态或引导初始化（不再伪装真实数据） |
| `ARC_SNAPSHOT_MISSING` | `409` | 撤销时缺少落盘前快照文件 | — | 提示快照缺失无法自动回滚 |

---

## 2. 端点清单与契约详情

### 2.1 真相文件：`GET /api/v1/books/:bookId/arc/truth`
读取本书结构化 `StoryTruth`（对应 `<bookDir>/arc/truth/story_truth.json`）。

- **请求**：无 Body；无必选 Query。
- **200 响应示例**（与 `StoryTruthSchema` 100% 对齐，外层附带服务端计算的 `hash` 与 `counts`）：

```json
{
  "truth": {
    "schemaVersion": 1,
    "bookId": "fog-harbor",
    "revision": 4,
    "lastCommittedChapter": 10,
    "characters": {
      "lin_yan": {
        "id": "lin_yan",
        "name": "林砚",
        "traits": ["旧港档案局夜班书记", "左腕潮汐灼痕"],
        "knows": ["sec_tide_protocol"],
        "inventory": ["09号铜钥匙", "值班日志复印件"],
        "version": 3
      },
      "shen_qingxian": {
        "id": "shen_qingxian",
        "name": "沈清弦",
        "traits": ["调查记者"],
        "knows": [],
        "inventory": ["半份灯塔值班日志"],
        "version": 2
      }
    },
    "settings": {
      "telegraph_curfew": {
        "id": "telegraph_curfew",
        "title": "港务电报房落锁规则",
        "body": "港务电报房每晚 22:00 落锁，常规入口关闭。",
        "keywords": ["电报房", "22:00", "落锁"],
        "version": 2
      }
    },
    "secrets": {
      "sec_tide_protocol": {
        "id": "sec_tide_protocol",
        "description": "潮汐协议与三年前沉船卷宗篡改有关",
        "keywords": ["潮汐协议", "沉船卷宗"],
        "version": 1
      }
    },
    "hooks": {
      "h_04": {
        "id": "h_04",
        "description": "刻有 09 编号的铜钥匙",
        "plantedChapter": 3,
        "dueByChapter": 12,
        "status": "open",
        "version": 1
      }
    },
    "timeline": [
      {
        "id": "ev_ch10_dock",
        "chapter": 10,
        "day": 14,
        "description": "林砚将潮汐钟齿轮寄存于钟表铺陈伯处",
        "flashback": false,
        "version": 1
      }
    ]
  },
  "truthHash": "9e81c4f0...",
  "counts": {
    "characters": 2,
    "settings": 1,
    "secrets": 1,
    "openHooks": 1,
    "resolvedHooks": 0,
    "timeline": 1
  }
}
```

- **错误码**：`404 ARC_TRUTH_MISSING`（尚未初始化 Arc 真相）。
- **UI 替换示例数据**：
  - 替换 `Dashboard.tsx` 中 `SAMPLE_TRUTH_ITEMS` 与旧 `GET /api/v1/books/:id/truth` 的文本启发式分类。
  - 将 `truth.characters` → `category: "character"`，`truth.settings` → `category: "setting"`，`truth.hooks` → `category: "hook"`，`truth.timeline` → `category: "timeline"`；`truth.secrets` 建议在 UI 增设第 5 个分类标签「秘密（Secrets）」（或在「设定」下以独立分组展示），并在卡片右上角展示真实版本号 `v{entity.version}` 与全局 `r{truth.revision}`。

---

### 2.2 章节管线状态：`GET /api/v1/books/:bookId/arc/pipeline`
聚合本书所有章节的 `ChapterJob`、关联 `ChapterProposal` 摘要及 `ChapterTrace` 预算/耗时摘要。

- **请求**：无 Body；可选 Query `?includeTraceEvents=false`（默认 `false`，避免把全量 `events[]` 塞进列表）。
- **200 响应示例**：

```json
{
  "bookId": "fog-harbor",
  "truthRevision": 4,
  "chapters": [
    {
      "chapter": 10,
      "stage": "done",
      "status": "done",
      "revisions": 1,
      "proposalId": "ch0010-p1",
      "proposalStatus": "committed",
      "title": "失准的十七分钟",
      "wordCount": 3680,
      "auditSummary": {
        "verdict": "pass",
        "totalIssues": 0,
        "blockingIssues": 0
      },
      "traceSummary": {
        "durationMs": 48200,
        "tokens": { "input": 12400, "output": 4120, "total": 16520 },
        "modelCalls": 3,
        "auditCount": 2,
        "revisionCount": 1,
        "budgetExceeded": false
      },
      "history": [
        { "stage": "outline", "status": "running", "at": "2026-12-16T00:40:00.000Z" },
        { "stage": "done", "status": "done", "at": "2026-12-16T00:48:10.000Z" }
      ]
    },
    {
      "chapter": 11,
      "stage": "await_author",
      "status": "awaiting_author",
      "revisions": 2,
      "proposalId": "ch0011-p1",
      "proposalStatus": "awaiting_author",
      "title": "三号码头的回声",
      "wordCount": 3510,
      "auditSummary": {
        "verdict": "needs_author",
        "totalIssues": 2,
        "blockingIssues": 2
      },
      "traceSummary": {
        "durationMs": 71500,
        "tokens": { "input": 22100, "output": 7800, "total": 29900 },
        "modelCalls": 5,
        "auditCount": 3,
        "revisionCount": 2,
        "budgetExceeded": false
      },
      "history": [
        { "stage": "outline", "status": "running", "at": "2026-12-16T01:00:00.000Z" },
        { "stage": "await_author", "status": "awaiting_author", "at": "2026-12-16T01:05:12.000Z" }
      ]
    },
    {
      "chapter": 12,
      "stage": "revise",
      "status": "halted",
      "revisions": 1,
      "proposalId": "ch0012-p1",
      "proposalStatus": "audited",
      "title": "九号暗闸",
      "wordCount": 2890,
      "lastError": {
        "code": "ARC_BUDGET_EXCEEDED",
        "message": "Chapter 12 used 52400 tokens, over budget 50000; pipeline halted"
      },
      "traceSummary": {
        "durationMs": 92000,
        "tokens": { "input": 38900, "output": 13500, "total": 52400 },
        "modelCalls": 4,
        "auditCount": 2,
        "revisionCount": 1,
        "budgetExceeded": true
      },
      "history": [
        { "stage": "revise", "status": "halted", "at": "2026-12-16T01:12:00.000Z" }
      ]
    }
  ]
}
```

- **Core `ChapterStage`（8 态）→ UI `PipelineStage`（6 阶段轨道）映射规则**：

| Core `ChapterJob.stage` | Core `ChapterJob.status` | UI 6 阶段轨道落位 | 附加状态徽标 |
|---|---|---|---|
| `"outline"` | `"running"` / `"halted"` | `outline`（大纲） | 若 `status === "halted"` 显示「预算熔断」徽标 |
| `"draft"` | `"running"` / `"halted"` | `draft`（草稿） | 同上 |
| `"audit"` | `"running"` / `"halted"` | `audit`（审计） | 同上 |
| `"revise"` | `"running"` / `"halted"` | `revise`（修订） | 同上 |
| `"await_author"` | `"awaiting_author"` / `"rejected"` | `confirm`（确认） | `rejected` 显示「已拒绝」徽标 |
| `"persist"` / `"state_update"` / `"done"` | `"running"` / `"done"` | `commit`（落盘） | `persist`/`state_update` 显示「落盘中…」 |

- **UI 替换示例数据**：移除 `SAMPLE_CHAPTER_PIPELINE` 与 `mapChaptersToPipeline()` 中的 `stageInferred: true` 启发式推演，直接按上述映射表渲染 6 阶段计数与章节卡片；遇到 `status === "halted"` 时展示 `lastError.message` 与「提高预算续跑」入口。

---

### 2.3 单章 Trace 详情与预算熔断续跑
1. **`GET /api/v1/books/:bookId/arc/chapters/:chapter/trace`**
   - 直接返回 Core 的完整 `ChapterTrace` JSON（含 `tokens`、`durationMs`、`modelCalls`、`toolCalls`、`auditCount`、`revisionCount`、`budgetExceeded`、`events`）。
   - 错误码：`404 ARC_TRACE_MISSING`（该章尚无 trace 文件）。
2. **`POST /api/v1/books/:bookId/arc/chapters/:chapter/resume`**
   - 用于在 `status === "halted"` 后显式提高预算并续跑 `runChapterJob(..., { resumeHalted: true })`。
   - **请求示例**：
     ```json
     {
       "resumeHalted": true,
       "budget": { "maxTokens": 80000 }
     }
     ```
   - **200 响应示例**：返回 `{ "job": ChapterJob, "proposal"?: ChapterProposal }`（对齐 `ChapterJobResult`）。
   - **错误码**：`409 ARC_JOB_HALTED`（未传 `resumeHalted: true`）、`429 ARC_BUDGET_EXCEEDED`（新预算仍不足再次熔断）。

---

### 2.4 审计结果：`GET /api/v1/books/:bookId/arc/audits`
汇总本书各章节最新提案的 `AuditReport`（支持 `?chapter=11&severity=blocker&onlyBlocking=true` 筛选）。

- **200 响应示例**（字段与 `AuditReport` / `AuditIssue` / `AuditEvidence` 完全对齐）：

```json
{
  "bookId": "fog-harbor",
  "reports": [
    {
      "proposalId": "ch0011-p1",
      "proposalStatus": "awaiting_author",
      "chapter": 11,
      "verdict": "needs_author",
      "checkedDimensions": ["truth", "persona", "hook", "timeline", "style"],
      "issues": [
        {
          "code": "knowledge_leak",
          "dimension": "persona",
          "severity": "blocker",
          "message": "沈清弦 shows knowledge of \"潮汐协议与三年前沉船卷宗篡改有关\" without having learned it.",
          "source": "assertion",
          "evidence": [
            { "line": 42, "quote": "沈清弦低声道：「潮汐协议早就把卷宗改掉了。」" },
            { "truthRef": { "kind": "character", "id": "shen_qingxian", "version": 2 } },
            { "truthRef": { "kind": "secret", "id": "sec_tide_protocol", "version": 1 } }
          ]
        },
        {
          "code": "hook_forgotten",
          "dimension": "hook",
          "severity": "major",
          "message": "Hook \"刻有 09 编号的铜钥匙\" was due by chapter 12 and is still open.",
          "source": "assertion",
          "evidence": [
            { "truthRef": { "kind": "hook", "id": "h_04", "version": 1 } }
          ]
        }
      ]
    }
  ]
}
```

- **UI 替换示例数据**：
  - 替换 `SAMPLE_AUDIT_ITEMS` 与旧 `extractRealAuditItems()`。
  - **严重度映射**：Core `blocker` → UI `high`（高优先级，阻断）；Core `major` → UI `medium`（中优先级，阻断）；Core `minor` → UI `low`（提示，不阻断）。
  - **维度标签**：`persona`（人设/认知）、`hook`（伏笔）、`timeline`（时间线）、`style`（文风）、`truth`（真相/引用）。
  - **证据跳转**：`evidence[].line` + `quote` 直接展示原文摘录与行号；`evidence[].truthRef`（`{ kind, id, version }`）可直接定位到真相文件区对应条目。

---

### 2.5 提案列表与详情
1. **`GET /api/v1/books/:bookId/arc/proposals`**
   - 支持 Query：`?status=awaiting_author,committed`、`?chapter=11`。
   - **200 响应示例**（轻量化列表投影，不含大段 `text` 正文，附带 `truthDiffPreview` 与 `revertEligibility`）：

```json
{
  "bookId": "fog-harbor",
  "truthRevision": 4,
  "proposals": [
    {
      "id": "ch0011-p1",
      "chapter": 11,
      "title": "三号码头的回声",
      "status": "awaiting_author",
      "baseRevision": 4,
      "isStale": false,
      "revisions": 2,
      "wordCount": 3510,
      "ops": [
        { "op": "character.learn", "characterId": "shen_qingxian", "secretId": "sec_tide_protocol" },
        { "op": "hook.resolve", "hookId": "h_04" }
      ],
      "truthDiffPreview": [
        {
          "op": "character.learn",
          "targetKind": "character",
          "targetId": "shen_qingxian",
          "before": "knows: []",
          "after": "knows: [\"sec_tide_protocol\"]"
        },
        {
          "op": "hook.resolve",
          "targetKind": "hook",
          "targetId": "h_04",
          "before": "status: open",
          "after": "status: resolved (chapter 11)"
        }
      ],
      "auditSummary": {
        "verdict": "needs_author",
        "blockingCodes": ["knowledge_leak"],
        "totalIssues": 2
      },
      "authorOverrides": [],
      "commit": null,
      "revertEligibility": { "canRevert": false, "reason": "not_committed" },
      "history": [
        { "from": null, "to": "draft", "actor": "model", "at": "2026-12-16T01:01:00.000Z" },
        { "from": "audited", "to": "awaiting_author", "actor": "system", "at": "2026-12-16T01:05:12.000Z" }
      ]
    }
  ]
}
```

2. **`GET /api/v1/books/:bookId/arc/proposals/:proposalId`**
   - 返回完整 `ChapterProposal`（包含 `text` 正文、`claims`、`citations`、`audit` 完整报告、`ops`、`history`、`commit`）外加 `isStale`、`truthDiffPreview`、`revertEligibility`。
   - 错误码：`404 ARC_PROPOSAL_MISSING`。

---

### 2.6 作者决策端点：Approve / Reject / Undo

#### A. 确认提案：`POST /api/v1/books/:bookId/arc/proposals/:proposalId/approve`
- **行为**：服务端以 `actor: "author"` 调用 `ProposalStore.authorDecide(proposalId, "confirm", { actor: "author", overrideIssueCodes, note })`；当 `autoCommit !== false`（默认 `true`）时，紧接着调用 `ProposalStore.commit(proposalId)` 并推进 `ChapterJob` 至 `done`。
- **请求示例**：
  ```json
  {
    "overrideIssueCodes": ["knowledge_leak"],
    "note": "允许沈清弦在此处提前听闻代号，后续章节补交代来源",
    "autoCommit": true
  }
  ```
- **200 响应示例**：
  ```json
  {
    "proposal": {
      "id": "ch0011-p1",
      "chapter": 11,
      "status": "committed",
      "baseRevision": 4,
      "authorOverrides": ["knowledge_leak"],
      "commit": {
        "chapterHash": "7a9c12...",
        "truthRevision": 5,
        "committedAt": "2026-12-16T01:18:00.000Z"
      }
    },
    "truthRevision": 5
  }
  ```
- **关键错误码**：
  - `422 ARC_UNRESOLVED_CONFLICTS`：存在阻塞审计问题但未全部列入 `overrideIssueCodes`（`details.missing` 返回缺失的 code 列表）。
  - `409 ARC_PROPOSAL_STALE`：真相版本已推进，无法落盘。
  - `409 ARC_ILLEGAL_TRANSITION`：提案不在 `awaiting_author` 状态。
  - `403 ARC_ACTOR_FORBIDDEN` / `404 ARC_PROPOSAL_MISSING`。

#### B. 拒绝提案：`POST /api/v1/books/:bookId/arc/proposals/:proposalId/reject`
- **行为**：服务端以 `actor: "author"` 调用 `ProposalStore.authorDecide(proposalId, "reject", { actor: "author", note })`，同步将关联 `ChapterJob.status` 更新为 `"rejected"`。
- **请求示例**：
  ```json
  {
    "note": "节奏过快，重写后半段对话"
  }
  ```
- **200 响应示例**：
  ```json
  {
    "proposal": {
      "id": "ch0011-p1",
      "chapter": 11,
      "status": "rejected",
      "history": [
        { "from": "awaiting_author", "to": "rejected", "actor": "author", "at": "2026-12-16T01:19:00.000Z", "note": "节奏过快，重写后半段对话" }
      ]
    }
  }
  ```
- **关键错误码**：`409 ARC_ILLEGAL_TRANSITION`（已 `committed` / `rejected` / `reverted` 不可再拒绝）、`404 ARC_PROPOSAL_MISSING`。

#### C. 撤销已落盘提案：`POST /api/v1/books/:bookId/arc/proposals/:proposalId/undo`
- **行为**：服务端以 `actor: "author"` 调用 `ProposalStore.revert(proposalId, { actor: "author" })`，核验磁盘章节哈希未被人工修改且为最新提交，恢复快照中的 `story_truth.json` 与上一版章节文本，并将提案状态置为 `reverted`。
- **请求示例**：`{}`（无必填字段）。
- **200 响应示例**：
  ```json
  {
    "proposal": {
      "id": "ch0011-p1",
      "chapter": 11,
      "status": "reverted",
      "history": [
        { "from": "committed", "to": "reverted", "actor": "author", "at": "2026-12-16T01:20:00.000Z" }
      ]
    },
    "truthRevision": 4
  }
  ```
- **关键错误码**：
  - `409 ARC_HUMAN_EDITED`：**核心保护**——章节落盘后被作者人工编辑过，返回 `{ expectedHash, actualHash }`，强制阻断撤销。
  - `409 ARC_REVERT_NOT_LATEST`：非最新一次落盘，必须先撤销之后的提交。
  - `409 ARC_REVERT_UNAUTHORIZED`：提案未处于 `committed` 状态。
  - `409 ARC_SNAPSHOT_MISSING`：快照文件缺失。

- **UI 替换示例数据**：
  - 移除 `Dashboard.tsx` 中的 `SAMPLE_PROPOSALS` 与纯本地 `proposalDecisions` state。
  - `status === "awaiting_author"` 渲染「确认 / 拒绝」按钮；若 `auditSummary.blockingCodes.length > 0`，点击「确认」时弹出冲突豁免确认对话框并提交 `overrideIssueCodes`。
  - `status === "committed"` 渲染「已落盘」徽章与「撤销」按钮；若 `revertEligibility.canRevert === false`（例如 `reason === "human_edited"` 或 `"not_latest"`），在按钮旁显示明确原因提示，同时保留对后端 `409 ARC_HUMAN_EDITED` 的错误兜底弹窗。
  - `status === "rejected"` / `"reverted"` 展示终态徽章与历史记录。

---

## 3. Core 已有字段 vs 需新增序列化/辅助函数清单

| 能力 / 字段 | Core 当前状态 | 说明与建议归属 |
|---|---|---|
| `StoryTruth` 全量字段（`characters`, `settings`, `secrets`, `hooks`, `timeline`, `revision`, `lastCommittedChapter`） | **Core 已有**（`truth.ts`） | `loadTruth()` + `truthHash()` 直接可用 |
| `ChapterJob`（`chapter`, `stage`, `status`, `outline`, `proposalId`, `revisions`, `lastError`, `history`） | **Core 已有**（`chapter-job.ts`） | 已有单章 `loadChapterJob()` |
| `ChapterProposal`（含 `ChapterDraft`, `audit`, `authorOverrides`, `commit`, `history`） | **Core 已有**（`proposal.ts`） | `ProposalStore.list()` / `get()` / `authorDecide()` / `commit()` / `revert()` 直接可用 |
| `AuditReport` / `AuditIssue` / `AuditEvidence`（含 `truthRef`） | **Core 已有**（`audit.ts`） | 挂在 `ChapterProposal.audit` 中，直接可序列化 |
| `ChapterTrace`（`tokens`, `durationMs`, `modelCalls`, `toolCalls`, `budgetExceeded`, `events`） | **Core 已有**（`trace.ts`） | 已有单章 `loadChapterTrace()` |
| `ArcError` 全部错误码（含 `ARC_HUMAN_EDITED`, `ARC_PROPOSAL_STALE`, `ARC_BUDGET_EXCEEDED`, `ARC_JOB_HALTED`, `ARC_UNRESOLVED_CONFLICTS`） | **Core 已有**（`proposal.ts` / `truth.ts` / `chapter-job.ts` / `trace.ts`） | 仅需在 Hono API 统一捕获 `ArcError` 映射为对应 HTTP 状态码与 `{ error: { code, message, details } }` |
| `listChapterJobs(bookDir)` / `listChapterTraces(bookDir)` | **需 Core 新增** | 目前仅有单章 `loadChapterJob` / `loadChapterTrace`，`/arc/pipeline` 需要扫描 `<bookDir>/arc/jobs/` 与 `traces/` |
| `previewTruthOpsDiff(truth, ops, chapter)`（生成 `truthDiffPreview: { op, targetKind, targetId, before, after }[]`） | **需 Core 新增** | 避免前端重复实现 `applyTruthOps` 语义，直接由 Core 提供人类可读变更前后摘要供提案卡片展示 |
| `checkRevertEligibility(bookDir, proposalId)`（返回 `{ canRevert, reason?: "not_committed" \| "not_latest" \| "human_edited" \| "snapshot_missing" }`） | **需 Core 新增** | 用于列表/详情预检，让 UI 提前告知「章节已被人工编辑，无法一键撤销」；`POST .../undo` 仍强制做真实校验 |
| `ProposalSummary` 轻量化投影（省略长正文 `text`，补充 `wordCount`, `isStale`, `auditSummary`） | **需 Studio API 组装** | 防止提案列表响应体积过大；点击详情再拉完整 `text` |
| `ARC_PROPOSAL_STALE` / `ARC_REVERT_NOT_LATEST` 的结构化 `details` | **建议 Core 补齐** | 目前这两个错误仅把版本号拼在 `message` 字符串里，建议同步填入 `details: { baseRevision, currentRevision }` 方便 UI 国际化展示 |
| SSE 增量刷新事件（`arc:job:updated` / `arc:proposal:updated` / `arc:truth:updated`） | **建议 Studio API 新增** | 复用现有 `/api/v1/events` SSE 通道，驱动工作台自动 `refetch` |

---

## 4. UI 侧接入替换顺序建议（合并 `arc/core` 后执行）

1. **接入 `GET /arc/truth`**：将 `Dashboard.tsx` 真相文件区切换为结构化 `StoryTruth` 渲染（保留 `404 ARC_TRUTH_MISSING` 时的空态引导，去掉 `SAMPLE_TRUTH_ITEMS`）。
2. **接入 `GET /arc/pipeline` + `GET /arc/chapters/:chapter/trace` + `POST .../resume`**：替换 `SAMPLE_CHAPTER_PIPELINE` 和启发式阶段推演，补上 `halted` 预算熔断卡片与续跑交互。
3. **接入 `GET /arc/audits`**：替换 `SAMPLE_AUDIT_ITEMS`，实现 `blocker/major/minor` 映射与 `evidence.truthRef` 联动高亮。
4. **接入 `GET /arc/proposals` + `approve / reject / undo`**：替换 `SAMPLE_PROPOSALS` 与本地状态，补齐冲突豁免弹窗（`ARC_UNRESOLVED_CONFLICTS`）与人工编辑保护提示（`ARC_HUMAN_EDITED`）。


---

## 5. 实现对照与修正（阶段 D，Claude，以代码安全为准）

实现文件：
- `packages/studio/src/api/arc-routes.ts`（`registerArcRoutes`，在 `server.ts` 里注册）
- core 新增 `packages/core/src/arc/inspect.ts`（`listChapterJobs`、`previewTruthOpsDiff`、`checkRevertEligibility`、`draftWordCount`）
- core 新增 `continueAfterAuthorDecision`（`chapter-job.ts`）

测试：`packages/studio/src/__tests__/arc-api.test.ts`。

| # | 原契约 | 实际实现 / 修正 |
|---|---|---|
| 1 | `<bookDir>/arc/...` | Studio 的 `bookDir` 是 `StateManager.bookDir(id)` = `<projectRoot>/works/<id>/source`，所以 Arc 文件在 `<projectRoot>/works/<id>/source/arc/{truth,proposals,jobs,traces,chapters,state}/`。作者偏好在 `<projectRoot>/arc-author/`。`arc demo` 已改成同一布局，demo 目录可以直接当 Studio 项目根（书 id 为 `ember-sect`）。 |
| 2 | approve 由 API 依次调 `authorDecide` → `commit` | 服务端固定 `actor: "author"`，客户端传的 `actor` 被忽略。`autoCommit` 默认为 true：如果该章 job 正停在 `await_author` 且属于这个提案，就推进 job（persist → `ProposalStore.commit` → `persistTruth` 磁盘核验 → state_update → done），响应里附 `job`；否则直接调 `ProposalStore.commit`。API 层不写 truth，也不跳过核验。`autoCommit: false` 只确认、不落盘。 |
| 3 | reject 只返回 proposal | 如果有对应 job，同时推进为 `rejected`，响应附 `job`。 |
| 4 | resume 直接续跑 | 续跑需要模型。Studio 目前没有真实 Arc 模型适配器，所以 `createStudioServer(config, root, { arcModel })` 没有注入模型时返回 **503 `ARC_MODEL_UNAVAILABLE`**（新错误码）。新预算仍不够时返回 429 `ARC_BUDGET_EXCEEDED`，`details: { chapter, job }`。trace 里的 `budgetExceeded` 一旦熔断就保持 true（作为历史记录）。 |
| 5 | pipeline `traceSummary` | 多一个字段 `toolCallCount`；`events` 只在 `?includeTraceEvents=true` 时返回。`auditSummary` 多 `blockingCodes`。真相文件还没初始化时 `truthRevision: null`（不报 404）。没有 job 的章节不出现在列表里。 |
| 6 | proposals 列表 `auditSummary` | 字段为 `{ verdict, totalIssues, blockingIssues, blockingCodes }`；没有审计时为 `null`。 |
| 7 | `truthDiffPreview` | 对比当前 truth 计算，只在非终态提案上返回；`committed / rejected / reverted` 返回 `[]`，避免拿已经变化的 truth 计算出误导性的 diff。 |
| 8 | `isStale` | 只有非终态提案（含 `confirmed`）且 `baseRevision !== truth.revision` 时为 true。 |
| 9 | 参数校验 | `proposalId` 必须匹配 `^ch\d{4}-p\d+$`（防止拼进路径造成穿越），`chapter` 必须是 ≥1 的整数，否则返回 **400 `ARC_INVALID_REQUEST`**（新错误码）。`bookId` 沿用上游 `isSafeBookId` 中间件（400 `INVALID_BOOK_ID`，该错误体不含 details）。 |
| 10 | 错误码 | 映射表按 §1.3 实现。另外新增 `ARC_TRACE_MISSING` 404、`ARC_MODEL_UNAVAILABLE` 503、`ARC_INVALID_REQUEST` 400；表里没有的 ArcError（如 `ARC_TRUTH_INVALID_OP`）返回 422。HTTP 调用方实际收不到 `ARC_ACTOR_FORBIDDEN`，因为服务端总是以 author 身份调用。 |
| 11 | STALE / NOT_LATEST 的 details | core 已补：`ARC_PROPOSAL_STALE` 带 `{ baseRevision, currentRevision }`；`ARC_REVERT_NOT_LATEST` 带 `{ currentRevision, expectedRevision }`。 |
| 12 | 提案详情 | 返回完整 `ChapterProposal`（含 `text / claims / citations / audit`），再合并上视图字段（`isStale / truthDiffPreview / revertEligibility / wordCount / auditSummary`）。 |
| 13 | SSE 事件 | 服务端 **未实现**。前端（agy，`lib/arc-polling.ts`）用可见性感知的轮询自动刷新，操作后也会主动 refetch。 |
| 14 | 初始化 / 生成章节入口 | **未实现**（契约也没有定义）。真相文件由 core `initTruth` 播种，章节由 `runChapterJob` 生成；前端联调可以用 `inkos arc demo --dir <空目录>` 生成数据，再用该目录作为 Studio 项目根。 |

### 5.1 阶段 F 增补（真实模型适配器）

| # | 项 | 实现 |
|---|---|---|
| 15 | 模型来源 | `run` / `resume` 默认调用 core `arc.resolveArcModelForProject(projectRoot)`，复用上游 `loadProjectConfig` / `createLLMClient` / `chatCompletion`，配置来自 inkos.json 加 secrets 或环境变量。拿不到可用配置时返回 **503 `ARC_MODEL_UNAVAILABLE`**。测试可以通过 `createStudioServer(..., { arcModel })` 注入模型。 |
| 16 | 新端点 `POST /api/v1/books/:bookId/arc/chapters/:chapter/run` | 开始（或继续）一章，跑到 `await_author`、熔断或出错为止。请求体 `{ budget?: { maxTokens } }`；成功返回 `{ job, proposal? }`。没有 job 时只能从 `truth.lastCommittedChapter + 1` 开始，否则返回 **409 `ARC_CHAPTER_OUT_OF_ORDER`**（`details.nextChapter`）。这是同步请求，真实模型下可能耗时较长，耗时 XX（未测）。 |
| 17 | 新错误码 | `ARC_MODEL_RATE_LIMITED` 429、`ARC_MODEL_TIMEOUT` 504、`ARC_CONTEXT_EXCEEDED` 422、`ARC_MODEL_FAILED` 502、`ARC_STAGE_FAILED` 502。出错后 job 停在原阶段（status `running`，带 lastError），可以再次调用 `run` 续跑。错误消息会经过 `redactSecretLikeText` 脱敏（Bearer / sk- / api_key= 等）。 |
| 18 | 结构化抽取失败 | 不单独返回错误码：草稿带 `extractionError`，审计报 blocker `extraction_failed`，按正常流程进入修订或等作者，不会自动落盘。 |

### 5.2 阶段 J 增补（runner 接入：“写下一章” 走 Arc 关卡）

| # | 项 | 实现 |
|---|---|---|
| 19 | 新端点 `POST /api/v1/books/:bookId/arc/chapters/write-next` | 章号 = `truth.lastCommittedChapter + 1`。请求体 `{ budget?: { maxTokens } }`。默认 **202** `{ status: "running", mode: "arc", bookId, chapter }`，后台跑到 `await_author` / 熔断 / 出错为止，通过 SSE 广播 `write:start` / `write:complete` / `write:error`（都带 `mode: "arc"`，错误消息已脱敏）；前端轮询 `/arc/pipeline` 也能看到进度。`?sync=true` 时同步返回 `{ job, proposal }`（熔断返回 429）。模型、乱序这类校验在返回 202 之前同步完成（503 / 409）。 |
| 20 | 旧 `POST /api/v1/books/:id/write-next` | **只有**请求体显式带 `mode: "arc"` 时才分流到 #19（行为相同）。不带 mode 时完全是上游原逻辑（PipelineRunner，直接落盘），未做任何改动。计划里 “Arc 真相文件存在就自动分流” 的方案**没有采用**，因为它会悄悄改变已有按钮的默认语义；由前端在 Arc 工作台里显式传 `mode: "arc"`。 |
| 21 | 防重入 | `write-next` / `run` / `resume` 共用进程内的书级锁。同一本书已有任务在跑时返回 **409 `ARC_JOB_RUNNING`**（`details.chapter`）。这个锁只在单进程内有效，多进程部署不适用。 |

### 5.3 阶段 L 增补（评测与 RSI 端点，按 EVAL_PANEL_PLAN 实施）

实现：`packages/studio/src/api/arc-eval-routes.ts`；存储：`packages/core/src/arc/eval/store.ts`（`<projectRoot>/.inkos/arc-eval/`）；测试：`packages/studio/src/__tests__/arc-eval-api.test.ts`。

| # | 与计划的差异 / 补充 |
|---|---|
| 22 | `judgeMode: "llm"` 已实现（真实 LLM Judge，`arc/eval/llm-judge.ts`），所以不返回计划里的 `501 ARC_JUDGE_NOT_IMPLEMENTED`；没有配置模型时返回 **503 `ARC_MODEL_UNAVAILABLE`**，`none` / `fake` 照常可用。 |
| 23 | 评测结果新增 `run.judgeErrors`（Judge 出错的用例 id；这些用例判为不通过，**不**写进回归集）和 `judgeUsage`（llm 模式累计的 token）。 |
| 24 | 评测时使用项目的生效 RSI 配置（`rsi-state.json` 里的 `activeConfig.audit`）。 |
| 25 | `POST rsi/evaluate` 的 `judgeMode` 只接受 `none` / `fake`（避免每次试跑补丁都消耗模型 token），传 `llm` 返回 400。响应包含 `decision`（含 `baselineFailed` / `candidateFailed`）、`applied` 和 `activeConfig`。 |
| 26 | `GET regressions` 的 `path` 是相对路径 `.inkos/arc-eval/regression.json`，不暴露本机绝对路径。runId 格式校验 `^run-\d{14}-[0-9a-f]{6}$`，不合格返回 400，不存在返回 404 `ARC_EVAL_RUN_MISSING`。 |
| 27 | 应用后的 RSI 配置会进入 Studio 章节任务（write-next / run / resume）：`auditConfig`、`settingSearchLimit`、`promptSuffix`。 |

### 5.4 阶段 N 增补（SSE 推送）

复用 Studio 现有的 SSE 总线（`/api/v1/events` 背后的 `broadcast` / `subscribers`），没有新开推送通道。

| # | 项 | 实现 |
|---|---|---|
| 28 | 事件名 | `arc:job:updated` `{ bookId, chapter, stage, status, proposalId?, code? }`（任务开始 / 结束 / 出错）；`arc:job:progress` `{ bookId, chapter, message }`（每个阶段的日志）；`arc:proposal:updated` `{ bookId, chapter, proposalId, status }`；`arc:truth:updated` `{ bookId, revision, reason: "commit" \| "revert", proposalId }`；`arc:eval:run` `{ runId, judgeMode, judgeName, total, passed, judgeErrors, regressionAdded }`；`arc:rsi:decision` `{ decisionId, patchId, promoted, applied }`。另外，Arc 写章时还有 `write:start / complete / error`（带 `mode: "arc"`）。 |
| 29 | 订阅 | 原 `GET /api/v1/events` 会收到全部事件（含 `arc:*`）；新增 **`GET /api/v1/arc/events?bookId=`**，只推 Arc 事件，可以按书过滤（评测 / RSI 事件不带 bookId，会一直推送）。连接时先发 `ping`，每 30 秒保活。 |
| 30 | 边界 | 事件只是“有变化”的通知，内容以 REST 端点为准，前端收到后重新拉取。推送是单进程内存总线，断线期间的事件不会补发（前端已有轮询兜底）。 |
