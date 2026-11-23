# Shared core data model

状态：v1 数据合同及 filter/router 已实现并接入两个后端。`contracts/shared-core/v1/schema.json` 是可执行的数据结构定义；实现范围和验证记录见 [共享核心实现](shared-core-implementation.md)。CoreState reducer 和执行/验收结果的全面迁移仍属于后续工作，现有浏览器执行与最终验收继续由原后端负责。

## 设计目标

共享核心负责组织事实、投影证据、构造选择题、解释选择结果，以及决定继续、等待、重新观察或交接。CUA 和 Browser Use 负责获取事实、批准候选、绑定真实目标、执行动作和提供独立验收。核心不持有浏览器对象，不执行模型生成的代码，也不接管上游 Agent 的循环。

先共享数据结构，再共享算法。观察数据不能降格成一段 AX 文本，动作不能降格成一段可读 label。页面事实、展示选项和执行绑定分别建模。

```mermaid
flowchart TD
    A[CUA AX 或 DOM 适配器] --> C[Observation 与 CandidateSet]
    B[Browser Use 适配器] --> C
    T[Task 与 Budget 与 Policy] --> D[共享投影与路由核心]
    C --> D
    D --> E[DecisionPlan]
    E --> F[Jev 请求适配器]
    F --> G[ChoiceResponse]
    G --> H[共享策略状态机]
    H --> I[Check 或 Dispatch 或 Observe 或 Verify 指令]
    I --> J[原后端循环与执行绑定]
    J --> K[GuardResult 与 ExecutionResult 与 VerificationResult]
    K --> H
```

## 对象和关系

| 对象 | 负责表达什么 | 谁创建 | 核心是否修改 |
|---|---|---|---|
| `Task` | 当前运行的完整目标、约束、宿主或上游记忆 | 宿主 | 否 |
| `Observation` | 一次不可变观察中的文档、节点、证据及观察范围 | 观察适配器 | 否 |
| `Node` | 节点语义、层级、所在文档、已知状态 | 观察适配器 | 否 |
| `Evidence` | 可独立投影的正文、标题、表格或状态文本 | 观察适配器 | 否 |
| `CandidateSet` | 已经通过后端工具 schema 和委托策略检查的完整候选池 | 候选适配器 | 否 |
| `Candidate` | 可以选择的动作、定向交接或结果报告 | 候选适配器或宿主 | 否 |
| `BindingRecord` | 候选对应的真实目标、参数、宿主输入缓冲和检查材料 | 执行适配器，保留在本地 | 不接收其内容 |
| `Policy` | 投影、路由和不确定性处理所用的显式策略版本 | 宿主配置 | 否 |
| `DecisionPlan` | 当前证据视图、问题、分组与选项映射 | 共享核心 | 新建 |
| `ChoiceResponse` | 对问题的结构化回答和概率 | Jev 响应适配器 | 只校验、消费 |
| `GuardResult` | 选中候选是否仍能绑定到新鲜目标 | 执行适配器 | 否 |
| `ExecutionResult` | 下发情况、工具返回情况、已观察到的效果 | 执行适配器 | 否 |
| `VerificationResult` | 宿主完整谓词的预检或最终独立验收 | 宿主验收器 | 否 |

所有跨语言数据采用有限 JSON 值。ID 一律为非空字符串，不拿浮点数表示身份；需要精确的业务数值用宿主定义的数据结构或十进制字符串。缺失字段表示未观察到，不能自动解释为 `false`。节点状态使用 `true / false / "unknown"`。

### 身份分为三个层级

1. `runId + taskRevision`：任务身份。改目标、约束或验收条件必须改变 revision，旧结果不能完成新任务。
2. `backend + sessionId + tabId + observation.id`：观察身份。即使文字完全相同，重新观察也产生新 ID。文档 ID 在这份 Observation 内区分文档，iframe 使用独立 document ID；跨观察必须连同观察身份引用，不能比较孤立 document ID 来断言仍是同一个文档实例。稳定的原生文档/导航身份由后端私有绑定保存。
3. `candidateSet.id + candidate.id`：候选身份。候选池发生任何语义变化时产生新集合 ID，label 不是身份。

