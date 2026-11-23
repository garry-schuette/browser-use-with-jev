# Sidebar fixes, regression and new holdout (2026-11-10)

The implementation bugs from holdout v1 were addressed and the historical task
contracts retained. The next five-task evaluation still completed **0/5 tasks,
6/40 planned stages**. It exposed two environment barriers, two task-contract
defects and a low-confidence navigation failure. This does not establish improved
general end-to-end reliability.

## Implementation changes

- Unnamed unavailable nodes with adjacent metadata remain disabled and nameless.
  They cannot enter the action pool as a bogus `(unavailable)` target. The
  correctly named Met artwork link now dispatched and opened the object page.
- DOM execution supports named inactive tabs. Selected or changed tabs cannot
  receive redundant/stale clicks. Text-editable comboboxes are inspected before
  becoming input targets; native selects remain unsupported by this adapter.
- Optional `completionGuard:true` uses the same complete, pure verifier to gate
  VERIFY before inference. A failed precheck supplies the unmet-condition reason
  and omits VERIFY from the typed schema. Success still requires fresh final
  acceptance. The unchanged GOV.UK v1 task now returns HOST at its unmet goal
  instead of making three premature completion claims.
- Optional `actionSettleMs` passively observes a delayed client-side transition
  without repeating clicks. This fixed a newly observed Met navigation race:
  its first post-click snapshot was unchanged, but the real navigation completed
  afterward. The suite uses 2500 ms within the existing run deadline.
- `sidebar-environment.mjs` classifies compact error pages before spending a
  Jev request. Only an explicit read-only navigation contract enables two reload
  attempts per URL, with 500/1500 ms backoff and a 7500 ms recovery budget.
  Persistent 408/429/500/502/503/504 failures return `environment_transient`.
  Certificate warnings, security checkpoints, access denied and 404 do not reload
  or bypass barriers. Origin checks and cancellation apply during recovery.

Deterministic injected-fault tests cover 504 recovery and exhaustion, no reload
for unknown/mutating navigation, no retry for trust/access barriers, redirects
outside the allowlist and cancellation during backoff. No 504 occurred during the
final live regression or new holdout. Gutenberg's live pass therefore cannot be
attributed to a retry recovering a real 504 in that run.

## Versioned regression

The [catalogue](../examples/site-regression-catalog.mjs) retains **17 contracts**:
15 underlying tasks plus two explicitly reviewed versions. Original v1 task
files and the original 0/5 result are unchanged. Passing a revised task does not
retroactively pass its original version.

| Contract | Verified / planned | Outcome and limit |
| --- | ---: | --- |
| MDN v1 | 8/11 | Low confidence on a later Back operation; retained as a failure |
| Python v1 | 7/7 | Complete |
| Wikipedia v1 | 7/7 | Complete |
| GitHub v1 | 8/8 | Complete on public repository pages in an existing signed-in profile |
| Rust v1 | 13/13 | Complete with DOM backend |
| Open Library v1 | 0/8 | Explicit `environment_certificate`, zero model requests/reloads |
| Gutenberg v1 | 8/8 | Complete; upstream detail page healthy this time |
| PyPI v1 | 4/7 | Earlier development snapshot A; tab/older release work, exact-root files predicate fails |
| PyPI v2 | 5/7 | Current-version canonical URL accepted with matching release identity; low confidence before maintainer navigation |
| GOV.UK v1 | 2/8 | Unchanged renewal-route contract; HOST, no accepted premature completion |
| GOV.UK v2 | 8/8 | Reviewed public information, fees, urgent service and photo-navigation task |
| Met v1 | 1/8 | Named artwork opens correctly; translated object heading fails the frozen English-only predicate |

These rows represent different contracts/backends and development snapshots;
they are not independent samples for a pooled success-rate estimate. The four
original native development tasks kept native AX; the rest used DOM locators.
Snapshot B and the final holdout have identical session/filter/client/DOM core
files. The final snapshot additionally recognizes localized checkpoint headings
and marks reviewed registry entries. PyPI v1 was not rerun under snapshot B;
its earlier A result is explicitly retained with that source identity.

The reviewed GOV.UK v2 task no longer presumes a separate direct renewal route.
PyPI v2 still requires the observed latest release and both distribution formats,
but permits that release's actual canonical URL. Met's localized-heading issue
is marked for contract review, with its original failure preserved. One early
preparation log write refused overwrite because a stale helper retained its old
artifact directory; the measured B trials used a separate directory and no
historical file was overwritten.

[Regression run ledger](regression-v2-results.json) records both A and B, including
failures. Logs include precheck suppression and environment recovery counts
separately from Jev actions and final acceptance.

## New five-task holdout v2

Entry-page UI was inspected before freezing task specifications. During that
preflight a localized security-verification heading was added to the generic
environment classifier. After the first measured task decision, **no engine,
filter, goal or acceptance-predicate changes occurred** and no case was replaced.
This is a fixed execution evaluation, not completely blind task design.

The [new specifications](../examples/holdout-v2-goals.mjs) define eight stages
per case. All used the existing DOM backend, confidence 0.65, focused filtering
with balanced/full expansion, completion prechecks and the bounded recovery
policy. The suite stopped at the first returned handoff/failure.

