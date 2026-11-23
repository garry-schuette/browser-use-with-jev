import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const ledger = JSON.parse(await readFile(new URL('../docs/five-round-results.json', import.meta.url), 'utf8'));
assert.equal(ledger.rounds.length, 5);
const sha = async path => createHash('sha256').update(await readFile(new URL(`../${path}`, import.meta.url))).digest('hex');
assert.equal(await sha('examples/five-round-goals-v1.mjs'), ledger.originalSpecificationSHA256);
assert.equal(await sha('examples/five-round-goals.mjs'), ledger.currentSpecificationSHA256);
function check(run, count) {
  assert.equal(run.status, 'complete'); assert.equal(run.cases.length, count);
  assert.equal(new Set(run.cases.map(c => c.id)).size, count);
  for (const c of run.cases) {
    assert.equal(c.expectedStages, 6);
    assert.equal(c.verifiedStages, c.stages.filter(s => s.status === 'verified').length);
    assert.ok(c.verifiedStages >= 0 && c.verifiedStages <= 6);
    assert.equal(c.status === 'verified', c.verifiedStages === 6);
    assert.equal(c.hostActions, 0);
    assert.ok(c.apiRequests >= c.apiResponses);
    assert.equal(c.apiResponses, c.decisions);
  }
  const summary = { tasks: run.cases.filter(c => c.status === 'verified').length,
    stages: run.cases.reduce((n, c) => n + c.verifiedStages, 0),
    requests: run.cases.reduce((n, c) => n + c.apiRequests, 0),
    actions: run.cases.reduce((n, c) => n + c.executedActions, 0) };
  assert.deepEqual(run.summary, summary);
  assert.ok(Object.values(run.sourceHashes).every(hash => /^[a-f0-9]{64}$/.test(hash)));
  return summary;
}
const rounds = ledger.rounds.map((r, i) => { assert.equal(r.round, i + 1); return check(r, 5); });
const supplementary = ledger.supplementaryRuns.map(run => {
  assert.equal(run.countedInFiveRounds, false); return check(run, 1);
});
assert.equal(ledger.rounds[0].cases.at(-1).id, 'hn-discussions-v1');
assert.ok(ledger.rounds.slice(1).every(r => r.cases.at(-1).id === 'hn-discussions-v2'));
console.log(JSON.stringify({ rounds, supplementary }));
