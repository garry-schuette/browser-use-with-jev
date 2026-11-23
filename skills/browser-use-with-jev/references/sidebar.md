# Run in the visible Codex sidebar

## Connect and run

Use the direct `mcp__cua_repl.js` tool, not a nested `tools.*` call in
`functions.exec`. Absence from `ALL_TOOLS` does not establish missing CUA. Follow
its first-call rule and read the returned documentation. With no existing tab
specified, the first call can contain only:

```js
var taskTab = await cua.createBrowserTab('iab', 'https://example.com', {visible:true});
```

Substitute the actual task URL. Sidebar mode is visible so the user can watch;
honor an explicit background preference with `visible:false`. For an existing
tab, discover and attach using the runtime's documented APIs. Reuse the handle;
the helper never creates tabs or launches browsers.

Resolve `<skill-dir>` from SKILL.md. In the next CUA call:

```js
var jev = await import('file://<skill-dir>/sidebar.mjs');
var jevConfig = await jev.loadConfig();
var session = jev.createSession(taskTab, {
  ...jevConfig, allowedOrigins: ['https://example.com'],
  maxSteps: 12, maxMs: 45000, minConfidence: 0.65
});
var task = {
  goal: 'Open notification preferences and inspect the current settings.',
  controls: [
    {op:'click', name:'Settings'},
    {op:'click', name:'Notification preferences'}
  ]
};
var runner = session.start(task);
nodeRepl.write(await runner.wait({timeoutMs:45000}));
```

Use a 60000 ms CUA tool timeout. The 45000 ms `runner.wait()` budget bounds
browser work in that CUA call. At the checkpoint, the runner pauses without
losing its tab, task or history. A `status: 'running'` snapshot contains
`sessionMetrics`, `chunks`, and `lastEvent`. Make another CUA call with the same
bindings to continue:

```js
nodeRepl.write(await runner.wait({timeoutMs:45000}));
```

Within each wait, the runner keeps observing, asking Jev, executing, and
re-observing across internal `run()` chunks. A task's `maxSteps` and `maxMs` bound one chunk;
reaching either does not by itself require a Codex turn. By default the runner
stops at 120 total rounds or 10 minutes with an `autonomy_limit` handoff. You
can set `session.start(task, {maxTotalSteps, maxTotalMs})` for a bounded task.
Other handoffs include Jev's
HOST or VERIFY choice, input requiring Codex, uncertainty, blocked actions,
origin changes, and errors. Check the returned `status`, `handoff`, and safe
`error` fields before acting. Runtime errors produce structured results rather
than an uncaught tool exception. Keep the tab and runner bindings across waits.
To stop, call `session.cancel()`, then wait for the cancelled result. Cancellation
prevents future actions but cannot undo a dispatched CUA action. A cancelled
session cannot resume. Do not cache-bust imports except when testing edited code.

If the task has a concrete AX condition that can be checked without visual
judgment, provide `verify` at startup. The callback receives a fresh AX state
only when Jev chooses VERIFY, and its verdict must cover every task requirement:

```js
var runner = session.start(task, {verify: fresh => ({
  accepted: fresh.includes('Expected result'),
  reason: 'Checked the expected result in a fresh AX observation',
  evidence: fresh,
})});
nodeRepl.write(await runner.wait({timeoutMs:45000}));
```

An accepted verdict can finish the runner without a separate Codex turn. A
rejected verdict stops for inspection. For visual requirements, Codex must
inspect a fresh screenshot before accepting.

## Configuration

`loadConfig()` reads project `~/.config/browser-use-with-jev/config.json` first,
then `~/.config/jev-browser-use/config.json` only if the project file is absent.
Malformed project config never falls through. The project's `jev_env` and the
community `envFile` both reference a credential file. Raw keys and dotenv work;
the TypeSafe and OpenRouter adapters are retained. No key is returned.

Explicit `loadConfig({envFile, provider, model})` takes precedence. With no file,
the Node process environment supplies the selected provider's key. Restricted
CUA may not expose that environment; use a saved file or the API worker below.
The existing `bridge configure --jev-env PATH` command still saves the TypeSafe
file reference. Do not ask for setup again if already configured. Python
standalone continues to use TypeSafe, not OpenRouter.

