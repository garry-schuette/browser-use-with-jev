import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { regression, govInformationV2 } from '../examples/site-regression.mjs';
import { suiteProtocol } from '../examples/site-suite.mjs';

test('all ten original live tasks stay registered; reviewed GOV.UK is a separate contract', () => {
  assert.equal(regression.length, 12); assert.equal(new Set(regression.map(t => t.id)).size, 12);
  assert.deepEqual(regression.map(t => t.stages().length), [11, 7, 7, 8, 13, 8, 8, 7, 8, 8, 8, 7]);
  const old = regression.find(t => t.id === 'govuk-v1');
  assert.equal(old.specification, 'review-required'); assert.equal(old.supersededBy, 'govuk-v2');
  assert.match(old.stages()[2].task.goal, /Renew an adult passport/);
  assert.equal(suiteProtocol.environment.maxRetries, 2); assert.equal(suiteProtocol.completionGuard, true);
});

test('original holdout task file is byte-identical to its historical result manifest', async () => {
  const baseline = JSON.parse(await readFile(new URL('../docs/holdout-v1-results.json', import.meta.url), 'utf8'));
  const source = await readFile(new URL('../examples/holdout-site-goals.mjs', import.meta.url));
  assert.equal(createHash('sha256').update(source).digest('hex'), baseline.sourceHashes['examples/holdout-site-goals.mjs']);
});

test('reviewed GOV.UK accepts public renewal overview but cannot accept it as a fee page', () => {
  const page = 'Browser tab: 1, Title: "Apply", URL: "https://www.gov.uk/apply-renew-passport".\n0 AXWebArea Apply\n  1 heading Apply online for a UK passport, Value: 1\n  2 text apply for, renew, replace or update your passport';
  const stages = govInformationV2();
  assert.equal(stages[1].verify(page).accepted, true); assert.equal(stages[2].verify(page).accepted, false);
});
