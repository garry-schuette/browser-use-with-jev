# Codex sidebar verification

Verified on 2026-09-23, macOS, inside the current Codex desktop conversation.
The sidebar backend is separate from the Python Browser Use engine.

## Live result

Opened `examples/fixtures/bridge.html` from a loopback-only HTTP server in a
visible Codex in-app tab, using the real CUA runtime and the saved TypeSafe config.
The task was to enter `Codex Sidebar`, enable the greeting checkbox and display
`Hello, Codex Sidebar!`.

| Step | Responsible component | Observed result |
| --- | --- | --- |
| Open the page | Codex CUA | Visible in-app tab, no standalone browser |
| Select the name field | Jev 1.13.0 | `text_input` handoff to Codex |
| Enter the text | Codex CUA | Input contains `Codex Sidebar` |
| Resume the same session | Jev / CUA | Checkbox checked and button clicked |
| Request verification | Jev | `needs_verification`, no success assertion |
| Independently inspect | Codex | Fresh screenshot shows the text, checked box and greeting |
| Keep the page | CUA deliverable mark | Result tab retained |

Measured across two chunks: 4 Jev decisions, 2 executed CUA actions, 1 recorded
host input action, no failed decisions. Total loop time was 9451 ms; model-request
time including queue/network overhead was 7538 ms. This excludes host time
between chunks and is not a speed comparison or server-only inference latency.

Direct API fetch from the CUA runtime failed with DNS `ENOTFOUND`; no page action
executed in that attempt. A normally authorized local Node worker could reach
the same configured TypeSafe endpoint. The successful test used the private
file-queue transport, with all observations and actions remaining in CUA. The
worker was explicitly stopped after verification. No credential was copied or
printed, and private session data stayed outside the repository.

## Offline coverage

Run `node --test tests/sidebar.test.mjs tests/sidebar-worker.test.mjs`.
The tests use fake CUA tabs and mock HTTP responses, covering:

- Project/legacy config precedence, raw/dotenv/environment credentials.
- AX metadata, input labels, ambiguous/disabled/reserved controls.
- Input handoff and continuation with the same history.
- Stale indices, origin changes and observation/action failures.
- Confidence, complete-request/candidate limits and bounded transport retries.
- Page/container scrolling, back, no-progress detection and cancellation.
- Private logs, tab retention, deterministic loading checks.
- Worker correlation, file consumption, provider/model consistency, expiry,
  request/idle limits, stopping and safe API errors.

The Python regression suite remains separate; the sidebar imports no Python
Browser Use browser code. See [architecture](architecture.md) and the
[operator workflow](../skills/browser-use-with-jev/references/sidebar.md).

## Limits

Only the local greeting flow was verified with real CUA/Jev. Scrolling and failure
branches have offline coverage; arbitrary sites, existing Chrome profiles,
OpenRouter, uploads and complex widgets were not tested live in this change.
Direct CUA networking remains environment-dependent. Sidebar routing is flat;
it does not inherit upstream Python tools, memory or hierarchical routing.

## Ctrip candidate regression (2026-09-23)

The reported three Ctrip calls had empty action lists: a `checkIn` container,
a date text field, and nested buttons both named `搜索`. The offline regression
in `tests/sidebar.test.mjs` reconstructs these role/name/hierarchy patterns;
it is **not** an original captured Ctrip snapshot or a live browser run. Dates
and IDs in that fixture are synthetic.

Explicit host selectors now support roles, node IDs/indices and ancestor scopes,
with exactly one match required. Special click roles require explicit opt-in;
discovery remains conservative. Nested duplicate candidates have distinct model
labels. Fresh-state checks still prevent stale target execution. At the time of
this 2026-09-23 check, empty action lists produced `no_action_candidates`; the
later autonomous runner now lets Jev choose VERIFY, HOST or WAIT in that state.

Version-2 private logs include each candidate round, exclusions, state summary,
request dispatch/valid-response flags, decisions, execution outcomes, run
handoffs, host action outcomes and verification evidence. The workflow requires
saving an independent log at handoff and after verification. Saving remains
explicit and refuses overwrite; direct unwrapped browser calls are not observed.
Host wrappers log attempts and post-action state; legacy notes are only reports.

Readiness and expected-effect conditions wait for host-specified page text.
A missing calendar/effect or unchanged AX state stops the loop. Failed targets
remain blocked across chunks until recorded host recovery. This is not visual
proof of failure: host inspection is needed for screenshot-only changes.

Validation: 48 Node tests and 78 Python tests passed; Ruff lint/format, sidebar
doctor, and source/wheel builds passed. Tests cover all three unique candidates,
a mocked Jev-selected click, rejection of premature VERIFY, wrapped host input
and submit, final fixture evidence, private log persistence, delayed calendar
appearance, missing readiness/effects, and cross-chunk repeat prevention.

