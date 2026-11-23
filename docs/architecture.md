# Architecture

## Execution modes

The skill defaults to Codex's visible in-app browser when its CUA tools are
available. Explicit standalone/SDK requests retain the Python Browser Use engine.
These are two execution backends, not interchangeable browser objects.

The bundled `sidebar.mjs` adapts the community Jev CUA loop. It accepts an existing
authorized tab, builds actions from fresh AX observations, asks Jev, rechecks the
snapshot, then calls the documented CUA tab methods. Codex supplies text: an
explicit non-secret literal can be executed when Jev chooses the field, while
other input and unsupported widgets hand off to Codex. The default
`session.start(task)` entry returns a runner; `runner.wait({timeoutMs:45000})`
returns either a `status: 'running'` snapshot with metrics/chunks/last event or
a structured handoff. During each wait, the runner continues across internal
`run()` step/time chunks without another host-model decision. Browser work pauses
at a `running` checkpoint and resumes in the next active CUA call; background
browser calls after a CUA call has returned are unsupported.
Its default total limit is 120 rounds or 10 minutes, configurable through
`session.start(task, {maxTotalSteps, maxTotalMs})`; reaching it returns
`autonomy_limit`. CUA calls use a 60000 ms timeout;
the host can call `wait` again on the same runner while it works, or call
`session.cancel()` to stop future actions. Errors at the runner boundary return
safe structured results with status and handoff reason, including when an action
may already have executed. An optional `verify` callback checks fresh AX
evidence at VERIFY and may finish the runner when accepted; visual verification
still belongs to Codex. `runCompact` can check
fresh host-defined AX evidence in the same CUA call as the Jev loop. `runPlan`
continues across bounded stages only after each fresh verdict is accepted. Tab
handoff/deliverable marks preserve the page across turns; final verification
remains with Codex.

Native dropdown selection is an ordinary Jev candidate (`op: 'select'`). `sidebar-select.mjs`
parses observed popup options, requires a unique enabled exact match, refreshes
indices after opening and checks the selected value. Already selected values
disappear from the candidate pool. Each chosen select logs both underlying
clicks in `nativeActions`.

Goal completion can also be a structured report candidate. A host-defined
`reportProvider(state)` supplies exhaustive `{id, description, data}` alternatives
from the observed state. The runner validates their identities and finite JSON
payloads before any API request. Jev chooses the report; the runner hands its
data and confidence to `verify(freshState, {report, decision})` inside the same
call. Report selection does not execute a browser mutation or establish success.
Acceptance requires fresh evidence and independent task-specific checks.
Premature VERIFY has no selected report and can be rejected by that verifier.

`sidebar-table.mjs` implements strict header-driven extraction across domains,
including reordered columns and typed values. It rejects empty, malformed or
ambiguous tables rather than silently dropping candidates. Domain schemas,
route checks and numerical acceptance rules live in caller task recipes; the
runner and extractors contain no flight-specific routes or result values.
The inventory and flight regressions exercise the same select/report contract.

`runPlan` defaults to one 45000 ms wall-clock budget shared by all stages; callers
can set `maxMs:20000`. The budget covers candidate extraction, decisions, stage
construction and asynchronous verification. Deadline checks prevent new model
requests/actions after expiry and prevent late acceptance. Browser operations
already in flight cannot be forcibly cancelled; their eventual return may be
after the deadline, with a blocked result. `wallMs` and `withinBudget` expose
this distinction. Entry-page navigation and environment setup need explicit
caller timing when reporting a full task rather than plan-only latency.

The runner counts only handoffs actually returned to Codex; internal step/time
continuations are tracked separately. Jev can choose VERIFY, HOST or WAIT when
the page has no remaining action candidates. To bound long sessions without
discarding task constraints, each request carries the full goal and current AX
state plus the latest 12 history entries and counts for older events; the full
history remains in the private session log. Background runs check `ready` once
at startup, then use each action's `expect` condition for later page transitions.