`Basis` 在问题、结果和后续指令中携带上述任务及观察引用。`Basis.observationId` 和 `candidateSetId` 必须解析到同一份不可变输入；其 backend、session、tab 由被引用的 Observation 确定。节点 ID 只在该观察内有效，不能直接当成 CUA AX index、DOM locator ordinal 或 Browser Use DOM index。

`sourceRef` 和 `bindingRef` 是适配器私有注册表的句柄，不是文件路径、可执行代码或模型生成的 selector。后端切换、会话重建、进程退出后，句柄失效。数据可序列化不等于浏览器会话可恢复。

## Observation

Observation 包含四部分：`documents`、`nodes`、`evidence` 和 `coverage`，另有观察到的 `tabs`。文档允许表示父子 frame；节点通过 `parentId` 表达同文档内的树。跨 frame 关系在文档树中表达，不能通过同名节点合并。

上游没有暴露 frame URL 或父 frame 时，保留空元数据和未连接的文档根，不把顶层 URL 或假定的父子关系填进去。原始观察仍保存在 sourceRef 后，后端身份检查不依赖这些缺失字段。

Node 保留 `role`、完整 `name`、已观察到的 state 和对应 evidence ID。后端原始属性、布局和身份校验材料仍留在原始观察注册表中。共享结构是供算法使用的视图，不取代原始事实。

Evidence 和 Node 分离：文章正文可能很长，表格需要行列关系，证据也可能没有可点击节点。每条 Evidence 保存原样保留或宿主明确脱敏后的完整文本、文档身份、相关节点和文档内顺序。表格暂作为 `kind: table` 的完整文本；结构化表格可以在后续版本新增，不能假装当前合同已保留单元格类型。

`coverage.scopeId` 标识宿主批准的观察范围；`completeness` 只说明该范围内的采集情况，不表示整个网站完整。`contextScope` 等硬边界在进入核心前执行。扩大投影不能扩大这个边界，也不能把不可执行的 DOM fallback 节点变成可执行目标。缺失正文时标记 partial 或 unknown，不能推断事实不存在。

`Task.acceptanceRef` 绑定宿主私有注册表中的完整验收器，包括验收条件版本。条件变化时同时更换 acceptanceRef 和 taskRevision。最终结果必须携带相同引用、验收理由和当前新鲜观察的 evidenceRefs。验收函数、上游 judge 和截图附件仍由宿主保存；需要视觉判断时宿主将观察结论登记为该新鲜观察的 evidence，不把截图字节放进选择题。

读屏或 DOM 中的文字都是证据。`Task.goal` 和 `constraints` 来自宿主；`memoryBlocks` 是上下文，不具备重新授权或覆盖目标的效力。Browser Use 的混合状态消息不能整体升级为可信指令。

## Candidate 和 BindingRecord

Candidate 是带 `kind` 的联合类型：

| kind | 特有字段 | 选择后发生什么 |
|---|---|---|
| `action` | `operation`、`target`、`bindingRef`、`guard` | 请求后端重校验，然后可能下发 |
| `handoff` | `operation`、`reason`、可选 target | 请求宿主补全文字或处理特定目标 |
| `report` | `operation: report`、`reportRef` | 请求独立验收，不执行浏览器动作 |

共同字段是 `id`、完整 `label`、`evidenceIds` 和排序用的 `terms`。`operation` 是统一操作词汇：click、input、select、read_options、scroll_up、scroll_down、back、reload、switch_tab、wait，以及带 `custom:` 命名空间的工具操作。不能用一个后端的原生参数名称作为公共工具协议。

Target 是 node、document、tab 或 session 的带标签引用。页面级滚动不需要伪造节点，切换标签不需要伪造当前页面按钮。候选只能引用当前 Observation 已观察到的目标。