## Actions and handoffs

### Layered decision filtering

For a browser whose native AX observation fails on an otherwise reachable page,
the optional `sidebar-observation.mjs` can use the documented DOM snapshot of
the **same existing tab**. `createObservationFallback(nativeTab, domTab)` normally
forwards native observations/actions. Only availability errors (not permission,
user-control or disconnect errors) activate the read-only DOM view. This view
preserves roles, labels, text and observed URLs, but marks indexed controls
`unavailable` to the native executor. This describes executor availability, not
whether the website disabled those widgets. It supports evidence verification
and native browser Back/reload, then returns to AX after navigation. It does not
provide DOM click/input execution or switch profiles. `observationMetrics()`
separates native/DOM observations, availability failures and snapshot characters.

When DOM execution is deliberately selected, import `sidebar-dom.mjs` and bind
the documented DOM handle for that same authorized tab:

```js
var domBackend = await import('file://<skill-dir>/sidebar-dom.mjs');
var sessionTab = domBackend.createDOMTab(domTab);
var session = jev.createSession(sessionTab, options);
```

This backend exposes checked DOM locator identities in the existing state
contract, explicitly labeled as DOM indices. It supports named links, buttons,
text/search inputs, and Enter on the last supplied input after fresh value checks.
Duplicate links remain separate choices: the complete observed role/name group,
locator count, ordering and each href must agree before the chosen ordinal is
used. It never automatically selects the first duplicate. Duplicate inputs are
unavailable by default; unsupported controls are unavailable. URL/title changes during a snapshot trigger
up to three fresh reads; persistent churn stops. No native AX click is generated.
Keep it opt-in and never use it to bypass permission or user interruption errors.
Its `observationMetrics()` reports DOM reads and dispatched clicks/inputs/keys;
browser Back and normal lifecycle methods remain available.

Repeated same-name text/search inputs and buttons can be enabled explicitly with
`createDOMTab(domTab, {duplicateInputs:true, duplicateButtons:true})`. Omit either
flag to retain that role's default duplicate rejection. Offer repeated input
controls with their observed `target:{index,role}` and the authorized literal;
the model selects an exact identity. The adapter rechecks the complete group's
ancestry, values, count and selected ordinal. Enter preserves that ordinal and
rejects sibling/group changes before dispatch, including after a checkpoint.
Same-name submit labels include observed form-field filled/empty state without
adding literal input to action labels. The parser preserves input values both
inline and as direct text children. A parent's adapter-only unavailability does
not disable supported descendant links; actual disabled branches remain blocked.

`examples/parallel-site-suite.mjs` runs independent tasks concurrently, one tab,
session and transport per case, with ordered stages inside each case. Call
`createParallelSuite({definitions,openTab,configs,artifactDir,sourceHashes})`, then
repeat `wait({timeoutMs:25000})` inside CUA until complete. Every checkpoint waits
for each concurrent case's bounded work; no browser work runs between calls.
Failures remain terminal for their case, while other cases continue. Do not
reuse artifact directories. `suite-results.json` and per-case logs/screenshots
are private, non-overwriting artifacts. The last session-stage metric is not
whole-case success: inspect the case's status and verified/planned stage count.
Use one worker queue per concurrent case, because each worker serializes its own
requests. Source snapshots made by `scripts/freeze_site_suite.mjs` preserve
imports as well as hashes; use a new snapshot for each code-change round.

Named inactive `tab` controls are supported by the DOM backend; selected tabs
are visible evidence and unavailable to redundant clicks. Unique comboboxes are
input targets only after a documented read-only locator inspection confirms an
input, textarea or contenteditable element. Native select elements remain outside
this DOM text-input adapter. Unnamed unavailable nodes cannot become action names,
including metadata immediately adjacent to their state flags.

