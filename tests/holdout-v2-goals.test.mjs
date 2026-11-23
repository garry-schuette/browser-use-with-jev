import { test } from 'node:test';
import assert from 'node:assert/strict';
import { holdoutV2, nasaStages, ikeaStages } from '../examples/holdout-v2-goals.mjs';
const state = (url, body) => `Browser tab: 1, Title: "Test", URL: ${JSON.stringify(url)}.\n0 AXWebArea Test\n${body}`;

test('second holdout has five new origins and forty fixed stages', () => {
  assert.equal(new Set(holdoutV2.map(t => new URL(t.entry).origin)).size, 5);
  assert.deepEqual(holdoutV2.map(t => t.stages().length), [8, 8, 8, 8, 8]);
});

test('planet names in global navigation cannot prove the requested planet page is open', () => {
  const verify = nasaStages()[1].verify;
  const body = '  1 heading Mercury, Value: 1\n  2 text Smallest and closest planet';
  assert.equal(verify(state('https://science.nasa.gov/solar-system/', body)).accepted, false);
  assert.equal(verify(state('https://science.nasa.gov/mercury/', body)).accepted, true);
});

test('retail identity binds to the observed product URL rather than a title somewhere on the page', () => {
  const stages = ikeaStages();
  stages[0].task(state('https://www.ikea.com/us/en/', '  1 link Description: BILLY Bookcase blue, URL: /us/en/p/observed-blue-123/'));
  const body = '  1 heading BILLY Bookcase, Value: 1\n  2 text blue $69';
  assert.equal(stages[0].verify(state('https://www.ikea.com/us/en/', body)).accepted, false);
  assert.equal(stages[0].verify(state('https://www.ikea.com/us/en/p/observed-blue-123/', body)).accepted, true);
  assert.equal(stages[1].verify(state('https://www.ikea.com/us/en/p/observed-blue-123/', body)).accepted, false);
});
