import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fiveRoundGoals, pythonStages, gutenbergStages, hnStages, mdnStages } from '../examples/five-round-goals.mjs';
const state = (url, body, title = 'Page') => `Browser tab: 1, Title: "${title}", URL: "${url}".\n0 AXWebArea ${title}\n${body}`;

test('the five public workflows retain six independently verified ordered stages each', () => {
  assert.equal(fiveRoundGoals.length, 5);
  assert.equal(new Set(fiveRoundGoals.map(d => new URL(d.entry).origin)).size, 5);
  for (const d of fiveRoundGoals) {
    const stages = d.stages(); assert.equal(stages.length, 6);
    assert.equal(new Set(stages.map(s => s.id)).size, 6);
    for (const s of stages) assert.equal(s.verify(state(d.entry, '  1 heading Unrelated')).accepted, false);
  }
});

test('Python binds the authorized query to every observed available duplicate identity', () => {
  const task = pythonStages()[0].task(state('https://docs.python.org/3/',
    '  1 search text field Quick search\n  2 search text field Quick search\n  3 search text field (unavailable) Quick search'));
  assert.deepEqual(task.controls.map(c => [c.target.index, c.value]), [[1, 'pathlib'], [2, 'pathlib']]);
});

test('actual first-chapter labels derive an observed anchor; other chapters cannot satisfy it', () => {
  const stage = gutenbergStages()[5], url = 'https://www.gutenberg.org/ebooks/1342.html.images';
  const body = '  1 heading Pride and Prejudice\n  2 text CHAPTER I\n  3 link Description: Chapter: I.,, URL: #first';
  stage.task(state(url, body));
  assert.equal(stage.verify(state(`${url}#first`, body)).accepted, true);
  assert.equal(stage.verify(state(`${url}#other`, body)).accepted, false);
});

test('HN second-page contract uses section identity and actual ranked threads, not a title prefix', () => {
  const stages = hnStages(), url = 'https://news.ycombinator.com/ask?p=2';
  const body = '  1 link Description: Community meeting, URL: item?id=123\n  2 link Description: 3 comments, URL: item?id=123';
  const listing = state(url, body, 'Ask | Hacker News');
  assert.equal(stages[3].verify(listing).accepted, true);
  const task = stages[4].task(listing); assert.match(task.goal, /Community meeting/);
  const thread = '  1 text Community meeting\n  2 link Description: reply';
  assert.equal(stages[4].verify(state('https://news.ycombinator.com/item?id=123', thread)).accepted, true);
  assert.equal(stages[4].verify(state('https://news.ycombinator.com/item?id=999', thread)).accepted, false);
});

test('Promise.all acceptance rejects a similarly named reference', () => {
  const check = mdnStages()[0].verify;
  assert.equal(check(state('https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Promise/allSettled',
    '  1 heading Promise.all(), Value: 1\n  2 heading Return value')).accepted, false);
});

test('reviewed path-like glossary requires the actual term definition, not words elsewhere on the page', () => {
  const check = pythonStages()[4].verify, url = 'https://docs.python.org/3/glossary.html#term-path-like-object';
  const definition = '  1 term path-like object\n  2 definition\n    3 text str bytes os.PathLike os.fspath()';
  assert.equal(check(state(url, definition)).accepted, true);
  assert.equal(check(state(url, '  1 text str bytes os.PathLike os.fspath()\n  2 term path-like object\n  3 definition\n    4 text unrelated')).accepted, false);
});
