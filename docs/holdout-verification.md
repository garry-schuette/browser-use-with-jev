# Five-task holdout v1 (2026-11-10)

The frozen sidebar implementation did **not** complete any of these five new
tasks: **0/5 complete tasks, 5/39 planned stages verified**. The five cases were
selected before Jev execution and none was replaced after failure. This result
limits what the earlier five-site development trials establish.

The reusable [task specifications](../examples/holdout-site-goals.mjs) contain
all goals, public entry URLs, host-provided input literals and independent fresh
acceptance predicates. [Machine-readable results](holdout-v1-results.json)
record exact source/spec hashes, stage outcomes, metrics and attribution.

## Fixed protocol

Entry-page UI was inspected to define controls and acceptance conditions before
freezing the specifications. This was not a completely blind task-design test.
No measured Jev decisions occurred before the freeze. No filter, parser,
executor, goal or verifier was changed afterward. The frozen filter hash remains
`1d9c7b5e7188656a5f17e758f8fc1eb3d8c5315c01166fb0ff1e495813459813`.

All cases used the existing, explicitly selected DOM locator backend with
`focused` filtering, automatic balanced/full expansion, confidence 0.65,
predicate stability and two bounded retries of an unchanged rejected verifier.
Tasks stopped on their first returned failure or handoff. No host UI recovery,
native-backend fallback or replacement case was used. Plans were split into
windows of up to four stages, each sharing a 45-second budget; these are not
full-task latency measurements. Setup navigation, one synthetic connectivity
probe and read-only diagnostics are separate from task actions/requests.

## Observed results

| Task | Verified / planned stages | API requests / valid responses | Browser actions | Stop |
| --- | ---: | ---: | ---: | --- |
| [Open Library](https://openlibrary.org/): search Pride and Prejudice, follow author/subject, then a second title | 0/8 | 0/0 | 0 | Entry certificate error |
| [Gutenberg](https://www.gutenberg.org/): search Frankenstein, inspect author, read HTML and a chapter | 1/8 | 9/9 | 3 | Book detail returned HTTP 504; low confidence |
| [PyPI](https://pypi.org/project/requests/): inspect requests, history, older release, files and maintainer | 1/7 | 5/5 | 0 | Release history tab requires HOST |
| [GOV.UK](https://www.gov.uk/): reject optional cookies, inspect passport renewal, fees and urgent service information | 2/8 | 11/11 | 2 | Renewal destination not reached; verification rejected |
| [Met collection](https://www.metmuseum.org/art/collection): Van Gogh results, two artworks and a Monet cross-check | 1/8 | 5/5 | 1 | Invalid unnamed-link candidate rejected by executor |
| Total | 5/39 | 30/30 | 6 | 0 complete tasks |

No task was accepted on the strength of VERIFY alone. GOV.UK's three rejected
verdicts include its two configured retries; all required the same renewal page.
The remaining 34 stages were not passed and generally were not attempted after
the stop. Zero recorded host actions during measurement means there was no host
recovery; it does not make the stopped tasks autonomous successes.

## What failed

**Open Library — browser trust.** The entry navigation produced
`net::ERR_CERT_COMMON_NAME_INVALID`; the final page was the browser's privacy
warning. No Jev request was sent and the warning was not bypassed. This case
remains in the five-task denominator, but supplies no evidence about filtering.

**Gutenberg — upstream availability.** Jev entered the supplied title, submitted
the search and opened the matching book. A fresh full observation of
`https://www.gutenberg.org/ebooks/84` contained `504 Gateway Time-out` rather
than a bibliography. The final proposed Back action had confidence 0.55 and did
not execute. The task was not silently retried against a different edition.

**PyPI — execution coverage.** The project overview passed. The current DOM
backend supports named links/buttons/text inputs, but not tab controls. Release
history was observed as an unavailable tab at every filter level; Jev returned
HOST. Widening cannot make an unsupported executor operation supported. This
does not establish that native AX would fail; native fallback was outside this
fixed evaluation.

**GOV.UK — task navigation and premature completion.** The cookie choice and
passport overview passed. The observed overview had no direct `Renew an adult
passport` link; it covered applying, renewing, replacing and updating together.
Jev requested VERIFY three times without reaching the specified renewal URL,
and every verdict was rejected. This is a task-contract/navigation limitation
plus premature completion behavior. We did not establish that the specified
renewal URL is unavailable; the record only proves it was not reached. The test
specification was kept unchanged rather than redirecting its verifier to the
page already open. No application was started and no personal data was entered.

**Met — observation/executor contract bug.** An initial automatic checkpoint
cleared without interaction before measurement. The Van Gogh search stage then
passed. The result card contained both an unnamed image link and the correctly
named `Wheat Field with Cypresses` link. The unnamed link was serialized as:

```text
86 link (unavailable), URL: /zh/art/collection/search/436535
```

The AX-shaped parser treated `(unavailable)` as a name and `disabled:false`,
because its role-flag grammar does not accept the immediately adjacent comma
for an unnamed node. Discovery consequently offered a bogus clickable target.
The named target also remained in the offered action list: filtering had not
removed it. Jev selected the bogus target at 0.86 confidence, and the DOM adapter
rejected the index before dispatch. The page remained on search results.
The same misparse was reproduced offline with a minimal unnamed link; no
implementation fix was applied during this evaluation.

## Follow-up and scope

The clearest implementation follow-ups are the unavailable/unnamed-node format
contract and DOM tab support. GOV.UK needs a reviewed task contract and better
handling of unmet goals before VERIFY. Certificate/HTTP failures should remain
separate environment outcomes with an explicit retry policy in a future version.
These findings are not evidence for adding website rules to the filter.

The 30 valid API responses measure transport/schema success, not browser success.
All decisions used the configured TypeSafe provider, served as `jev-1.14.0`.
The worker processed 31 requests including the separate synthetic probe, was
stopped, and its process exit was confirmed. Credentials and full private traces
remain outside Git. Private logs use fresh paths and mode 0600.

The new specification tests and existing suite passed: **134 Node tests**. The
sidebar doctor and diff whitespace check also passed. Passing offline tests did
not cover the newly observed unnamed-link formatting case, which is documented
above as a remaining bug. This change adds the test set and findings only.

See the [subsequent implementation fixes, regression and new holdout](site-suite-v2-verification.md).
The unavailable-node and tab defects were addressed later; this historical v1
result and its frozen task contracts have not been rewritten.