For complete, pure AX predicates use `completionGuard:true`. `runCompact` (and
`runPlan`) calls that same verifier with `{precheck:true}` on each current full
observation. A negative precheck removes VERIFY and includes the unmet-condition
reason; a positive precheck only permits VERIFY. Final acceptance still requires
new full evidence and the configured stability check. Prechecks are counted as
`completionChecks` / `completionSuppressed`, not successful verifications.
Do not enable this with side-effecting or screenshot-dependent callbacks.

`actionSettleMs:2500` is an optional passive wait after an unchanged action. It
re-observes within the existing run deadline and cancellation signal, without
repeating the action. Default remains zero for callers needing immediate handoff.

### Website availability recovery

Wrap the chosen authorized tab/backend with `createEnvironmentTab` from
`sidebar-environment.mjs`. Configure `allowedOrigins` and explicitly declare
`readOnly:true` only for navigation that is safe to reload. Defaults allow two
attempts per resource URL, four total attempts per wrapper, delays of 500/1500 ms
and a 7500 ms recovery budget. Fragments do not reset the URL budget. Never use
automatic reload for submissions, transactions or unknown methods.

Compact HTTP 408/500/502/503/504 and equivalent gateway pages are classified
before Jev inference. After exhaustion they return `environment_transient`.
429 rate limits, certificate warnings, checkpoints, access denied and 404 are separate non-retryable
environment outcomes. Recovery never solves a challenge or bypasses a warning.
Ordinary articles merely mentioning an error code are not error pages.
Cancellation prevents further reloads; redirects outside allowed origins stop.
Recovery observations are serialized. After backoff, it checks the same page
again: spontaneous recovery returns without reloading, while a URL change,
intervening interaction or new security barrier prevents replay. Input, button,
Enter and history actions disarm automatic reload; a known HTTP hyperlink or an
explicit GET navigation is required to re-arm it. Transport errors without an
observable page are classified and stopped, not blindly reloaded. Only committed
reload attempts are logged as reloads, with their returned/error outcome.

DOM Enter consumes the last explicitly filled input before dispatch, including
when dispatch fails. It cannot send a second Enter without another fill. A final
URL/observation check also prevents target dispatch after locator inspection
crosses a navigation.

`environmentMetrics()` records attempted reloads, recovered observations, blocks
and bounded event details separately from Jev-selected and host actions. Persist
these counts and retain exhausted attempts. No new request to the Jev provider
is spent on an error page. This policy is independent of API transport retries.

For reproducible evaluations use `examples/site-suite.mjs` inside CUA with an
already authorized tab. It saves independent batch/final logs and stops on the
first returned handoff. `examples/site-regression-catalog.mjs` retains historical
and reviewed contracts; `node scripts/check_site_regression_results.mjs` checks
the offline ledger. A reviewed contract has a new ID and must not overwrite an
old held-out result. Source/spec snapshots are frozen before each new evaluation.

The default `filter:{level:'focused', autoFallback:true}` projects the observed
AX tree without changing the authorization policy or execution targets. It ranks
whole nodes using task terms, local term frequency, section bodies, target
ancestry and nearby evidence. Large pools first expose click/input/select/report
groups alongside browser navigation, then offer concrete targets. Same-name
discovery targets retain distinct observed identities and ancestry labels;
there is no automatic first-duplicate selection.

Jev can choose **broader balanced context**, **broader full context**, **other
operation types**, and (at full level) **next/previous action or evidence pages**.
These are inference-only operations, never browser clicks. All permitted
alternatives remain reachable through these options. Oversized individual target
labels or mandatory context can still require a bounded `context_limit` handoff.
Every request is measured with its goal, candidates and history against the
complete 40000-character limit. Omitted evidence is explicitly marked, not
treated as evidence of absence. Domain routes, queries, numeric acceptance rules
and expected answers belong in the caller, not in `sidebar-filter.mjs`.

Configuration options:

```js
filter: {level:'focused', autoFallback:true} // default, operation hierarchy
filter: {level:'balanced'}                 // wider initial context
filter: {level:'full', autoFallback:false}  // full paged evidence/actions
filter: false                             // original unfiltered presentation
```

`autoFallback:false` disables automatic widening on HOST/low confidence; explicit
Jev expansion options remain available. Widening cannot bypass denied names,
disabled branches, origin restrictions or an explicit `contextScope`. Scope
extraction preserves multiline text/code and ends only at the next AX sibling
or ancestor, not at a blank payload line.