适配器在私有 BindingRecord 中保存：

```text
bindingRef -> {
  basis, candidateId,
  nativeTargetIdentity, nativeValidatedAction,
  hostInputBufferRef?, expectedEffect?, guardMaterial
}
```

核心只携带引用。原生 action dict、AX index、locator ordinal、宿主输入文字和结果报告 payload 都不通过模型回答生成。报告内容放在私有 `reportRef`，候选 label 和证据必须足以区分各个报告，不能把不同报告隐藏在相同描述后面。执行适配器在调度时再次校验绑定、工具 schema、权限与剩余预算。

`guard.mode` 允许 `strict_observation` 和 `target_dependencies` 两种明确模式。`dependencyNodeIds` 表达目标依赖的表单控件等事实。依赖不完整时必须保持严格模式。共享核心不能替后端证明目标身份，也不能为减少 stale 而自动放宽 guard。

## 投影与路由

两者共享同一个候选池，但数据结构分开。

### Projection

`DecisionPlan.view` 持有候选 ID、EvidenceSlice、被省略的候选与证据 ID，以及当前 cursor。EvidenceSlice 的 start/end 是原文本中的 UTF-16 code unit 偏移，end exclusive。偏移必须落在 Unicode 字符边界，不能拆 surrogate pair；这是统一跨 JS/Python 的定位单位，不是请求大小计量单位。

`poolCandidateIds` 显式限定当前路由子池，展示和省略的候选必须恰好覆盖这个池。初始池是完整 CandidateSet；递归进入某组时，下一池必须等于已选组的成员。投影缩小视图不改变池；明确的路由分支选择才缩小池。旧草案样例未填写这个字段时按完整 CandidateSet 处理。

投影不得修改候选、丢弃原池、截断目标或任务约束。必要的目标、祖先、依赖控件及判断证据放不下时返回 context_limit。长正文可按明确 slice 分页，省略正文仍要进入 omission 列表。即使 Evidence ID 被部分展示，也必须列为 omitted，直到完整文本已出现在该视图中。

每个被省略候选都必须能经分组、扩大或分页到达；省略证据必须有 evidence 扩大或分页路径。这个“可达”要求针对固定输入，不能通过无限重复同一个 cursor 实现。静态合同检查能验证引用、范围和直接恢复入口；最终的穷尽可达性需要算法实现后的遍历测试。

### DecisionPlan

Plan 用问题和选项映射表达决策，不把分组或翻页伪装成浏览器动作。`Option.target.kind` 的取值是 candidate、group、view、host、verify、wait。只有 candidate 且对应 `Candidate.kind: action`，才可能触发浏览器下发。

Question 可以通过 `when: {questionId, optionId}` 依赖前面问题的答案。例如根问题选操作，各操作的目标问题在同一 API 请求中推测求解。所有返回答案必须通过结构校验；仅对实际分支中被消费的答案应用置信度阈值。根问题已选择 HOST 时，其他目标头的高置信答案不能执行。

Group 只保存候选 ID 集合，允许下一轮继续分组。子组必须是当前池的非空严格子集；最终叶子展示完整 label。单候选但 label 或必要证据已超预算时交接，不能无限分组。

Cursor 包含 level、operation、actionPage、evidencePage 和可选 groupId，由 Plan 的 Basis 限定作用域。换任务、观察或候选池时重新建立 cursor；已选动作仍可走独立的 fresh guard，而不是把旧 cursor 移到新观察继续使用。

兼容策略必须显式命名：

| Profile | 投影 | 路由 | 低置信度 |
|---|---|---|---|
| `sidebar-v1` | sidebar_layered | sidebar_paged | 扩大到 full 后交接 |
| `python-v1` | passthrough | python_exhaustive | 直接交接 |
| `hybrid-v1` | sidebar_layered | hybrid | 扩大或穷尽后交接 |