`sidebar-client.mjs` supports the existing project config and the community config
as a fallback only when the project config is absent. Direct API requests run in
CUA when networking is available. The optional `sidebar-worker.mjs` is a local
Node process with normal host-authorized network access, connected via private
request/response files by `sidebar-transport.mjs`. It has no browser driver, HTTP
listener or host-model API. Its fixed provider configuration cannot be overridden
by page content. Queue IDs, expiry, response consumption, request/idle limits and
explicit stop bound its lifetime. Cancellation can leave an API request in flight,
but its result does not dispatch a browser action.

`sidebar-check.mjs` makes one synthetic Choice request, directly or through an
existing queue, and validates the response without browser observations/actions.
Use it with normally approved network access to distinguish restricted-runtime
DNS failures from provider failures before starting or resuming real work.
Its request/response counts are diagnostics, separate from session metrics.

Both backends call `src/browser_use_with_jev/shared_core/prepare.mjs` for structured
evidence projection and choice planning. CUA imports the pure JavaScript module;
Python uses one persistent, bounded stdio data worker via `shared.py`. The worker
does not call browsers, models, credentials or a network endpoint. The Node modules
ship inside the Python wheel. No second Python routing algorithm remains.

The sidebar preserves a flat transport (252 actions plus three handoffs) and a
40000-character complete-request budget. The default focused filter offers operation
focus, widening and action/evidence paging instead of discarding candidates;
`filter: false` selects flat presentation. Python's default
`python-v1` retains exhaustive groups and speculative operation/target requests;
`hybrid-v1` adds the shared layered views. Full upstream messages remain intact,
including when the projected candidate/evidence view is narrower. Native action
bindings, target rechecks, tool registries, memory and execution remain backend-owned.
See [implementation and regression scope](shared-core-implementation.md).

An explicit `contextScope` remains a hard AX-observation boundary across all
levels. Multiline payloads cannot terminate its subtree. Same-name discovery
actions use distinct observed identities rather than first-match resolution.
On unrelated page churn, execution checks the full observed target identity,
attributes and nearby editable controls; changed targets/values still prevent
execution. Navigation memory records only this session's observed pages and
annotates Back choices with a provisional prior page, followed by fresh checks.

Requests identify the current run, initial page and actual actions/results in
that run. Transport/probability audit fields are excluded from model history,
which remains bounded and summarized; full history stays in private logs.
Optional `verificationRetries` preserves the original goal and complete predicate,
adds verifier feedback and consumes the same remaining step/time budgets.
Default verification still requires snapshot equality. Optional predicate
stability repeats the complete verifier against a second fresh full observation
when incidental page content changes, discarding the first verdict. No routing
decision alone establishes browser-task success.

Observation and execution adapters remain separate from filtering.
`sidebar-observation.mjs` can supply read-only DOM evidence after native AX
availability failure on the same tab; permission, interruption and disconnect
errors never activate it. DOM-derived controls stay unavailable to the native
executor. An explicitly selected `sidebar-dom.mjs` backend instead uses documented
CUA role/name locators. Its indices identify DOM observations, never native AX
targets. Duplicate links have distinct model-visible identities; dispatch checks
the complete same-role/name group, locator count, order and every observed href
before mapping the selected ordinal. Duplicate inputs remain unavailable by default;
unsupported controls remain unavailable. Bounded observation retries require stable URL/title across
each snapshot; persistent churn stops. Both adapters reuse the authorized tab
and the same filter, confidence and independent-verification rules.

Unavailable unnamed-node metadata is parsed separately from display names.
The DOM backend supports checked named inactive tabs and text-editable comboboxes;
selected tabs and native select elements do not become redundant/text-input actions.
Optional passive action settling observes delayed client-side changes within the
existing deadline without repeating clicks.

Optional `completionGuard` uses the host's complete, pure verifier as a precheck.
A negative verdict removes VERIFY from the actual typed Choice schema and gives
its unmet-condition reason; HOST and permitted actions remain. Positive prechecks
are not accepted outcomes. VERIFY/report selection still requires fresh final
verification. Precheck and suppression metrics are separate from acceptance.