On incidental page changes the runtime rechecks the selected target's index,
role, name, ID, ancestry and own attributes plus nearby mutable form controls.
A changed target or form value prevents dispatch. Back destinations describe
only locally observed navigation, not the user's general browsing history, and
the actual destination is always re-observed. Current-run action results are
included separately from older stage history to prevent repeated transitions.

For staged tasks, `verificationRetries:2` is an opt-in, bounded retry of the
unchanged goal/predicate after rejection, with host-verifier feedback. It shares
the remaining time and step budgets. `verificationStability:'predicate'` also
rechecks every requirement on a second fresh full observation if the page changes
during verification; default `snapshot` retains strict snapshot equality. Use
only complete, pure acceptance predicates. Record all rejected attempts; a later
pass must not erase them.

Explicit controls support `click`, `input`, `select`, `scroll`, `press`,
`reload`, and `back`. Click/input matches a visible name or `aliases`. Use `role`, `target: {id,
index, role}` and `within: {name, id, role, index}` to narrow to exactly one
observed node (all provided fields must match; `within` matches an ancestor).
Never choose the first duplicate. AX indices are snapshot-local; rebuild explicit
index selectors after navigation. IDs, names and roles are rechecked against the
entire fresh snapshot before dispatch.

Live result lists can rehydrate and renumber AX nodes without a full navigation.
When repeated controls such as `查看详情` appear inside cards, prefer a stable
card ID/name in `within` over the button's snapshot-local index, for example
`{op:'click', name:'查看详情', within:{name:'70432873', role:'container'}}`.
Re-observe immediately before constructing the control when no stable ancestor
exists.

Explicit clicks may opt into `container`, `text field`, `text area`, or `combo box`
by specifying that exact `role` (or `target.role`). Discovery still excludes them
from clicks. Disabled ancestors and name restrictions remain enforced. Example
selectors below are illustrative: populate IDs from the current AX observation.

```js
controls: [
  {op:'click', name:'checkIn', role:'container', target:{id:'checkIn'},
   within:{id:'home'}, expect:{includes:['选择入住日期']}},
  {op:'click', name:'入住日期', role:'text field', within:{id:'hotel'}},
  {op:'click', name:'搜索', role:'button', target:{id:'search-submit'},
   within:{id:'hotel'}}
]
```

When no action candidates remain, Jev still chooses among VERIFY, HOST, and WAIT.
This lets a completed page reach verification without inventing a fallback action.
Inspect `rounds[].excluded` for `unsupported_role`, `ambiguous_target`,
`target_not_found`, disabled/reserved targets and prior blocked actions. Each
round retains its candidate identities, exclusion reasons and state summary.

For broader authorized navigation, opt into discovery using `policy`:

```js
var task = {
  goal: 'Find report filters and enter the user-requested date range.',
  // On pages with unrelated private/account content, send only this observed
  // subtree to Jev. Full local state is still used for stale-target checks.
  contextScope: {id:'report-filters'},
  policy: {
    click:true, input:true, scrollDirections:['down','up'], scrollAmount:1,
    requireCodexNames:[/publish/i,/send/i], denyNames:[/delete/i]
  }
};
```

`contextScope` must match exactly one observed node by `id`, `name`, `role`, or
`index`. The Jev request receives only the browser header and that node's subtree;
target discovery and pre-action identity checks still use the full fresh AX tree.
Use a stable `id` or a compound selector when possible. A missing or ambiguous
scope hands back before any request. Rebuild index-based scopes after navigation.

Select policies from the actual authorization; name filters are not a general
permission system. `allowNames` narrows discovery. `denyNames` and
`requireCodexNames` also exclude explicitly named click/input controls.
Scroll can use `targetName`/`targetAliases` (`policy.scrollTargetName`) or a
Codex visually selected `point` (`policy.scrollPoint`). `policy.keys`,
`policy.reload`, and `policy.back` enable safe keys, reload, and back.

