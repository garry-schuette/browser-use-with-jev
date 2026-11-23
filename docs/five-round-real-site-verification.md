# Five parallel real-site development rounds — 2026-11-10

Five real, public, unauthenticated workflows ran concurrently in each of five
development rounds. The final full round completed **4/5 tasks and 26/30 stages**.
After that round, a completion-routing fix and a separately versioned correction
to the Python glossary contract were verified in focused live runs; Python v2
completed **6/6 stages**. The five-site suite has **not** been rerun as a whole
with that final prompt and reviewed Python contract. This is not a 5/5 final-suite
claim or an unseen holdout benchmark.

All browser execution used the actual Codex in-app browser through the skill's
explicit DOM locator backend. All selected actions used the existing TypeSafe
configuration, `jev-latest` resolving to `jev-1.14.0`, at confidence 0.65. No login,
account creation, CAPTCHA solving, local fixture or simulated model response
counts toward the live results.

## Workflows and results

Each task has six ordered stages with independent fresh full-page acceptance
predicates. All stages must pass for a task to count as complete. Failure ends
that case for the round; it does not stop the other concurrent cases.

| Real workflow | R1 | R2 | R3 | R4 | R5 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Python: search `pathlib`, module reference, `os.PathLike`, return, path-like glossary, return | 0/6 | 0/6 | 0/6 | 0/6 | 2/6 |
| MDN: search `Promise.all`, compare `allSettled`, return, `any`, `AggregateError`, return | 0/6 | 6/6 | 6/6 | 6/6 | 6/6 |
| Gutenberg: search Pride and Prejudice, English bibliography, Austen catalogue, return, read HTML, first chapter | 1/6 | 5/6 | 0/6 | 6/6 | 6/6 |
| WAI: Images Tutorial, Decorative Images, return, Functional Images, return, alt decision tree | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 |
| Hacker News: ask listing, highest-ranked thread with comments, return, More, thread on page 2, return | 3/6 | 6/6 | 6/6 | 6/6 | 6/6 |
| **Completed tasks** | **1/5** | **3/5** | **3/5** | **4/5** | **4/5** |
| **Verified stages** | **10/30** | **23/30** | **18/30** | **24/30** | **26/30** |

HN uses its original v1 contract in R1 and a reviewed v2 from R2 onward. The
second ask page actually contained a community thread without an “Ask HN:”
prefix. V2 verifies the ask-section URL/title and actual listed thread identities,
rather than requiring that prefix. R1 remains failed under its unchanged v1.

## Fixes and what the next run established

1. **After R1:** an unsupported DOM `option` ancestor was marking MDN result links
   unavailable. Adapter-only inability is now local to that node; actual disabled
   branches still block descendants. Also corrected the task policy that mistook
   Gutenberg result titles containing a download count for download actions.
   R2 passed the MDN workflow and reached the actual Gutenberg reading text.
2. **After R2:** explicitly enabled checked repeated-name search inputs. The
   caller binds the same authorized query to indexed observed fields; Jev selects
   the specific field. The adapter checks the entire group, ancestry, values,
   count and ordinal, including before one-shot Enter. Defaults still reject
   duplicate inputs. Corrected first-chapter discovery to recognize the observed
   `Chapter: I.,` label without assuming an anchor URL.
3. **After R3:** active input values can appear as direct text children instead
   of on the input line. R3 exposed this when Gutenberg chose Enter rather than
   its Go button. The parser now retains both representations and rejects
   conflicting evidence. R4 passed all six Gutenberg stages, including the
   observed chapter anchor. R3's 0/6 regression is retained.
4. **After R4:** explicitly enabled checked repeated-name buttons as well as
   inputs for Python. Duplicate submit descriptions identify the observed form
   scope and filled/empty fields without adding literal values to action labels.
   R5 successfully filled, submitted and verified Python results, then opened
   the correct module. It still failed later in the workflow.
5. **After R5:** Python reached `os.html#os.PathLike` with a positive complete
   precheck, then unnecessarily navigated to `#__fspath__`, losing the required
   anchor. The VERIFY choice and instructions now recommend fresh independent
   verification before further navigation when the complete precheck holds.
   Other choices and the confidence threshold remain unchanged. A positive
   precheck still cannot establish success or bypass final rejection.

## Separate focused verification after the five rounds

| Run | Result | Interpretation |
| --- | --- | --- |
| Completion-routing fix, original Python v1 | 4/6; stopped at glossary | The original protocol-page failure was fixed and independently accepted; later contract error remains visible |
| Reviewed Python v2 | 6/6; complete | Corrected glossary requirements verified from a fresh, separate run starting at the public homepage |