`sidebar-environment.mjs` is a separate availability boundary before inference.
It classifies compact transient HTTP/browser error pages, trust warnings,
checkpoints and permanent failures. Only an explicit safe read-only navigation
contract enables bounded reload/backoff; exhausted attempts are audited separately
from model/host actions. Cancellation and allowed origins apply during recovery.
It neither changes provider/configuration nor bypasses access/trust barriers.
Deterministic injected failures cover retry recovery/exhaustion and no-retry cases.
The hardened policy additionally caps total retries, shares budgets across
fragments, serializes recovery reads and re-observes after backoff before reload.
Possible submissions disarm replay. 429, trust/access barriers and unobservable
transport failures stop instead of short-interval retries. DOM Enter is consumed
before dispatch so an uncertain outcome cannot be submitted twice automatically.

Task contracts and result ledgers are versioned independently of this engine.
The regression catalogue includes both successful and failed historical tasks,
retains reviewed specs under new IDs, and promotes evaluated holdouts for future
regression only. The suite freezes code/spec hashes and stops on returned handoffs;
the offline ledger audit checks totals and immutable original task files.
Session metrics/logs label their backend; API timing in queue mode includes local
queue overhead. This backend's Node tests and real CUA verification are separate
from the Python suite. See [sidebar verification](sidebar-verification.md).

The sections below describe the unchanged Python execution boundary.

## Dependency boundary

`JevAgent` subclasses the installed Browser Use `Agent`. The upstream run loop,
browser session, DOM collection, action executor, tool registry, history, memory,
extraction, and completion/judge machinery remain upstream-owned. An ordinary
Browser Use `Agent` can still be used alongside this class without any patching.

Only two overrides exist: `_get_next_action` captures the current typed page for
one upstream decision, and `get_model_output` chooses between Jev selection and
the inherited model call. The private hook is a deliberate compatibility risk,
bounded by an exact dependency pin and contract tests.

## Decision path

1. Browser Use prepares its page, messages, active action schema and context.
2. Build validated concrete candidates from indexed DOM nodes and observed tabs.
3. Small pools use a flat Choice. Larger pools ask for an operation and compatible
   targets in parallel; only the chosen operation's answer is used. Oversized target
   pools use exhaustive groups, then recursively select a concrete candidate.
   Every question includes HOST/VERIFY within its choice limit. Input fields are
   targeted handoffs; groups are never executable actions.
4. Before another target request and on a concrete action, re-observe and verify
   the state fingerprint. Return one
   normal upstream `AgentOutput`; do not execute an independent browser mutation.
5. Browser Use executes and records the result. A prior action error routes the
   next step to the host for recovery instead of blindly retrying it.
6. Host handoff invokes the original `get_model_output` with the full messages,
   screenshots and output schema. The host can use all registered upstream tools.

The Python adapter no longer forces a host review every 12 Jev actions by
default. `host_every` can still request a positive periodic interval. Unexpected
candidate, provider, selection or validation errors route to a safe `jev_error`
handoff; raw exception text is not passed to the host or decision trace.

Jev context v2 reuses the current redacted upstream state message once. This
message already contains the task, history/compacted memory, todo, plan, read-once
results and browser observation. The exact default system prompt captured at
initialization is removed; configured extensions, overrides and unknown messages
are preserved. State detection uses the message-manager slot identity, never
parsing page-controlled XML-like tags. History compaction remains upstream-owned;
there is no second lossy memory or arbitrary tail truncation in the adapter.

Direct SDK calls without that state slot fall back to typed task, DOM, tabs,
scroll state, memory, plan and recent results. Both paths omit image bytes and
keep original host messages unchanged. The budget covers the complete request
body (including candidate labels and selection instructions), not just state.
Bridge and SDK default to 40,000 characters. Over-budget requests hand off without
silently dropping constraints. Decision traces include the actual request body
without authorization headers, source mode and input/context/request character
counts. These are character metrics, not model token counts.