| New task | Verified / planned | API requests / valid responses | Jev actions | Stop |
| --- | ---: | ---: | ---: | --- |
| NASA planet catalogue and Mercury/Venus references | 1/8 | 8/8 | 2 | HOST: observed Mercury landing page is Facts; frozen predicate requires a separate overview URL |
| NPS Yosemite public visitor information | 3/8 | 16/16 | 4 | Low confidence on Directions navigation |
| npm express releases/dependencies | 0/8 | 0/0 | 0 | Security checkpoint before inference |
| Stack Overflow help cross-references | 0/8 | 0/0 | 0 | Access Denied/IP block before inference |
| IKEA featured blue BILLY product details | 2/8 | 15/15 | 2 | Low confidence at an invalid drawer-closing task assumption |
| Total | 6/40 | 39/39 | 8 | 0 complete tasks |

**NASA:** Jev opened `/mercury/facts/`, with Mercury identity and content present.
The frozen task required `/mercury/` as a distinct overview. The host predicate
therefore withheld VERIFY and Jev requested HOST. This is another overly specific
route contract, not evidence that Mercury was absent or filtered out. The
original failed contract is retained and flagged for review.

**NPS:** the actual `Directions Details` link remained in the offered action list.
Jev's final proposal was the `Directions` accordion at confidence 0.38, so it did
not execute. The sample exposes difficulty distinguishing a section toggle from
the destination link; full expansion did not remove the correct option.

**npm and Stack Overflow:** the new availability boundary detected the checkpoint
and access-denied page, respectively. Neither spent a model request, reloaded
the barrier, changed provider, solved a challenge or contacted the site.

**IKEA:** the blue product and labeled measurements passed. Measurements was an
inline tab/region, while the next task assumed a closable drawer. Its verifier
also rejected any dialog, including unrelated Privacy UI. The last proposal was
`Overview` at confidence 0.33. This is an invalid interaction/predicate assumption
plus model uncertainty, not proof of a missing Close action. The test used an
observed featured-product link rather than search/comparison; the advertised
WebMCP search/comparison operations did not cover that navigation task.

The 34 remaining stages are unverified. Two of five tasks were environment-blocked,
and two contain demonstrated contract defects; this small batch cannot isolate a
filter success probability. It also provides no end-to-end generalization gain.
The new cases are now regression cases, not fresh holdouts for future tuning.

## Reproduction and audit

Use `examples/site-suite.mjs` **inside CUA** with an authorized tab and existing
provider configuration. It creates no browser or network listener. It writes
private independent setup/batch/final artifacts and stops on terminal outcomes.
The source/spec snapshots and full private traces remain outside Git. Public
[holdout metrics](holdout-v2-results.json) contain sanitized counts, source hashes,
stage results and attribution, not credentials or full page snapshots.

```bash
node --test tests/*.test.mjs
node scripts/check_site_regression_results.mjs
python3 skills/browser-use-with-jev/scripts/doctor.py --mode sidebar
```

The audit reconciles 23 historical case records against 17 registered contracts,
checks immutable holdout task files and rejects partial runs labeled complete.
Final checks passed: 155 Node tests, 83 Python tests, Ruff lint/format, sidebar
doctor, whitespace validation and source/wheel builds. The Python suite emitted
22 existing upstream deprecation warnings. No implementation edit followed the
holdout source freeze; the additional catalogue/audit files record the results.
The worker processed 284 requests: 283 across development/regression/new tasks
plus one synthetic probe. It was stopped and process exit confirmed. API/schema
success is separate from task success. No timing or speedup claim is made.

Remaining work is chiefly semantic task-contract validation (observed destinations,
locale-independent identity and component-specific UI state) and more reliable
model choice between nearby controls. These findings should not become per-site
rules in the filter.

## Retry hardening follow-up

Protocol `site-suite-v2.1` tightens recovery without changing historical task
contracts or results. Retry budgets are two per resource URL (fragments share a
budget) and four total per wrapper. Concurrent observations serialize recovery.
After backoff a fresh observation prevents refreshing another page, refreshing
an already recovered page or retrying a newly shown security barrier. Intervening
actions cancel that recovery. Delayed responses cannot escape the recovery budget.

Possible form operations (button/input/Enter/history) disarm automatic reload;
only known safe HTTP hyperlinks or explicit GET navigation can re-arm it under
the read-only contract. 429 is non-retryable by default. Browser transport errors
without fresh page identity are classified and stopped; reload error outcomes
are audited and permission errors remain errors. Numeric article headings and
status-reference subsections do not trigger retry classification.

DOM Enter now consumes its filled input before dispatch, including error cases.
Final URL/observation checks prevent locator-inspection races; observation groups
are committed together after successful inspection. These changes were checked
with deterministic fault-injection and offline regression tests; no new live
website pass or holdout improvement is claimed by this patch.

Hardening validation passed: 168 Node tests, 83 Python tests, Ruff lint/format,
sidebar doctor, regression-ledger audit and source/wheel builds. The added
regressions cover concurrent retry budgets, fragment/redirect budget evasion,
passive recovery, changed pages/interactions during backoff, possible submission
replay, late recovery responses, classified transport failures, one-shot Enter
and navigation during final locator inspection. Historical outcomes are unchanged.