For `host_required` / `text_input`, inspect the fresh handoff state, enter the
authorized text, observe again, and resume the same session:

```js
// Use the fresh index in the real handoff; 5 is only an example.
await session.hostAction('Entered the requested value in the named field.',
  tab => tab.setValue(5, 'User-authorized text'));
var runner = session.start(task);
nodeRepl.write(await runner.wait({timeoutMs:45000}));
```

For a known, non-secret value, Codex may provide the exact string on an explicit
`input` control. Jev selects the observed field, and the helper calls `setValue`
without another host-model turn. The literal is not embedded in Jev candidate
labels or action records. Later page observations and verification evidence may
display it, so keep credentials and other sensitive strings in the ordinary
host handoff.

```js
controls: [{op:'input', name:'Search', value:'user-requested search text'}]
```

For a check that Codex can specify before the run, `runCompact` gets a new AX
observation only after Jev requests VERIFY. Return a verdict based on all task
requirements; the callback cannot treat VERIFY itself as success. It retains
the full private trace in the session and returns a compact status. Use the
background `start`/`wait` entry for ordinary tasks, and `session.run` for
manual investigation of a single chunk.

```js
nodeRepl.write(await session.runCompact(task, {verify: fresh => ({
  accepted: fresh.includes('Expected result'),
  reason: 'Checked the expected result in a fresh AX observation',
  evidence: fresh,
})}));
```

For visual requirements, inspect a fresh screenshot before accepting. A rejected
verdict remains available in the private trace and the same session can resume.

For a bounded multi-stage task, use `runPlan` to keep verified stages in one CUA
call. Each stage has a task (or a function that builds one from a fresh AX state)
and a host-defined `verify` callback as above. The next stage runs only after
the preceding stage is accepted. The plan has at most eight stages, stays within
the session's authorized origins, and stops on any rejection or handoff. For
example, a count can be checked before a later stage chooses one of several
same-name controls from the new state. Full evidence stays in `saveLog`.

```js
nodeRepl.write(await session.runPlan([
  {task: firstTask, verify: fresh => checkFirstStage(fresh)},
  {task: fresh => buildSecondTask(fresh),
   verify: fresh => checkSecondStage(fresh)},
]));
```

Wrap **every** host navigation, input and click in `session.hostAction(note,
async tab => ...)`, including recovery after a handoff. It records the attempt,
execution result and fresh post-action state even when observation fails. Use
one wrapper per action so partial failures remain attributable. Legacy
`recordHostAction(note)` only records a host report and cannot establish execution.
Direct tab calls cannot be counted automatically; `hostActions` is recorded
coverage, never a complete count if wrappers were bypassed.

Never put credentials in the note. Codex handles unsupported dropdowns, frames, uploads,
graphical controls and extraction with documented CUA tools, then resumes the
session. These are host actions, not automatic Browser Use tools.

- `needs_verification`: independently inspect fresh evidence; use screenshots
  for visual assertions. VERIFY does not mean success. Record the host verdict:
  `session.recordVerification({accepted:false, reason:'Search was not submitted',
  evidence:freshState})`. After correcting the task, resume to a new VERIFY and
  record acceptance with fresh evidence. Rejection records `verification_rejected`;
  it does not increment successful browser outcomes.
- `host_required`: handle input/planning or a candidate/context limit. Each
  individual request allows 252 choices plus HOST/VERIFY/WAIT and 40000 characters.
  Default filtering uses bounded operation/target/evidence levels; unfiltered
  oversized requests still hand back without truncating the goal.
- `low_confidence`, `no_progress`, `loading_timeout`, `action_error`, `blocked`:
  inspect state before continuing. A failed action may already have had effects.
- `budget` / `step_limit`: the background runner continues across a single
  chunk's limit. Its total safety limit returns `autonomy_limit` for Codex
  inspection.
- `decision_error`: inspect the safe error. Only transport errors retry, once
  by default. Auth/schema errors never retry or change provider automatically.
- `dns_error`: the runtime could not resolve the configured API hostname. Do
  not keep retrying direct requests. Check connectivity with the host's normal
  network permissions, then use the worker below if the CUA runtime is restricted.
