import { test } from 'node:test';
import assert from 'node:assert/strict';
import { holdoutV3, waiStages, libraryStages } from '../examples/holdout-v3-goals.mjs';
const state = (path, body) => `Browser tab: 1, Title: "Test", URL: "https://example.org${path}".\n0 AXWebArea Test\n${body}`;

test('third holdout has five distinct origins and forty fixed stages', () => {
  assert.equal(new Set(holdoutV3.map(d => new URL(d.entry).origin)).size, 5);
  assert.deepEqual(holdoutV3.map(d => d.stages().length), [8, 8, 8, 8, 8]);
});

test('observed tutorial destinations accept actual paths without inventing a route', () => {
  const stages = waiStages();
  stages[0].task(state('/tutorials/', '  1 link Description: Forms, URL: /actual-current-forms/'));
  const good = state('/actual-current-forms/', '  1 heading Forms Tutorial, Value: 1\n  2 text Input labels and controls');
  assert.equal(stages[0].verify(good).accepted, true);
  assert.equal(stages[2].verify(good).accepted, true);
  assert.equal(stages[0].verify(state('/search/', '  1 heading Search results, Value: 1\n  2 text Forms tutorial input labels')).accepted, false);
});

test('catalogue item identity must come from the current observed result list', () => {
  const stages = libraryStages();
  stages[1].task(state('/search/?q=Brooklyn+Bridge', '  1 link Description: Brooklyn Bridge, URL: /item/observed/'));
  const body = '  1 heading Brooklyn Bridge, Value: 1\n  2 text About this Item, Title, Rights';
  assert.equal(stages[1].verify(state('/item/observed/', body)).accepted, true);
  assert.equal(stages[1].verify(state('/item/unobserved/', body)).accepted, false);
  assert.equal(stages[1].verify(state('/search/?q=Brooklyn+Bridge', body)).accepted, false);
});
