import { test } from 'node:test';
import assert from 'node:assert/strict';
import { holdout, protocol, pageURL, gutenbergStages, metStages, pypiStages } from '../examples/holdout-site-goals.mjs';

const state = (url, body) => `Browser tab: 1, Title: "Test", URL: ${JSON.stringify(url)}.\n0 AXWebArea Test\n${body}`;

test('holdout specification has five distinct public origins, fixed stages and unchanged filter threshold', () => {
  assert.equal(new Set(holdout.map(t => new URL(t.entry).origin)).size, 5);
  assert.deepEqual(holdout.map(t => t.stages().length), [8, 8, 7, 8, 8]);
  assert.equal(protocol.minConfidence, 0.65); assert.equal(protocol.algorithmChangesAllowed, false);
  assert.equal(protocol.stopOnFirstHandoff, true);
  for (const item of holdout) for (const stage of item.stages()) {
    assert.ok(stage.id); assert.equal(typeof stage.verify, 'function');
  }
});

test('a book title on search or bibliography is not proof of opening the reading text', () => {
  const verify = gutenbergStages()[4].verify;
  const body = '  1 heading Frankenstein, Value: 1\n  2 text Shelley, English';
  assert.equal(verify(state('https://www.gutenberg.org/ebooks/84', body)).accepted, false);
  assert.equal(verify(state('https://www.gutenberg.org/cache/epub/84/pg84-images.html', body)).accepted, true);
  assert.throws(() => pageURL('unavailable'), /Missing fresh/);
});

test('Met result pages and wrong author/year cannot pass the object-page verifier', () => {
  const verify = metStages()[1].verify;
  const body = '  1 heading Wheat Field with Cypresses, Value: 1\n  2 text Vincent van Gogh, 1889';
  assert.equal(verify(state('https://www.metmuseum.org/art/collection/search?q=van+gogh', body)).accepted, false);
  assert.equal(verify(state('https://www.metmuseum.org/art/collection/search/123', body.replace('1889', '1900'))).accepted, false);
  assert.equal(verify(state('https://www.metmuseum.org/art/collection/search/123', body)).accepted, true);
});

test('PyPI release history needs actual version-specific links and cannot accept a tab label alone', () => {
  const verify = pypiStages()[1].verify;
  const body = '  1 tab Release history';
  assert.equal(verify(state('https://pypi.org/project/requests/', body)).accepted, false);
  const links = '\n  2 link Description: 2.0.0, URL: /project/requests/2.0.0/\n  3 link Description: 1.0.0, URL: /project/requests/1.0.0/';
  assert.equal(verify(state('https://pypi.org/project/requests/', body + links)).accepted, true);
});
