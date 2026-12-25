---
name: intent-tree
description: Workspace Intent Tree (`intent_tree`) 完整操作规范。调用 intent_tree 工具、分流工作区需求/混合消息（triage）、重构意图树（wrap/merge/anchor_open/relatesTo/dependsOn）、发起或处理决策（needs_decision）、派发独立审查与收尾验证（inspect/complete_inspect/finish），或展开折叠分支与归档规则根（horizon/read/rule_root）时使用。
---

# Workspace Intent Tree (`intent_tree`) 操作规范

## 1. 活的认知地图（Bold Refactoring）

- 原话 `userQuote` 事实与事件历史**不可变**；树结构应随理解加深大胆重构：
  - `action="wrap"`：把分散节点提升并归组到更高层父主题。
  - `action="merge"`：合并重复或碎片化意图（原话保留在 `mergedQuotes`）。
  - `relatesTo` / `dependsOn`：自由建立跨树软关联或硬前置依赖。
  - `update(parentId)`：重新挂父节点。
  - `action="anchor_open"`：在相关节点旁挂载/解绑开放灵感。
- 将用户跨轮的全局原则与纠偏显式浮出在顶层，不要死守陈旧树形。

## 2. 需求分流与委派

- 收到工作区需求或混合消息时，调用一次 `intent_tree(action="triage")` 拆分并持久化：
  - 探索性想法进 `open[]`（保留开放灵感流动，不强行塞成工程票）；
  - 活跃任务进 `nodes[]`（显式标 `dependsOn` / `relatesTo`）；
  - 延后项进 `debt[]`；始终保留不可变 `userQuote`。
- 非琐碎工作（超出 10 秒小改）委派给专业 worker，不把大段业务源码拉进主会话。
- 严禁擅自加限制；策略/范围取舍放进 `needs_decision` 交用户在 Intent Tree UI 拍板。

## 3. 决策节点（`needs_decision`）

- 无论经 `triage`、`create` 还是 `update` 设为 `status="needs_decision"`，必须同时填写：
  - `decisionQuestion`：一句清晰表述具体取舍或待决问题的话；
  - `decisionOptions`：2–3 个具体选项 `{ id, label, summary, recommended?, effect? }`，说清每个选项及一句话后果/差异，严禁留空壳决策。
- **父子互斥**：同一件事严禁同时把父节点和子节点都标成 `needs_decision`：
  - 若只需顶层方向拍板，挂在根节点，子节点保持执行切片（`debt`/`running`）；
  - 若各子切片有独立取舍，父节点保持 `running` 容器，只把分歧叶节点标为 `needs_decision`。

## 4. 完成与独立验证

- 严禁伪造完成：`intent_tree(action="finish")` 必须提供可验证外部证据（工作区内已存在的非空文件/截图/日志路径，或状态为 `completed` 的独立 `inspectionId`）。
- 用 `intent_tree(action="inspect")` 派发独立只读审查会话，仅在其报告文件落盘后调用 `complete_inspect`。

## 5. 人机同构视图与归档规则根

- `intent_tree(action="snapshot")` 与写操作响应默认 `detail="horizon"`，与用户画布共用折叠状态（`.intent-tree/view.json`）：
  - `visibleTree[]` 镜像屏幕上当前展开/折叠的分支（全部验收的分支自动折叠成 1 行）；
  - `archiveRoots[]` 镜像画布上的特殊归档规则根（默认 `rule:completed` 已完成：折叠时占 1 行，展开时显示归档树；`debt`/安静树绝不自动归档）。
- 自定义归档规则根通过 `action="rule_root" op="upsert"` 创建或更新。
- 按需查看折叠子树或归档树时使用 `intent_tree(action="read", nodeId=..., depth=1)` 或 `action="read", ruleRootId="rule:completed"`，不会改变用户画布折叠态。
## 6. 会话跨度声明（`action="claim"`，兼容别名 `focus`）

- 切到不同意图主题，或计划在无用户干预下串行推进多项任务时，调一次 `intent_tree(action="claim", nodeIds=[...], mode="replace", note="...")`；普通单步回合或闲聊不需要调用。
- `claim` 追加写入独立的 `.intent-tree/activity.jsonl`（不涨账本 revision），并由纯函数按回合折叠为会话跨度（span）：
  - 意图树只在「会话正在运行 ∧ 节点位于其当前未闭合跨度中」时旋转该节点；
  - 节点树直接把这些跨度渲染为历史轨迹章程带；
  - `create` / `triage` 默认的 `debt` 节点只记 `touch`、不会污染活跃跨度；`finish` / `archive` 会把对应节点自动移出当前跨度，全部收尾后跨度自然闭合。
- 可用 `mode="add"` 中途补充跨度，`mode="clear"` 显式收束当前跨度。
