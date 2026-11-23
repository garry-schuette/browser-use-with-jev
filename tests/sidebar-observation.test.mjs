import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createObservationFallback, domObservation } from '../skills/browser-use-with-jev/sidebar-observation.mjs';
import { parseAXState } from '../skills/browser-use-with-jev/sidebar-filter.mjs';
import { discoverActions } from '../skills/browser-use-with-jev/sidebar.mjs';

const snapshot = `- heading "Article" [level=1]
- 'row "Topic: an author''s question"':
  - 'link "Topic: an author''s question"':
    - /url: item?id=12
  - paragraph: Actual observed text
  - link "reply":
    - /url: reply?id=13
  - textbox "Search"
  - button "Send"`;
const page = { id: '4', url: 'https://example.org/article', title: 'Article' };

test('DOM scalar/role conversion preserves evidence and exposes no executable native targets', () => {
  const state = domObservation(snapshot, page);
  assert.match(state, /heading Article, Value: 1/);
  assert.match(state, /Topic: an author's question/);
  assert.match(state, /Actual observed text/);
  assert.ok(parseAXState(state).some(node => node.role === 'link' && node.name === 'reply' && node.disabled));
  assert.deepEqual(discoverActions(state, { click: true, input: true }), []);
  assert.throws(() => domObservation('', page), /Invalid DOM/);
});

test('unnamed unavailable links with adjacent URL metadata never become action names', () => {
  for (const flags of ['unavailable', 'disabled', 'unavailable, selected']) {
    const legacy = `Browser tab: 4, Title: "Article", URL: "https://example.org/".\n0 AXWebArea Article\n  1 link (${flags}), URL: /object`;
    const node = parseAXState(legacy).find(n => n.index === 1);
    assert.equal(node.disabled, true); assert.equal(node.name, '');
    assert.deepEqual(discoverActions(legacy, { click: true }), []);
  }
  const projected = domObservation('- link:\n  - /url: /object\n- link "Named":\n  - /url: /object', page, new Set([2]));
  assert.deepEqual(discoverActions(projected, { click: true }).map(a => a.name), ['Named']);
});

test('availability fallback is read-only, bounded to the same tab, and returns to native after navigation', async () => {
  let url = page.url, reads = 0, backs = 0;
  const native = { id: '4', async getAXState() { reads++; if (url === page.url) throw new Error('unreachable'); return 'Browser tab: 4, Title: "Home", URL: "https://example.org/".\n0 AXWebArea Home'; },
    async click() { throw new Error('must not dispatch'); }, async back() { backs++; url = 'https://example.org/'; } };
  const dom = { id: '4', async url() { return url; }, async title() { return 'Article'; }, playwright: { async domSnapshot() { return snapshot; } } };
  const tab = createObservationFallback(native, dom);
  assert.match(await tab.getAXState(), /read-only DOM/);
  await assert.rejects(tab.click(1), /cannot execute/);
  await tab.getAXState(); assert.equal(reads, 1);
  await tab.back(); assert.equal(backs, 1);
  assert.doesNotMatch(await tab.getAXState(), /read-only DOM/);
  assert.equal(tab.observationMetrics().mode, 'native');
  assert.equal(tab.observationMetrics().domObservations, 2);
  assert.throws(() => createObservationFallback(native, { ...dom, id: '5' }), /same tab/);
});

test('a permission or user interruption error never triggers a fallback', async () => {
  for (const message of ['permission denied', 'user took control', 'browser disconnected']) {
    let snapshots = 0;
    const tab = createObservationFallback({ id: '4', async getAXState() { throw new Error(message); } },
      { id: '4', playwright: { async domSnapshot() { snapshots++; } } });
    await assert.rejects(tab.getAXState(), new RegExp(message));
    assert.equal(snapshots, 0);
  }
});
