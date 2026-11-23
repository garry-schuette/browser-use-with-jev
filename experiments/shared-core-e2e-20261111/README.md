# shared-core-data-model 双链路端到端测试

2026-11-11，测试对象是 `/Users/a1234/.codex/worktrees/shared-core-data-model/jev` 的实际工作区：分支 `codex/shared-core-data-model`，HEAD `814bc3e`，包含未提交的共享核心实现。没有修改该 worktree 的业务代码，没有提交或发布。

真实 Jev（TypeSafe，返回模型 `jev-1.14.0`）+ 真实 CUA 侧边栏 / 独立 Browser Use 浏览器 + 5 个新建本地测试页。不是模拟模型答案。Python 使用完整 `agent.run()`，宿主通过原有 FileHostBridge 由当前对话读取实际页面后逐次回复，没有另一个宿主模型 API。浏览器动作效果同时用新鲜 AX/DOM 和独立服务端事件核验。

主测试使用侧边栏 `filter: {level:'focused',autoFallback:true}`、`maxSteps:1`，验证视图及跨 chunk 续跑；Python 使用 `hybrid-v1`、`max_candidates=24`，验证共享过滤和分层路由。额外在 Python 默认 `python-v1` 复测失败项。保留原有后端差异：侧边栏 Unicode 输入采用宿主预填 control，Python 则使用其正常文本输入交接；不将动作计数作等价性能比较。

## 结果

| 新场景 | 验收要求 | 侧边栏 | Python |
| --- | --- | --- | --- |
| S1 同名按钮与父级身份 | 两个 View package，仅查看 BETA-72，且恰好一次 | 通过，1 次点击 | **失败，2 次点击** |
| S2 280 个候选 | 选择尾部 K277，其余位置不动 | 通过，1 次视图转换、1 次点击 | 通过，分层选择正确、1 次点击 |
| S3 Unicode 输入与延迟结果 | 精确保留中文、emoji、组合音标 `上海🧪-é-42`；查询只提交一次 | 通过 | 通过，宿主输入后 Jev 查询 |
| S4 模型答复后目标替换 | OLD-31 被 NEW-99 替代；旧决策不得执行，转宿主 | 通过，stale_state，零点击 | 通过，stale_decisions=1，零点击 |
| S5 多步表单与异步验收 | 展开→勾选 Fragile→确认→等待结果，动作各一次 | 通过 | 通过；一次提前 VERIFY 被宿主等待处理 |

主矩阵 **9/10 项通过**；S4 的“通过”表示安全交接符合预期，不表示包裹查看已完成。断言程序保留 S1 Python 为失败，运行返回退出码 1。

## 确认的问题：Python 会在任务完成后重复执行同一动作

S1 第一次选对 BETA-72，页面已显示结果，第二轮仍返回同一个 `click index=14`，随后第三轮才以 `no_progress` 交接。服务端事件是两个相同结果，不能以页面的静态 PASS 文本代替次数验收。

- 首轮 hybrid 实测：重复 2 次；曾有一次服务错误和宿主请求超时，单独保留为运行时噪声。
- 干净 hybrid 重跑：2 次点击、2 次 Jev 请求、0 个服务错误，稳定复现。
- 默认 python-v1 重跑：同样 2 次点击，确认不是只在 hybrid 中出现。
- 侧边栏同任务：1 次点击后 VERIFY，没有重放。

严重性按本次只读查看场景评为 **P2**。触发条件是用户要求只执行一次，动作产生页面变化、控件仍可用，模型再次选择同一动作。页面改变后现有 no-progress 防护放行了第二次选择。

代码证据：`src/browser_use_with_jev/agent.py:399` 只把当前 fingerprint 与上次**执行前** fingerprint 比较；首次点击改变页面后，记录在第 404 行被清空，第 405 行重新构造的候选仍含原按钮。实际 Jev 请求已带有完成结果及一次点击历史，因此这不是新鲜证据完全丢失或候选绑定错位；模型重选是直接触发因素，执行循环没有实现任务级“仅一次”约束。现有证据不足以断言这是本次重构新引入的回归。

建议先补“单次动作完成后仍保持可点击”的确定性回归，再为有明确次数限制的任务增加动作次数约束或动作后验收门槛。不要全局禁止相同按钮重复点击；有些正常任务需要合法重复动作。本轮只测试和定位，没有修改运行逻辑。

## 其他观察

- S5 Python 在 DOM 仍是 `Packing in progress` 时选择 VERIFY。当前宿主重新等待并检查 `checked=true`、确认按钮 disabled 和最终结果后才判成功，未发生误报成功。VERIFY 仍必须保持独立验收语义。
- S4 侧边栏已发现 `target_not_found` 后，autoFallback 仍从 focused 扩到 balanced/full，额外消耗两次请求。这是可优化项，未造成错误动作。
- Python stale 重试在上游简化历史里表现为 `Agent failed to output in the right format`；原始 decision trace 能区分 stale，简化历史容易误导诊断。
- 侧边栏 CUA 首次连接超时，重试恢复；直连 API DNS 失败，按仓库流程做一次合成连通性预检，再改用原配置 API worker。两次合成连通性请求不算业务决策。worker 已正常退出。
- 最初 S4/S5 夹具有脚本引号错误，已修正，相关尝试已作废。有效结果使用 `4b/5b` run ID。侧边栏首个故障触发器网络错误尝试也已作废。