`python-v1` 保持原穷尽路由；`hybrid-v1` 已通过离线投影/分页回归。侧边栏 profile 的默认 cursor 由宿主选择：这个分支基于已提交版本 814bc3e，因此默认 off 保持当时行为，显式开启后走分层视图。原工作区未提交的其他 DOM、环境恢复和网站套件改动未整批移入。

## 预算

Budget 由后端调度器提供 remainingMs、remainingActions、remainingRequests 和每请求限制。核心不读取时钟，不传跨进程 monotonic 时间戳。后端用自己的 monotonic deadline 在每次观察、请求、dispatch、验收前后重新检查；已发出的动作不能因超时被宣称未执行。

请求大小必须针对最终序列化的完整 provider body 计量，包括任务、记忆、候选、说明和所有问题。`request.unit` 显式支持 utf8_bytes、utf16_code_units 和 unicode_code_points。新策略优先 utf8_bytes；兼容侧边栏原有 40000 个 JS code unit 和 Python 原有 40000 个 code point 时保留各自单位和序列化方式，不能悄悄改变限制。最终请求只序列化一次，由 transport 使用同一份已计量文本。

maxChoicesPerQuestion 包含交接和翻页选项，上限 255；maxQuestions 由 transport 能力决定。侧边栏旧 transport 只有一个 next 问题，不能因为共享核心能构建多问题 Plan 就直接发送。分组、翻页和扩大消耗请求与时间，不消耗浏览器 action 次数。wait 是否下发工具，由其指令类型决定，不能在统计中含混。

## 执行与验收

GuardResult、ExecutionResult 和 VerificationResult 分别表达三种事实，不能互相替代。

`GuardResult` 绑定 dispatchId、decisionId、candidateId、Basis 和 freshObservationId。pass 表示后端针对该候选完成身份、依赖及当前可执行性检查。guard 后执行前仍须由适配器完成最终定位检查；跨进程传输不会消除检查与执行之间的竞态。

`ExecutionResult` 的字段独立：

| 字段 | 取值 | 含义 |
|---|---|---|
| dispatch | not_sent / sent / unknown | 工具是否已被调用 |
| toolOutcome | ok / error / unknown | 工具调用如何返回 |
| effect | observed / not_observed / unknown | 所需效果是否已观察到 |
| afterObservationId | 可选 | 支撑效果判断的新鲜观察 |

sent + error 是合法结果，表示调用已发生但工具报错，不能自动重放。unknown 也必须先重新观察或交接。not_observed 只说明观察窗口内没有证据，不能证明没有副作用。滚动可能需要视觉证据，不能仅凭 AX 文本不变判断失败。

dispatchId 用于本次活跃会话内的关联与重复下发拒绝；后端持有实际下发记录。合同不承诺跨进程崩溃后的 exactly once。超时后的迟到结果要记账，但不能恢复已取消任务或自动接受完成。

VerificationResult 是两种互不混用的结果：precheck 的 verdict 为 holds / does_not_hold / unknown；final 的 verdict 为 accepted / rejected / inconclusive。最终验收必须关联一次 VerifyRequest、当前 taskRevision 和新鲜 observation，并由宿主完整验收器生成。正向 precheck、Jev VERIFY、报告选择或工具返回 ok 都不能直接产生 complete。

## 共享状态机接口

共享执行算法先建模为 reducer，不接管两个已有循环：

```text
prepare(Frame, Cursor?) -> DecisionPlan | Handoff
consume(Frame, Plan, ChoiceResponse) -> CoreCommand
advance(CoreState, CoreEvent, Budget) -> {state, commands}
```

CoreState 保存 Basis、phase、cursor 和待处理请求的关联 ID，不保存 browser 对象、执行绑定内容、凭证或第二份完整上游记忆。phase 为 ready、await_choice、await_guard、await_execution、await_observation、await_verification、handoff、complete、stopped。状态机合同在实现 reducer 时单独版本化；当前 schema 验证的是其输入、问题与结果，不宣称提供可持久恢复的状态机。