Live Jev/API success rate and live Ctrip task success rate were **not measured**
in this change. Live acceptance still requires actual Jev execution, fresh page
verification of the user's dates and Beijing University location, and a saved
log covering every host action. `apiSuccessRate` measures valid responses per
transport dispatch; `browserTaskVerified` requires recorded host acceptance.

## Autonomous runner verification (2026-10-09)

The new `session.start(task)` entry was tested through the real Codex CUA tab and
configured TypeSafe Jev provider on local, non-network-submitting fixtures. The
CUA runtime could not resolve the provider; the bounded synthetic preflight
reached it with normal host network permissions, then the local API worker
forwarded only Jev requests. The first CUA attempt made one DNS-failed request
and no browser action. No provider or credential setting was changed.

In the greeting fixture, Jev selected a host-supplied text field, checkbox and
button, then VERIFY. The fresh AX verdict and a separate CUA observation showed
`Codex Autonomous`, a checked checkbox, and `Hello, Codex Autonomous!`.
That successful run made four Jev decisions, executed three actions across four
internal chunks, and needed no intermediate Codex action.

The new [autoloop fixture](../examples/fixtures/autoloop.html) exercises an
asynchronous filter panel, a host-supplied search value, asynchronous results,
and two `View details` buttons distinguished by a stable card ancestor. The first
live attempt handed off after opening filters because CUA called the input a
`search text field`, which the parser did not recognize. After adding that AX
role, the full rerun reached fresh verification: five Jev decisions, four
executed actions, four internal continuations, one accepted verification, and
**zero external handoffs**. A separate fresh CUA observation showed Query =
`Coast` and `Completed: Coast Hotel details opened.` The local fixture does not
establish success rates on arbitrary websites.

Offline tests cover the same multi-chunk pattern plus transport retry, stale
state, observation and verification errors, bounded history, wait timeout,
concurrent-call rejection, and first-chunk readiness. Run
`node --test tests/sidebar.test.mjs tests/sidebar-autoloop.test.mjs tests/sidebar-worker.test.mjs`.

A cross-call CUA probe found that letting browser work continue after a
`runner.wait()` returned caused the next observation to fail. The runner now
pauses at a `running` checkpoint and resumes inside the next `wait()` call.
A second cross-call probe returned `running` with zero requests on a short wait,
then resumed in a new CUA call and reached accepted verification. This is a CUA
runtime constraint, not a Jev handoff per action.

## Continuous goal benchmark (2026-11-09)

Tested the generic select/report runner against the same public BlazeDemo task:
Boston to London, departure no earlier than 08:00, arrival no later than 18:00,
first with a USD 300 limit and then with USD 800 as an independent control.
This demo has no dates. No passenger data, booking or payment action was entered.

Every run reloaded the entry page, then Jev selected both native dropdown values,
Find Flights and one of all observed reports for each budget. Five Jev requests
covered the whole plan; there were no HOST/VERIFY handoffs or external model
turns between operations. Code derived fresh native indices, extracted every
table row, and independently checked the reports. The main goal correctly
reported no match; the USD 800 control selected flight 12, Virgin America,
11:23 AM to 1:45 PM, USD 765.32. No answer or flight route is embedded in the
generic runner; domain configuration lives in `examples/flight-goal.mjs`.

| Run | Entry navigation | Continuous plan | Jev API time within plan | Full measured task |
| --- | ---: | ---: | ---: | ---: |
| 1 | 3935 ms | 4465 ms | 2839 ms | 8417 ms |
| 2 | 570 ms | 4307 ms | 2789 ms | 4887 ms |
| 3 | 597 ms | 4421 ms | 2739 ms | 5028 ms |

The full-task timer starts before entry-page navigation and includes both goals,
fresh verification, a private browser log, screenshot write and tab retention.
The API column overlaps plan time and includes queue/network overhead. The first
CUA tool call also included module/configuration binding work: its observed
wall time was 12644 ms, versus 4944 and 5090 ms for subsequent calls. All three
full tasks and tool calls were under 20 seconds.

The local API worker and saved configuration were ready before the timed tasks.
Setup made one direct synthetic preflight and one queued synthetic preflight;
these are excluded from task timings and task request counts. The worker's final
count was 16 (15 task requests plus one queued preflight); with the direct
preflight, total provider calls for setup and all three runs were 17. The worker
was stopped. Private traces and screenshots remain outside Git.

These are three local observations, not a latency SLA. The shared 20-second
budget prevents late acceptance or further dispatch after expiry, but cannot
preempt an already running CUA operation. The earlier interactive test included
live parser development and extra host-model turns, so it is not a matched
performance baseline. Cross-domain offline coverage uses the same runner for
inventory search, plus reordered schemas, wrong/uncertain reports, malformed
candidates before API dispatch, deadline overruns and cancellation in verification.