- `outside_origin`: reassess authorization before expanding the origin list.
  The click may already have navigated; the next model request/action is blocked.

`waitForState(tab,{allowedOrigins,includes,excludes})` checks loading without model
calls and returns `matched`, `timeout`, or `blocked`. Task `ready:{includes,
excludes}` checks readiness before Jev on the first chunk of a background runner;
each explicit action's `expect:{includes,
excludes}` waits for the expected effect after dispatch (for example an opened
calendar). `effectTimeoutMs` defaults to 4000 ms, bounded to 10000 ms and the
remaining chunk budget. Missing readiness/effects return `form_not_ready` /
`expected_effect_missing`. A click without any AX change immediately hands back
as `no_progress`; visual-only changes need host inspection.

An ineffective or failed target stays excluded across chunks until a recorded
host recovery. Inspect the page and switch entry points instead of blindly
resuming the same click. A successful host wrapper or legacy host action note
clears this block; only record recovery after actually performing it.

## Continuous goal tasks

Keep one goal active inside the same runner by offering operations and result
reports together. Native select candidates use exact host-authorized values:

```js
controls: [
  {op:'select', option:'Hardware'},
  {op:'click', name:'Search'}
]
```

The helper locates a unique observed popup containing that option. Jev decides
whether to select it or choose another offered action; code opens the popup,
reads fresh option indices, clicks the exact option and checks the selected
value. Already selected and disabled options are excluded. The two underlying
clicks are logged in the Jev decision's `nativeActions`; no host-model handoff
is needed. Multiple popups containing the same value remain ambiguous and
require a narrower future adapter or host handling.

Use `extractAXTable` from `sidebar-table.mjs` with host-defined column keys,
exact headers and types (`text`, `number`, `money`, `time`). It maps reordered
headers and supports tabs or spaces, requires the complete column schema and
validates every row. Empty/malformed tables and multiple matching tables fail
before model inference. This is an AX table adapter, not an extractor for
arbitrary card lists or custom visual widgets.

Provide a `reportProvider(state)` callback on the task. It returns an array of
`{id, description, data}` alternatives extracted from fresh evidence, or `[]`
when results have not appeared yet. Include all observed alternatives and an
explicit no-match outcome where appropriate. Do not preselect a known answer.
IDs must be unique and data must be finite plain JSON. The callback must throw
on malformed result evidence instead of manufacturing a no-match result.

Jev can select one of these report candidates in the normal action loop.
This ends browser mutation and calls the host-defined verifier immediately:

```js
verify(fresh, {report, decision}) {
  const rows = extractAXTable(fresh, {columns});
  return {
    accepted: checkEveryGoalConstraint(rows, report?.data, decision?.confidence),
    reason: 'Checked the selected report against all fresh result rows',
    evidence: fresh,
  };
}
```

A selected report is provisional data. Wrong recommendations, missing reports,
uncertainty and early VERIFY must fail the independent acceptance checks. Report
selection increments `reportsSelected` and `apiRequests`, and does not count as
an executed browser action. No separate VERIFY request is necessary.

Use `session.start(task, {verify})` for the usual single-goal runner, or
`session.runPlan(stages, {maxMs:20000})` for several bounded goals with a shared
wall-clock budget. The plan checks the budget through extraction and final
verification and returns `wallMs`, `budgetMs` and `withinBudget`. Cancellation
during verification prevents acceptance. Time guards stop new work and reject
late success; they cannot forcibly interrupt an in-flight CUA call.

For a full-task benchmark, start the caller's timer before initial navigation,
subtract navigation from the remaining plan budget, and stop after the required
evidence/log writes. Configure the worker before starting the task and report
preflight counts separately. Keep the entire measured task in one CUA call.
The [flight recipe](../../../examples/flight-goal.mjs) contains only domain goal,
candidate-schema and verification configuration; the select/report engine is
also exercised by the inventory regression in `tests/sidebar-goal.test.mjs`.

## Optional local API worker

When CUA direct networking fails or is known unavailable, run the bundled API
worker through the host's normally authorized shell/network tool. It retains
the configured provider, opens no network listener and has no browser driver.
It does not grant permissions; a denied escalation is a blocker, not a reason
to bypass the denial.

The worker inherits the shell's network restrictions. After direct CUA DNS
failure, do not launch another worker in the same known restricted environment.
First run the bounded synthetic check through the host's normal network approval
flow (`require_escalated` in Codex):

```bash
node <skill-dir>/sidebar-check.mjs
```

This sends exactly one synthetic decision to the configured provider, using its
existing credential, with no browser state. Explain that scope in the approval
request. It validates the response schema and prints only safe counts/status.
It does not test browser accuracy or speed. A denied approval means this command
did not run: report it separately from failed API requests and honor the denial.
Do not switch providers, rewrite DNS, or bypass restrictions. If approved and
reachable, launch the worker with the same normally approved network permissions;
approval of the check alone does not give a restricted worker network access.
A `ready` state only
means the queue is ready, not that the API is reachable. Verify one synthetic
request through the queue before resuming the browser task:

```bash
node <skill-dir>/sidebar-check.mjs --session-dir <same-session-directory>
```

Count this probe separately from task decisions. Never
report connectivity success solely from `state.json`.

```bash
node <skill-dir>/sidebar-worker.mjs \
  --session-dir <fresh-absolute-temporary-directory> \
  --max-requests 100 --idle-timeout 120
