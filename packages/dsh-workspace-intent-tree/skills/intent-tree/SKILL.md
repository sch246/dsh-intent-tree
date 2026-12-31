---
name: intent-tree
description: Workspace Intent Tree (`intent_tree`) 完整操作规范。调用 intent_tree 工具、分流工作区需求/混合消息（triage）、重构意图树（wrap/merge/anchor_open/relatesTo/dependsOn）、发起或处理决策（needs_decision）、派发独立审查与收尾验证（inspect/complete_inspect/finish），或展开折叠分支与归档规则根（horizon/read/rule_root）时使用。
---

# Workspace Intent Tree (`intent_tree`) 操作规范

## 1. 活的意图架构树（降本流末而生万物）

意图树不是一次性任务看板，也不是提前画死的教科书模块图，而是**按需求与设计意图生长的活架构树**：

- **自上而下是意图流向，自下而上是现实反推**：顶层是项目或产品的总体意图，往下是支撑它的粗略方向（如安全、可靠、效率、可控性等），越往下越贴近具体场景、物理边界与代码实现。
- **核心张力：要脉络，但不假定一开始就能划出好架构**。
  - **看板化反模式**：每来一个需求就平铺建票、做完即丢，彼此不建联系——树很快退化成上百张孤立工单，看不出系统为什么长成今天这样。
  - **预制架构反模式**：一上来就按“前后端 / 五大支柱”画死工整抽屉，把所有新需求硬塞进预设格子——跨界张力被掩盖，结构僵化失真。
- **把「常驻架构意图」与「一次性任务」在结构上区分开**：
  - 顶层总体意图与粗分方向使用 `kind="intent"`（通过 `create` / `wrap` / `update` 设置），它们属于常青架构骨架：独立计入 `counts.intent`（不混入活跃施工任务计数）、即使子能力已全部验收也不会被误按任务进度自动折叠成 `4/4` 封顶态、永远不会误归档进 `rule:completed`。
- **把「中间态」当一等公民**：
  - 允许**粗略分类**，也允许**暂不分类**（直接挂在总体意图根下当游离节点，或留在 `open[]` 里），先用轻量 `relatesTo` 牵出真实的工程联系与冲突张力（可选附带极短自由备注 `relationNotes: { "<id>": "安全↔效率边界" }`，≤60 字，零强制分类枚举），不要为了显得整齐强行造中间层。
  - 账本与画布会自动从树形与 `relatesTo` 推导出「跨方向张力」和「暂未归类 / 跨界拉扯中间态」，并在大纲与抽屉中显式浮现，同时完整呈现各方向锚定的已验收底座（`referencedAccepted`）。
  - 等底层的具体需求、现场排障与反复牵连自然聚出形状时，再由下而上用重构原语反推、改写上层划分：
    - `action="wrap"`：松散节点聚出共同主题或新张力时，顺势提炼上层方向（可传 `kind="intent"` 直接长成常驻方向）。
    - `action="merge"`：合并重复或碎片化意图（原话保留在 `mergedQuotes`，关联短注同步迁移）。
    - `update(parentId)`：架构认识改变时，大胆把节点改挂到更贴切的方向，或先提回顶层留白。
    - `relatesTo` / `relationNotes` / `dependsOn`：跨方向牵出软关联、核心张力（如安全边界 ↔ 作业效率）或硬前置依赖；关键的已验收底座（`accepted`）不必重新翻成未完成，保持挂在对应方向或通过 `relatesTo` 锚定在活架构上即可。
    - `action="anchor_open"`：把开放灵感挂到它正在拉扯的真实方向或节点旁。
- 原话 `userQuote` 与事件历史**不可变**；树形归属与抽象层级**随时可变**，把用户的全局原则与纠偏显式浮出在顶层，而不是死守旧树形。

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

- 严禁伪造完成：`intent_tree(action="finish")` 必须提供可验证外部证据（目标工作区或调用会话当前 `cwd` 内已存在的非空文件/截图/日志路径，或状态为 `completed` 的独立 `inspectionId`）。
- 用 `intent_tree(action="inspect")` 派发独立只读审查会话，仅在其报告文件落盘后调用 `complete_inspect`（支持单工作区与 `scope="global"`）。

## 5. 人机同构视图与归档规则根

- `intent_tree(action="snapshot")` 与写操作响应默认 `detail="horizon"`，与用户画布共用折叠状态（`.intent-tree/view.json`）：
  - `visibleTree[]` 镜像屏幕上当前展开/折叠的分支（全部验收的分支自动折叠成 1 行）；
  - `archiveRoots[]` 镜像画布上的特殊归档规则根（默认 `rule:completed` 已完成：折叠时占 1 行，展开时显示归档树；`debt`/安静树绝不自动归档）。
- 自定义归档规则根通过 `action="rule_root" op="upsert"` 创建或更新。
- 按需查看折叠子树或归档树时使用 `intent_tree(action="read", nodeId=..., depth=1)` 或 `action="read", ruleRootId="rule:completed"`，不会改变用户画布折叠态。

## 6. 会话跨度声明（`action="claim"`，兼容别名 `focus`）

- 切到不同意图主题，或计划在无用户干预下串行推进多项任务时，调一次 `intent_tree(action="claim", nodeIds=[...], mode="replace", note="...")`；普通单步回合或闲聊不需要调用。
- `claim` 追加写入独立的 `.intent-tree/activity.jsonl`（不涨账本 revision），跨工作区写入会记录 `originWorkspace`，并由纯函数按回合折叠为会话跨度（span）：
  - 意图树只在「会话正在运行 ∧ 节点位于其当前未闭合跨度中」时旋转该节点；
  - 节点树直接把这些跨度渲染为历史轨迹章程带；
  - `create` / `triage` 默认的 `debt` 节点只记 `touch`、不会污染活跃跨度；`finish` / `archive` 会把对应节点自动移出当前跨度，全部收尾后跨度自然闭合。
- 可用 `mode="add"` 中途补充跨度，`mode="clear"` 显式收束当前跨度。

## 7. 跨工作区发现、操作与全局联邦

- **统一工作区发现**：调用 `intent_tree(action="list_workspaces")` 查看所有已知工作区（含未初始化意图树的工作区、`workspaceId`、`title`、`path`、`initialized` 与节点统计），只读不落盘。
- **跨工作区目标寻址**：任意动作均可传 `workspace`（绝对路径、相对当前会话 `cwd` 的路径、`workspaceId`、唯一目录名/标题或 `"__global__"`）或 `workspaceId`；若名称匹配多个工作区会报错并列出候选。
- **只读零磁盘污染**：`snapshot` / `overview` / `read` / `inbox` / `canon` / `list_workspaces` 绝不会自动创建 `.intent-tree/`，对未初始化工作区直接返回 `initialized: false` 的空快照；仅首次写操作时自动初始化账本。
- **全局联邦与跨区依赖**：
  - 传 `scope="global"` 调 `snapshot` / `overview` / `read` 获取全工作区人机同构联邦大纲（含 `✦ 全局` 账本与跨工作区连线）；传 `scope="global"` 调写操作可写入全局跨仓意图。
  - 节点 `dependsOn` / `relatesTo` 支持 `ws:<workspace>::<nodeId>` 跨工作区引用（含 `ws:__global__::<nodeId>`）；未满足的跨区 `dependsOn` 会只读查询远端状态并真实阻塞下游节点与 `finish` 验收（无递归环风险）。
