import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDOMTab } from '../skills/browser-use-with-jev/sidebar-dom.mjs';
import { parseAXState } from '../skills/browser-use-with-jev/sidebar-filter.mjs';
import { discoverActions } from '../skills/browser-use-with-jev/sidebar.mjs';

test('an unsupported DOM parent does not disable its independently executable descendant link', async () => {
  const tab = createDOMTab({ id: '1', async url() { return 'https://example.org/'; }, async title() { return 'Search'; },
    playwright: { getByRole() {}, async domSnapshot() { return '- listbox "Results":\n  - option "Result" [selected]:\n    - link "Result":\n      - /url: /result'; } } });
  const state = await tab.getAXState(), nodes = parseAXState(state);
  assert.equal(nodes.find(n => n.role === 'option').disabled, true);
  assert.equal(nodes.find(n => n.role === 'link').disabled, false);
  assert.equal(discoverActions(state, { click: true }).length, 1);
});

test('real disabled ancestors continue to block every descendant, including supported links', async () => {
  const tab = createDOMTab({ id: '1', async url() { return 'https://example.org/'; }, async title() { return 'Search'; },
    playwright: { getByRole() {}, async domSnapshot() { return '- group [disabled]:\n  - option "Result":\n    - link "Result":\n      - /url: /result'; } } });
  assert.equal(discoverActions(await tab.getAXState(), { click: true }).length, 0);
});

test('duplicate submit descriptions distinguish their actual form field state without exposing literal input', () => {
  const state = '0 AXWebArea Test\n  1 search\n    2 text field Query, Value: private literal\n    3 button Go\n  4 search\n    5 text field Query\n    6 button Go';
  const actions = discoverActions(state, { click: true, disambiguate: true });
  assert.equal(actions.length, 2);
  assert.match(actions[0].description, /search node 1; fields: Query \(filled\)/);
  assert.match(actions[1].description, /search node 4; fields: Query \(empty\)/);
  assert.ok(actions.every(a => !a.description.includes('private literal')));
});