```

Use a short shell yield. The directory must not exist; its permissions are 0700,
and queue files use 0600. Read `state.json` for `status: ready`, then in CUA:

```js
var queue = await import('file://<skill-dir>/sidebar-transport.mjs');
var transport = await queue.connectWorker('<same-session-directory>', jevConfig);
var session = jev.createSession(taskTab, {
  ...jevConfig, transport, allowedOrigins:['https://example.com']
});
```

If a session already exists, start a runner with the same session and the
configured `transport`; history is preserved. Worker and CUA provider/model must
match. The worker reads saved config,
never page-supplied credential paths or endpoints. For differing explicit
per-task config, use direct mode or deliberately configure the intended provider.

The queue is same-user local, not an authenticated service for untrusted
processes. Requests disappear after processing, responses after consumption;
pending files may contain page data. Keep the directory outside Git and remove
it after worker shutdown when no longer useful. Cancellation may leave an API
request in flight; no resulting browser action executes.

Call `await transport.stop()` when done or stopping and confirm worker exit.
It also stops on request/idle limits. Stopping cannot undo an in-flight API call.
A stopped worker needs a fresh directory; preserve the tab/session on reconnect.

## Finish and retain the tab

After independent verification, `await session.keepOpen({done:true})` marks a
deliverable. Before yielding unfinished work, `await session.keepOpen()` marks
a handoff. Marks are turn-scoped: renew them if needed in a later turn. Unmarked
agent tabs may close at turn end; do not close user-owned tabs as cleanup.

`session.metrics()` separates decisions, returned CUA actions, recorded host
notes and handoffs. Decisions include failed attempts; executed actions are not
proof of their effects. `apiMs` includes queue/network time in worker mode.
`filterChanges` counts inference-only grouping/widening/page changes; these do
not increment executed browser actions. Each round logs its filter level,
operation, pages, retained/omitted node and candidate counts.

Before yielding and after verification, **save a private independent log** using
a fresh path outside Git. Do not rely solely on conversation tool records. Save
another uniquely named checkpoint after subsequent recovery; existing files
are never overwritten. No log is saved automatically. `session.saveLog('/absolute/private/path/log.json')`
requires an existing parent, refuses overwrite and writes 0600. Logs include
version-2 rounds, candidates, exclusions, decisions, metrics, status and host
outcomes. Host wrapper states and verification evidence can contain full page
text, so logs are private. They do not include configured API credentials.

`apiRequests` counts dispatches to the API transport (including queue dispatch),
`apiResponses` counts schema-valid Jev responses, and `apiSuccessRate` is their
ratio (null with zero dispatches). A queue dispatch is not proof of a wire request.
Report these separately from `browserTaskVerified` and verification rejection /
acceptance counts. None of these establishes browser success without host evidence. They are evidence, not a resumable browser process.