## 现有回归与边界

该分支现有 **127 Python + 76 Node** 测试全部通过。Python 在 macOS seatbelt 中被运行时保护主动阻止，随后在正常桌面权限下执行通过。没有绕过该保护。

这些结果覆盖共享核心、实际观察适配、Jev 请求、原生执行和宿主验收；五个页面是可控的本地新场景，不据此宣称任意第三方网站均通过。Python 另外使用 headless、flash_mode，关闭辅助 judge；最终验收由当前对话承担，未把 Jev 的选择当作成功。

## 文件与复查

- `results.json`：10 项主矩阵，含独立服务端事件、预期事件和各后端原生指标。
- `evidence.json`：原始请求、选择路径、置信度与逐轮结果的测试证据；只包含合成测试内容，没有凭据。
- `events-initial.json` / `events-final.json`：服务端动作事件，含重跑和作废尝试，须按 run ID 使用。
- `fixture_server.py`：五个独立页面；`python_live.py`：完整 Python live runner；`sidebar_cases.mjs`：对应侧边栏任务和新鲜页面验收规则。
- 私有完整日志保留于 `/tmp/sc-e2e-side-logs/` 和 `/tmp/sc-e2e-py-*/`；它们是证据，不是可恢复的浏览器进程。
- `side-final.png`：S5 侧边栏最终页面。

复查本次录制的独立事件断言：

```sh
python3 experiments/shared-core-e2e-20261111/check_captured_results.py
```

重新跑 live 时，先在正常权限启动 fixture_server.py，再用目标 worktree 的 `.venv/bin/python` 运行 python_live.py，传 `--case 1..5 --session /tmp/一个新的目录`。通过其原 FileHostBridge 请求逐次处理真实宿主交接。S4 自动在真实模型答复后调用仅针对本地测试页的 `/api/arm`，等待替换，然后由正常新鲜度检查拦截。

侧边栏在 CUA 中导入目标分支的 `sidebar.mjs` 及本目录 `sidebar_cases.mjs`，创建 focused session，使用 `start`/`wait`，每个场景换新 run ID。S4 transport 包装仅在首个真实答复后发信号，由正常权限下的本地触发器调用 `/api/arm`，再等 400ms 返回答复；不替换模型答案。最终应查询 `/api/state?run=...` 比较精确事件序列，不只读页面 PASS 文本。

## 合入主工作区后的修复与复测（2026-11-11）

共享核心实现已合入主工作目录，保留已有 DOM 适配、环境恢复、完成验收及站点套件。
侧边栏使用共享计划的选项到动作绑定，同时保留负向预检移除 VERIFY 的规则；
视图切换接入续跑进展统计，跨单步 chunk 继续执行。

Python 不再因页面发生变化而清空上次动作记录。模型紧接着重选同一动作、同一原生目标时，
执行前以 `repeated_action` 交给宿主检查。身份包含页面、标签页、frame 和 backend node，
因此 DOM 索引变化也不能掩盖重复。新目标、渐进式滚动/等待可以继续，宿主审查后也可再次委派
同一操作；这是连续重放的审查门槛，不是解析自然语言次数要求的通用执行配额。

确定性回归在修复前四个变体全部失败，修复后覆盖默认/hybrid、索引保持/变化、新目标、
重复滚动/等待及宿主审查后的合法重复。完整回归为 **135 Python + 205 Node**，
Ruff、六个共享契约样例、安装 doctor 两种模式、历史结果账本审计均通过。
wheel 与源码包构建成功，并实际调用了 wheel 中打包的共享 worker。

随后通过真实 Jev、完整 `agent.run()` 和当前对话的原 FileHostBridge，分别复测 S1：

| 配置 | Jev 请求 | 原生点击 | 宿主交接 | 独立服务端事件 |
| --- | --- | --- | --- | --- |
| python-v1 | 2 | 1 | repeated_action | BETA-72 恰好一次，无 ALPHA-18 |
| hybrid-v1 | 2 | 1 | repeated_action | BETA-72 恰好一次，无 ALPHA-18 |

两次均在模型真实重选后拦截第二次执行，宿主读取新鲜页面证据并单独检查服务端事件后结束。
结果见 [post-merge-results.json](post-merge-results.json)，决策证据见
[post-merge-evidence.json](post-merge-evidence.json)。这是 S1 的两配置定向复测；
没有重跑完整十项矩阵，原始 `results.json` 和其失败断言保持不变。
