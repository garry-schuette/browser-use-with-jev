// Offline ledger audit only: no browser, network, credentials or model calls.
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { regressionCatalog } from '../examples/site-regression-catalog.mjs';

export async function auditSiteResults() {
  const root = new URL('../', import.meta.url);
  const read = async path => JSON.parse(await readFile(new URL(path, root), 'utf8'));
  const historical = await read('docs/holdout-v1-results.json');
  const regression = await read('docs/regression-v2-results.json');
  const holdout = await read('docs/holdout-v2-results.json');
  const latest = await read('docs/holdout-v3-results.json');
  const automated = await read('docs/automated-regression-smoke-results.json');
  const fiveRound = await read('docs/five-round-results.json');
  const contracts = new Map(regressionCatalog.map(t => [t.id, t.stages().length]));
  assert.equal(contracts.size, regressionCatalog.length);
  let checkedCases = 0;
  function check(id, item) {
    const planned = item.expectedStages ?? item.plannedStages;
    const passed = item.verifiedStages;
    assert.equal(planned, contracts.get(id), `stage count changed: ${id}`);
    assert.ok(Number.isInteger(passed) && passed >= 0 && passed <= planned);
    if (item.status === 'verified') assert.equal(passed, planned, `partial success: ${id}`);
    if (item.metrics) {
      assert.equal(passed, item.metrics.verificationAccepted);
      assert.ok(item.metrics.apiResponses <= item.metrics.apiRequests);
      assert.ok(item.metrics.executedActions >= 0);
    }
    if (item.stages) {
      assert.equal(passed, item.stages.filter(stage => stage.status === 'verified').length);
      assert.equal(passed, item.verificationAccepted);
      assert.ok(item.apiResponses <= item.apiRequests);
      assert.ok(item.executedActions >= 0);
    }
    checkedCases++;
  }
  for (const [id, item] of Object.entries(historical.cases)) check(`${id}-v1`, item);
  for (const run of regression.runs) for (const [id, item] of Object.entries(run.cases)) check(id, item);
  for (const [id, item] of Object.entries(holdout.cases)) check(id, item);
  for (const [id, item] of Object.entries(automated.cases)) check(id, item);
  for (const [id, item] of Object.entries(latest.cases)) check(id, item);
  for (const run of [...fiveRound.rounds, ...fiveRound.supplementaryRuns])
    for (const item of run.cases) check(item.id, item);
  for (const [manifest, path] of [[historical, 'examples/holdout-site-goals.mjs'], [holdout, 'examples/holdout-v2-goals.mjs'], [latest, 'examples/holdout-v3-goals.mjs']]) {
    const source = await readFile(new URL(path, root));
    assert.equal(createHash('sha256').update(source).digest('hex'), manifest.sourceHashes[path], `historical contract edited: ${path}`);
  }
  for (const record of [holdout, latest]) {
    const cases = Object.values(record.cases);
    assert.equal(cases.length, record.summary.totalTasks);
    assert.equal(cases.filter(c => c.status === 'verified').length, record.summary.fullyVerifiedTasks);
    assert.equal(cases.reduce((sum, c) => sum + c.verifiedStages, 0), record.summary.verifiedStages);
    assert.equal(cases.reduce((sum, c) => sum + c.expectedStages, 0), record.summary.plannedStages);
    assert.equal(cases.reduce((sum, c) => sum + (c.metrics?.apiRequests ?? 0), 0), record.summary.apiRequests);
  }
  for (const [path, expected] of [
    ['examples/five-round-goals-v1.mjs', fiveRound.originalSpecificationSHA256],
    ['examples/five-round-goals.mjs', fiveRound.currentSpecificationSHA256],
  ]) {
    const source = await readFile(new URL(path, root));
    assert.equal(createHash('sha256').update(source).digest('hex'), expected, `evaluated contract edited: ${path}`);
  }
  return { regressionContracts: contracts.size, checkedCases, holdoutTasks: Object.keys(latest.cases).length,
    fullyVerifiedHoldoutTasks: latest.summary.fullyVerifiedTasks, verifiedHoldoutStages: latest.summary.verifiedStages,
    fiveRoundRuns: fiveRound.rounds.length, fiveRoundCases: [...fiveRound.rounds, ...fiveRound.supplementaryRuns].reduce((sum, run) => sum + run.cases.length, 0) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(JSON.stringify(await auditSiteResults()));