## Layered filter on five public sites (2026-11-10)

The same frozen filter/client/session core completed the following host-defined
task plans through live CUA and the configured TypeSafe provider, served as
`jev-1.14.0`. Defaults were `focused` with automatic widening, confidence 0.65,
predicate stability and two bounded verification retries. Tasks and acceptance
conditions live in `examples/public-site-goals.mjs`; the filter contains no site
routes, document names, expected answers or destination selection rules.

| Public site | Verified stages | Executed browser actions | API dispatches / valid responses | Recorded host actions |
| --- | ---: | ---: | ---: | ---: |
| MDN | 11 | 13 | 42 / 42 | 0 |
| Python documentation | 7 | 8 | 21 / 21 | 0 |
| Wikipedia | 7 | 8 | 21 / 21 | 0 |
| GitHub public python/cpython repository | 8 | 8 | 20 / 20 | 0 |
| Rust standard-library documentation | 13 | 13 | 39 / 39 | 0 |
| Total | 46 | 50 | 143 / 143 | 0 |

MDN searched for map, executed unchanged map/filter/reduce demos and checked
actual console output, then followed Array and copy glossary references.
Python searched functools, inspected reduce/cache parameters and followed
itertools, the caching FAQ and hashability references. Wikipedia traversed Ada
Lovelace, the Analytical engine, Charles Babbage and Lord Byron with verified
Back destinations. GitHub opened README.rst, Lib/textwrap.py and LICENSE file
views, checking public content and returning to the correct directory/root.
Rust searched std::env, opened var and VarError, returned through the module,
then followed args/Args and current_dir with exact page/content checks.

Four trials used native AX. Rust's AX became unreachable while its same-tab DOM
snapshot remained available; it used the explicit generic DOM locator backend.
That backend observed 107 snapshots and dispatched seven clicks plus one input;
five browser Back operations complete its 13 actions. It checked duplicate Args
links by separate observed identity and the complete locator group's order/URLs.
It did not fabricate native AX indices. The read-only DOM fallback remains a
distinct option and cannot dispatch indexed DOM interactions.

Rust's final session retains one low-confidence handoff before its first task
was phrased more directly as clicking Search; the threshold stayed 0.65 and all
13 stages subsequently passed. It has 14 runs, not 13. Other final sessions have
no handoffs. No final verifier rejection was accepted as success. Earlier
development attempts remain separate: AX failures, an empty/disabled search-field
selector error, observation/navigation races, duplicate-link handoff, plan budget
overrun and workers exiting at their idle limit. Hacker News was replaced with
Rust at the user's request; its earlier failures are not a fifth-site pass.

Counts exclude initial tab navigation, synthetic connectivity probes and earlier
development trials. Recorded recovery navigations are wrapped in their original
development sessions, outside these final action totals. All pages are public
and no login steps were performed; GitHub reused an already signed-in browser
session, so this is not a fresh logged-out profile test. These are staged plans
whose host supplied goals, literals and independent full-state predicates, not
an unrestricted autonomous-browser benchmark, repeated success-rate estimate,
latency SLA or speedup claim.

The core SHA-256 identities were checked against the live frozen copies:

```text
sidebar.mjs        1e3291c9bd270f32dd068853bd84a13e9201d47aba56c0055dcfdb64d3e30fd5
sidebar-filter.mjs 1d9c7b5e7188656a5f17e758f8fc1eb3d8c5315c01166fb0ff1e495813459813
sidebar-client.mjs cce1e7189882e4b243bd5c493f30a60485a139cccb4df420ca8a8e1bb6ee5ce2
```

Private version-2 traces, screenshots and `jev-five-sites-final-manifest.json`
remain outside Git. The manifest records full metrics, core/adapter/recipe hashes,
failed attempts and scope caveats. Final complete traces end in `mdn-11.json`,
`python-7.json`, `wikipedia-7.json`, `github-8.json` and `rust-complete.json`.
The API worker was stopped and its process exit confirmed.

Offline validation: 130 Node tests, 83 Python tests, Ruff lint/format, sidebar
doctor and source/wheel builds passed. Regression coverage includes operation
groups and return choices, all full-level action/evidence pages, oversized
multiline text, confidence-preserving widening, scope boundaries, changed link
URLs and neighboring form values, complete predicate rechecks, bounded retries,
fresh DOM locator mapping and observation churn. Explicit options remain
`filter:{level:'focused'|'balanced'|'full',autoFallback:true|false}` and
`filter:false` for flat presentation.

The subsequent [five-task holdout v1](holdout-verification.md), run without
changing this implementation, completed **0/5 tasks and 5/39 planned stages**.
Its environment, execution-coverage, task-navigation and observation-contract
failures are retained separately. The earlier development passes are not a
generalization claim.