The per-question ceiling is `min(max_candidates, 255)` including HOST/VERIFY.
Groups preserve DOM/provider order and candidate identity, including separate
frames. Built-in indexed targets may reference the current DOM in group criteria;
both the typed observation and the actual context must contain that index. New-node
`*[index]` markers from the pinned serializer are supported. Missing references
and custom candidates retain full labels unless an explicit `dom_index` hint is
supplied. Final leaf questions always retain full labels; oversized leaves split
further rather than truncating their descriptions.

If the combined speculative body is too large, only the operation is requested
first, followed by its target head. Any individual body that still exceeds the
budget hands off. All routing layers retain original context and require confidence
on the consumed answers; low confidence on unused heads is ignored. Structural API
validation still checks every answer. Multiple questions count as one request and
one latency interval. Each round's `requests` records all attempted bodies,
submission flags, choice counts and answers; `selection_path` identifies consumed
choices. The top-level `request`/`request_chars` describe the latest attempt and
`request_submitted` distinguishes a locally rejected body from a submitted one.

`about:blank` requires host navigation. An unchanged fingerprint on the next round
after a Jev action hands off as `no_progress`; any host handoff resets this guard
so later host actions are not attributed to Jev.

## Extensibility

Custom `candidate_provider` functions can offer finite parameter combinations
for existing/custom tools without changing the executor. `allow_candidate` is a
delegation filter, not a security boundary; host authorization remains upstream.
Do not change model-generated strings into executable Python/JS or selectors.

`HostModel` provides an inference callback seam for embedding agents. The local
`bridge` worker implements that seam with private request/response files. The
active Codex assistant reads each request through its tools, views local images,
and submits its own schema-validated completion. This includes extraction and
final judging. The Python process never invokes a hidden Codex endpoint.

Requests use unique IDs, responses are atomically created once, and consumed or
cancelled requests reject reuse. Waiting requests have a deadline. A cancellation
marker cancels the upstream run, and normal shutdown closes its isolated browser.
The session directory holds private page data and should live outside the repo.
The file queue is a same-user local trust boundary, not an authenticated service
for mutually untrusted local processes. It does not persist a resumable browser
worker across process death.

## Next validation milestones

The concurrent sidebar evaluation runner in `examples/parallel-site-suite.mjs`
uses a distinct tab, session and transport per task. Each `wait` awaits concurrent
bounded per-case runners, while stages remain ordered within a case. Failures
terminate only that case, cancellation stops the suite, and immutable private
checkpoints/final logs preserve partial results. Independent source snapshots
prevent edits or module-cache reuse from changing a measured round. No browser
work occurs after CUA returns. This is checkpointed automation, not an unattended
daemon or a comparative performance benchmark.

The DOM backend optionally supports repeated text/search inputs and buttons.
It checks complete role/name groups, ancestry, values, count and selected ordinal;
duplicate inputs/buttons remain excluded by default. Enter retains the selected
input ordinal and validates the complete group before its single dispatch.
Inline and direct-child-text input values are both retained. Own adapter-only
unavailability no longer propagates to independently executable descendants;
actual disabled branches still propagate. Same-name submit labels identify their
observed form scope and filled/empty fields without exposing literals in labels.

- Local browser fixtures: input, dropdown, pagination, tab switch, upload,
  extraction and a custom tool, including failures after action execution.
- Broader live host-runtime coverage beyond the verified local form task.
- Matched upstream-only vs hybrid runs: task success, Jev selection share,
  all host calls (including auxiliary calls), tokens, elapsed time and cost.
- Expand selection to observed dropdown choices and host-generated parameter
  buffers; keep generative work with the host.
- Evaluate context size and connection reuse before claiming speed or cost
  improvements. Current client opens a connection per decision.

No benchmark numbers or majority-decision claims are established yet.
