import { test } from 'node:test';
import assert from 'node:assert/strict';
import { regressionCatalog, fiveRoundRegression, regressionResultFiles } from '../examples/site-regression-catalog.mjs';
import { fiveRoundGoals } from '../examples/five-round-goals.mjs';
import { auditSiteResults } from '../scripts/check_site_regression_results.mjs';

test('evaluated holdouts are promoted without dropping original contracts or erasing review flags', () => {
  assert.equal(regressionCatalog.length, 29);
  assert.equal(new Set(regressionCatalog.map(t => t.id)).size, 29);
  assert.equal(regressionCatalog.filter(t => t.originSet === 'holdout-v2').length, 5);
  for (const id of ['govuk-v1', 'pypi-v1', 'met-v1', 'nasa-h2', 'ikea-h2'])
    assert.equal(regressionCatalog.find(t => t.id === id).specification, 'review-required');
  assert.equal(regressionCatalog.find(t => t.id === 'govuk-v2').stages().length, 8);
  assert.equal(regressionCatalog.find(t => t.id === 'pypi-v2').stages().length, 7);
});

test('the five evaluated current workflows are runnable regression cases with their original capabilities', () => {
  assert.deepEqual(fiveRoundRegression.map(t => t.id), [
    'python-paths-v2', 'mdn-promises-v1', 'gutenberg-austen-v1', 'wai-images-v1', 'hn-discussions-v2',
  ]);
  for (const task of fiveRoundGoals) {
    const registered = regressionCatalog.find(t => t.id === task.id);
    assert.equal(registered.stages, task.stages); assert.equal(registered.entry, task.entry);
    assert.deepEqual(registered.domOptions, task.domOptions);
    assert.equal(registered.stages().length, 6); assert.equal(registered.backend, 'dom-locators');
    assert.equal(registered.specification, undefined);
  }
  assert.ok(regressionResultFiles.includes('docs/five-round-results.json'));
  for (const [id, replacement] of [['python-paths-v1', 'python-paths-v2'], ['hn-discussions-v1', 'hn-discussions-v2']]) {
    const historical = regressionCatalog.find(t => t.id === id);
    assert.equal(historical.specification, 'review-required'); assert.equal(historical.supersededBy, replacement);
    assert.ok(historical.reviewReason);
  }
});

test('historical ledgers reconcile against immutable contracts and cannot turn a partial run into a pass', async () => {
  const audit = await auditSiteResults();
  assert.equal(audit.regressionContracts, 29); assert.equal(audit.holdoutTasks, 5);
  assert.equal(audit.checkedCases, 58);
  assert.equal(audit.fiveRoundRuns, 5); assert.equal(audit.fiveRoundCases, 27);
});