The [actual glossary definition](https://docs.python.org/3/glossary.html#term-path-like-object)
describes `str`, `bytes`, `os.PathLike` and conversion through `os.fspath()`. It does
not include the `__fspath__` text demanded by v1. V2 changes that stage's goal and
predicate under a new `python-paths-v2` ID. Its verifier scopes evidence to the
actual “path-like object” definition, so matching words elsewhere on the glossary
page cannot pass. The original v1 and all its failed results remain preserved.

The successful focused run consumed 20 real Jev requests and seven executed
actions. The earlier focused failure consumed 21 requests and six actions. Neither
is folded into a numbered round or used to overwrite R5's 4/5 result.

## Parallelism, autonomy and evidence

[`parallel-site-suite.mjs`](../examples/parallel-site-suite.mjs) creates one
independent session per tab and awaits their bounded runners concurrently. Five
separate API-worker queues avoid serializing all model requests behind one
worker. Stages remain sequential within each task. Successful pages are checked
by fresh host-defined predicates after Jev requests VERIFY, with predicate
stability checks. The runner saves private checkpoints, terminal logs and
screenshots and refuses to overwrite run directories.

These are **host-planned, checkpointed workflows**. An active CUA tool call is
required to advance them. The assistant supplied task stages, non-secret search
queries, acceptance predicates and checkpoints. No browser recovery action was
selected manually inside a measured case. Reported host-action metrics are zero;
initial tab openings/navigation are setup, not Jev actions. One separate manual
diagnostic input fill investigated the snapshot representation and is excluded
from all measured cases. Preflight inspection is also excluded.

| Numbered round | Jev requests / valid responses | Executed browser actions |
| --- | ---: | ---: |
| 1 | 58/58 | 18 |
| 2 | 72/72 | 26 |
| 3 | 64/64 | 24 |
| 4 | 80/80 | 30 |
| 5 | 87/87 | 32 |
| **Five-round total** | **361/361** | **130** |

The workers handled 402 requests including the 41 supplementary requests. All
five workers were stopped and their process exits confirmed. Two separate
synthetic connectivity probes (one restricted-runtime DNS failure and one
successful host-network check) were not task decisions or worker requests.
API response success does not imply browser-task success. No timing speedup,
cost saving or broad site-reliability claim follows from these results.

Before R1, source/spec SHA-256 hashes were recorded; an exact source copy was
later reconstructed and checked against all 13 original hashes. R2–R5 and both
focused runs used separate complete source snapshots, imported from unique paths
inside CUA to prevent edits or module-cache reuse from changing running code.
All 23 recorded file hashes in each of those snapshots were checked unchanged.

Private raw artifacts and source snapshots remain under
`/private/tmp/jev-five-rounds-*`, outside Git. The sanitized
[result ledger](five-round-results.json) records statuses, partial stages,
requests/actions, observers, source hashes and artifact paths. The initial task
definitions remain in [five-round-goals-v1.mjs](../examples/five-round-goals-v1.mjs);
the reviewed definitions are in [five-round-goals.mjs](../examples/five-round-goals.mjs).

## Reproduce and audit

Freeze a fresh source tree before each live round:

```bash
node scripts/freeze_site_suite.mjs /private/tmp/a-fresh-source-snapshot
```

Inside the authorized CUA runtime, import `examples/parallel-site-suite.mjs` and
`examples/five-round-goals.mjs` from that snapshot. Pass the definitions, five
existing provider configurations/transports, an `openTab` callback using the
documented browser API, the source hash manifest, and a fresh private artifact
directory. Repeatedly call `suite.wait({timeoutMs:25000})` until all cases stop.
There is no browser driver in the shell worker.

```bash
node scripts/check_five_round_results.mjs
node scripts/check_site_regression_results.mjs
node --test tests/*.test.mjs
uv run ruff check src tests examples scripts skills
uv run ruff format --check src tests examples scripts skills
uv run pytest -q
uv build
```

Offline tests exercise real acceptance contracts, parallel barriers/isolation,
cancellation, immutable artifact writes, stale duplicate groups, single-use
Enter, real disabled branches and final rejection after positive prechecks.
They use fake transport/browser objects and are distinct from the live evidence.
The new result audit runs in CI and preserves the earlier 22-contract ledger.

Final validation passed: **191 Node tests, 83 Python tests**, Ruff lint/format,
installation doctor, both result-ledger audits, whitespace checks, and source /
wheel builds. The Python run emitted 22 upstream `asyncio.iscoroutinefunction`
deprecation warnings. An initial full Node run exposed a 3,000-character history
budget regression from the expanded completion guidance. The guidance is now
expanded only when a positive precheck exists; the positive-precheck instruction
tested live is unchanged. The existing bounded-history regression and the full
191-test rerun pass without increasing that context limit.

## Regression promotion

The five evaluated current workflows are registered in
[`site-regression-catalog.mjs`](../examples/site-regression-catalog.mjs) as
`fiveRoundRegression`: `python-paths-v2`, `mdn-promises-v1`,
`gutenberg-austen-v1`, `wai-images-v1` and `hn-discussions-v2`. Each retains its
six-stage specification, entry URL and DOM execution options. Pass this subset
to the parallel runner to rerun the same five workflows; the ordinary suite
runner also forwards the declared DOM capabilities, including Python's checked
duplicate inputs/buttons.

The catalogue now contains **29 versioned contracts**. The previous 22 entries
remain, five current tasks were added, and the original `python-paths-v1` and
`hn-discussions-v1` were retained separately as `review-required` with explicit
replacement IDs and reasons. The default ordinary suite runner skips these
invalid historical contracts. A future run of any of these tasks is regression,
not a new holdout.

`regressionResultFiles` includes the five-round ledger. The common regression
audit reconciles **58 case records**, including the 25 numbered-round cases and
two focused follow-ups, while preserving their original partial/failure statuses.
Promotion changes no task specification or recorded live outcome. Validation
includes an offline integration test proving that the promoted Python search
stage fills and submits the explicitly selected duplicated controls through the
actual regression harness.
