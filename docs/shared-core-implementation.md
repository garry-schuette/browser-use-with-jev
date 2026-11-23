# Shared core implementation

The filter and router now have one implementation in
[`shared_core`](../src/browser_use_with_jev/shared_core/index.mjs). CUA imports it
directly. Python calls the same files through a persistent stdio worker; it does
not translate or reimplement the algorithms. The data model is defined in
[the design](shared-core-design.md) and
[JSON Schema](../contracts/shared-core/v1/schema.json).

## Scope and compatibility

The shared-core branch started at `814bc3e` and was integrated into the main
working directory on 2026-11-11. The integration retains the existing DOM adapter,
environment recovery, completion checks and website suites. The original branch
verification recorded below remains historical; current integration checks and
the live duplicate-action fix are recorded in
[post-merge verification](../experiments/shared-core-e2e-20261111/README.md#合入主工作区后的修复与复测2026-11-11).

| Boundary | Implementation |
| --- | --- |
| Facts and local target identity | CUA `sidebar-filter.mjs` or Python `shared_adapter.py` |
| Goal relevance, mandatory evidence, slicing and paging | `shared_core/projection.mjs` |
| Exhaustive operation/target groups and speculative question relationships | `shared_core/routing.mjs` |
| Profile composition and final options | `shared_core/prepare.mjs` |
| Jev credentials and API calls | Original backend clients; not the core worker |
| Fresh target checks, native parameters and execution | Original CUA / Browser Use engine |
| Verification and completion | Original host callback / upstream judge |

The normalized frame contains no native action dicts, executable locators or host
input buffers. Candidates carry opaque bindings; side selections resolve through
an option-to-binding map, not a projected array ordinal. Groups, widening and page
choices never dispatch a browser action. Candidate IDs retain their identity
through filtering and recursive subpools.

The core supports Choice and independent speculative question heads, following
the [Choice contract](https://docs.typesafe.ai/primitives/choice) and
[fan-out pattern](https://docs.typesafe.ai/patterns/fan-out). Responses to all heads
are structurally checked by the original clients; confidence only gates consumed
answers. Python retains its serialized fallback when a combined request is too
large and its complete-label regrouping when a leaf body is too large.

## Selecting a profile

The integrated sidebar defaults to focused filtering; Python keeps exhaustive routing:

```javascript
// Optional flat presentation; still prepared by the shared core.
const session = createSession(tab, { ...config, filter: false });

// Default layered operation, target and evidence views from the same core.
const session = createSession(tab, {
  ...config, filter: { level: 'focused', autoFallback: true }
});
```

```python
agent = JevAgent(..., decision_profile="python-v1")  # Default exhaustive routing
agent = JevAgent(..., decision_profile="hybrid-v1")  # Shared layered views
```

Python preserves the original full upstream context in either profile. The shared
projection selects evidence and candidate views, but this version does not remove
DOM text embedded in upstream state messages or compress upstream memory. This
avoids parsing page-controlled state tags or dropping application constraints.
Consequently, hybrid mode can improve candidate presentation but is not a claim
of reduced context size or model cost. The sidebar uses its projected AX text as
the actual browser context.

Compatibility units remain explicit: sidebar request size uses UTF-16 code units,
Python uses the existing JSON/code-point accounting. The core can also measure
UTF-8 bytes. Full request budgets remain enforced by clients. Browser time/action
budgets and cancellation remain enforced by the original schedulers; the core
does not own a browser loop or change deadline semantics.

## Runtime and packaging

Python Jev routing now needs Node.js 22+ on PATH. `shared.py` starts a single lazy
worker for the Python process and reuses it across rounds. It serializes requests,
correlates response IDs, bounds IPC input/output to 16 MiB and bounds each core
call to five seconds. Errors are sanitized; a stopped or timed-out worker is
terminated and the existing Jev error handoff applies. A later independent pure
core request may start a new worker; no browser mutation is replayed.

The data worker has no browser driver, network client, provider configuration,
credential loading or HTTP listener. Its methods are a fixed allowlist. Node
modules are package data inside the Python wheel, so installed SDK users do not
need the repository's skill directory. The Python IPC implementation is verified
on POSIX pipes; Windows pipe transport is not validated.

The installation doctor now checks Node and shared-module availability in both
modes. Install the complete checkout for CUA: copying the skill directory alone
would omit the shared modules it imports from `src/`.

## Regression verification

The offline checks cover:

- Existing upstream action schemas, host fallback, input handoffs, stale targets,
  confidence, exact request traces and recursive routing regressions.
- Normalized AX/DOM/Browser Use frames and generated CUA/Python plans against the
  data contract. DOM here is a normalized fixture, not a newly integrated locator
  executor.
- Exhaustive routing across 1000 candidates, operation-branch isolation and the
  final candidate in a 350-candidate Python hybrid task.
- Side filtering across 530 same-name controls, Unicode evidence-page coverage,
  mandatory target/ancestor evidence and explicit omissions.
- A side runner that focuses an operation, selects one of 300 controls, executes
  once and completes only after fresh independent verification.
- Cursor continuation across one-round runner chunks, separate view-transition
  counts, and distinct run/session identities for page-level primitives.
- Worker reuse, sanitized failure, timeout/termination and safe host handoff.

An old synthetic sidebar fixture assigned a newly added result text node the same
AX index as an existing input. Its result indices now use a separate range. A new
regression explicitly checks that ambiguous duplicate indices cause no inference
or execution.

```bash
uv sync --locked
uv run ruff check src tests examples scripts skills
uv run ruff format --check src tests examples scripts skills
uv run pytest -q
node --test tests/*.test.mjs
uv run python scripts/check_shared_core_contracts.py
uv build
```

The suite uses fake provider answers and browser fixtures; it does not spend Jev
credits or establish live-site success. The normalized execution/verification
result schema and proposed reducer are design groundwork; this change migrates
projection and routing, preserving the existing execution/verification machinery.

Recorded on 2026-11-10 in this worktree: **127 Python tests and 76 Node tests
passed**; six contract examples, both installation-doctor modes, Ruff lint/format
and whitespace checks passed. Wheel and source distribution builds succeeded.
An isolated Python process imported the unpacked wheel and successfully called
`prepare` through its packaged worker; all six JavaScript modules were present,
and the source archive included the data contract. This local run used Python
3.14.6 and Node 26.5.0; the CI matrix remains Python 3.11/3.12 with Node 22.