CoreCommand 的固定词汇为 request_choice、check_target、dispatch_action、observe、request_host、request_verification、stop。每个 command 带唯一 commandId 和 Basis。dispatch_action 还带 dispatchId、candidateId、bindingRef，且必须消费对应的未使用 pass guard。CoreEvent 必须匹配当前 pending 关联 ID，重复和迟到事件只记录审计，不推进状态。

| 当前阶段 | 事件 | 后续处理 |
|---|---|---|
| await_choice | view / group 选择 | 新建 Plan，重新请求，不执行浏览器动作 |
| await_choice | action 选择 | check_target |
| await_guard | stale / blocked / unsupported | 重新观察或交接，不下发旧动作 |
| await_guard | pass | 在后端仍有预算时 dispatch_action |
| await_execution | sent 或 unknown 且效果未知 | observe 或交接，不自动重放 |
| await_execution | not_sent | 根据原因重新观察或交接，预算不足则停止 |
| await_observation | 新观察 | 重新生成候选池和投影，保留原目标 |
| await_verification | final accepted 且任务和观察引用仍有效 | complete |
| 任意活跃阶段 | cancel / deadline | stopped；保留已经下发动作的审计 |

后端可以拒绝任何 command，但不能执行没有本地绑定的动作。共享策略不能降低后端原有的权限、目标和工具 schema 校验。

## 两条链路的映射

| 现有数据 | 共享数据 | 保留在后端 |
|---|---|---|
| CUA AX 缩进文本 | 文档、Node 树、Evidence | 原始文本、AX index、目标周围原始行 |
| CUA DOM snapshot | 文档、Node 树、Evidence | 同 role/name 完整分组、ordinal、href 和 locator 检查 |
| Browser Use selector_map | 文档、Node 树、Evidence | backend_node_id、frame、target、原生 ActionModel |
| Python Candidate(action=None) | kind=handoff，operation=input | 宿主生成及上游输入流程 |
| 侧边栏预填 input | kind=action，operation=input | 输入缓冲及真实参数 |
| 侧边栏 report | kind=report | report payload、完整 verify 函数 |
| 上游 AgentOutput | action 候选对应的执行绑定 | 构造、返回 AgentOutput 及上游真正执行和历史记录 |

Python 适配器返回 AgentOutput 时只表示 proposed，不能伪造 ExecutionResult(sent)。必须等上游真实执行回调或下一轮明确的 action result；不能可靠归因时使用 unknown。上游工具、记忆压缩、提取和 judge 继续由 Browser Use 管理。

## 实施与验证

1. 冻结已有两后端的输入和结果，落实合同与不同身份的负例。
2. 实现三个纯观察映射器，保留原始身份和证据；同一语义例子映射为同形数据，不要求不同浏览器产生完全相同的节点。
3. 把 AX parsing 从 filter 中移走；把 Candidate 原生 action 从 router 中移走；先运行 sidebar-v1 / python-v1。
4. 实现共享 reducer 和结果适配，先影子比较策略输出，不额外下发动作。
5. 固定数据上遍历所有候选和证据的恢复路径；通过后才启用 hybrid-v1 并跑固定本地浏览器任务与网站回归。

跨语言的公共源以 JSON Schema 为准。生成的语言类型只从 schema 派生，避免手写两份类型再继续漂移。首版已采用一份 JavaScript 核心：CUA 直接 import，Python 经持久 stdio worker 调用。Python 发行包随附这些模块，并增加 Node.js 22+ 依赖。两边不再各自维护投影/分组算法。

离线合同检查：

```bash
.venv/bin/python scripts/check_shared_core_contracts.py
.venv/bin/python -m unittest discover -s tests -p test_shared_core_contracts.py
```

检查覆盖 JSON 结构、节点与文档关系、候选与证据引用、任务/观察关联、Unicode slice、问题依赖、概率和执行/验收状态。它不验证真实浏览器身份、guard 的真实性、provider 最终请求大小、全图动态可达性或任务成功；这些必须在适配器和算法落地时验证。
