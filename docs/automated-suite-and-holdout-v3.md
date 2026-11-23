# Automated regression and holdout v3 (2026-11-10)

The live suite now automatically prepares cases, advances verified stages,
captures logs/screenshots and continues to the next case after a returned failure.
The new five-task run completed **1/5 tasks and 8/40 stages**. WAI passed all eight
stages. Three tasks were environment-blocked; Smithsonian stopped before its first
stage was accepted. No failed case was replaced or accepted with weaker criteria.

## Two automation layers

Offline CI runs all Node/Python tests without browser access or real credentials.
The ledger audit checks immutable task specifications, stage counts and partial
outcomes. Run locally with:

```bash
node --test tests/*.test.mjs
node scripts/check_site_regression_results.mjs
```

Live automation is [site-suite-runner.mjs](../examples/site-suite-runner.mjs).
It requires an active CUA session and the saved Jev provider configuration. It
does not launch a hidden browser, drive browser APIs from a shell, or run browser
work after a CUA call returns. Ordinary headless CI cannot supply this CUA session.

After CUA initialization, import the helper inside CUA and supply an authorized
tab-opening callback. For example, with the selected browser already bound:

```js
var runner = await batch.createSuiteRunner({
  definitions: catalogue.regressionCatalog,
  config: {...jevConfig, transport},
  artifactDir: '/private/tmp/a-fresh-private-run-directory',
  sourceHashes,
  openTab: async definition => {
    var domTab = await browser.tabs.new();
    await domTab.goto(definition.entry);
    return {domTab, nativeTab: definition.backend === 'native'
      ? await cua.getTab(domTab.id, {browser:browser.browserId}) : undefined};
  }
});
nodeRepl.write(await runner.wait({timeoutMs:45000}));
```

Repeat only the last `wait` call while its status is `running`. Each checkpoint
prepares one case or runs one bounded stage batch; setup does not consume its
task batch budget. No host action selection is needed between checkpoints.
`complete` means all selected cases were processed, not that all passed.
Cancellation/user interruption stops later case openings. Unexpected runner
errors cannot silently restart a partially executed case.

The fresh artifact directory must not exist. Checkpoints and final records use
0600 files and refuse overwrite. `skipReviewRequired:true` is the default:
invalid historical contracts appear as `skipped_spec_review`, never passed.
Set it false only when deliberately reproducing those unchanged contracts.

## Live old-regression smoke demonstration

This was a limited demonstration, **not a full rerun of the catalogue**:

| Selected contract | Result |
| --- | --- |
| GOV.UK v1 | Explicitly skipped for specification review |
| Gutenberg v1 | 8/8, complete |
| GOV.UK v2 | 4/8, stopped after a click produced no observed change within the passive settling budget |

The runner switched cases and saved terminal outcomes automatically. Its 35
valid task dispatches are separate from the new holdout's 35. The GOV.UK failure
was retained instead of retrying clicks until a green result appeared.
[Smoke ledger](automated-regression-smoke-results.json).

## Five new tasks

Entry pages were inspected before freezing specifications and implementation.
Generic Human Verification labels observed during preflight were added to the
availability classifier before the freeze. The measured run then used fixed
code/goals/verifiers, confidence 0.65, the DOM backend and the existing layered
filter/recovery policy. Thus this was fixed execution, not blind task design.

| Task | Verified / planned | Jev requests | Stop |
| --- | ---: | ---: | --- |
| Wikivoyage Kyoto/Nara/Osaka/Japan guide navigation | 0/8 | 0 | Initial navigation timed out; the subsequent browser error document was blocked by Browser Use URL policy |
| Library of Congress bridge catalogue searches | 0/8 | 3 | Search input and submit executed; results navigation hit a security checkpoint |
| Smithsonian Apollo/ocean content searches | 0/8 | 11 | Search expanded, but no executable input candidate appeared; model clicked Search, waited and stopped at low confidence |
| USGS water-cycle topic references | 0/8 | 0 | Human verification at entry |
| W3C WAI Forms Tutorial cross-references | 8/8 | 21 | Complete: labels, instructions, input validation, notifications and return navigation |

The WAI task used observed link destinations and semantic page identity rather
than presumed routes or modal layouts. This avoids the demonstrated NASA/IKEA
contract mistakes, but one pass does not establish broad reliability.

The Smithsonian query was not entered. The task built its supplied input
controls while Search was collapsed; no executable input was in the subsequent
recorded full-level candidate choices. This identifies a discovery/dynamic input
binding and task-phasing gap, not a successful search. Its final postmortem title
was a verification waiting page, adding availability uncertainty; the measured
outcome remains `low_confidence`. This contract is flagged for review.

Wikivoyage's already observed policy failure was passed to the runner as an
entry failure; it was not navigated around. No challenge was solved or warning
bypassed. None of the remaining 32 stages is counted as passed. Opaque challenge
query values are removed from the public ledger; full observations remain private.

[New task specifications](../examples/holdout-v3-goals.mjs) ·
[Sanitized result ledger](holdout-v3-results.json).

## Regression maintenance and verification

The evaluated tasks have been promoted into the regression catalogue, which now
contains **22 versioned contracts**. Old specifications/results are unchanged;
an evaluated case is no longer a fresh holdout. The audit reconciles 31 historical
case records. Review flags and skipped cases remain explicit.

The source/spec hashes were unchanged throughout measured execution. Subsequent
catalogue promotion and result-audit updates do not alter that frozen snapshot.
Raw artifacts remain outside Git. The API worker processed 71 requests: 35 new
task requests, 35 old smoke requests and one synthetic connectivity probe. It was
stopped and its process exit confirmed. No performance/speedup claim is made.

Final validation passed: 174 Node tests, 83 Python tests, Ruff lint/format,
whitespace validation and source/wheel builds. Historical outcome audits passed;
the new cases were promoted only after the measured run completed.
