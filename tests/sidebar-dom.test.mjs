import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDOMTab } from '../skills/browser-use-with-jev/sidebar-dom.mjs';
import { parseAXState } from '../skills/browser-use-with-jev/sidebar-filter.mjs';

function fixture() {
  let snapshot = '- link "Details":\n  - /url: /details\n- textbox "Search": hello';
  const calls = [];
  const locator = { async count() { return 1; }, async isEnabled() { return true; },
    async getAttribute() { return '/details'; }, async click() { calls.push('click'); },
    async fill(value) { calls.push(value); snapshot = snapshot.replace('hello', value); },
    async press(value) { calls.push(value); } };
  const tab = createDOMTab({ id: '1', async url() { return 'https://example.org/'; },
    async title() { return 'Example'; }, playwright: { async domSnapshot() { return snapshot; },
      getByRole(role, options) { assert.ok(options.exact); calls.push([role, options.name]); return locator; } } });
  return { tab, calls, set: value => { snapshot = value; } };
}

test('opted-in duplicate inputs preserve the selected ordinal through fill and one-shot Enter', async () => {
  const values = ['', ''], calls = []; let reverse = false, count = 2;
  const snapshot = () => (reverse ? ['Footer', 'Header'] : ['Header', 'Footer']).slice(0, count).map((name, i) =>
    `- navigation "${name}":\n  - searchbox "Search": ${values[i]}`).join('\n');
  const candidates = { async count() { return count; }, nth(i) { return { async isEnabled() { return true; },
    async fill(value) { values[i] = value; calls.push(['fill', i]); }, async press() { calls.push(['enter', i]); } }; } };
  const tab = createDOMTab({ id: '1', async url() { return 'https://example.org/'; }, async title() { return 'Page'; },
    playwright: { async domSnapshot() { return snapshot(); }, getByRole() { return candidates; } } }, { duplicateInputs: true });
  const state = await tab.getAXState(); const inputs = parseAXState(state).filter(n => n.role === 'textfield');
  assert.ok(inputs.every(n => !n.disabled));
  await tab.setValue(inputs[1].index, 'query'); await tab.getAXState(); await tab.pressKey('Return');
  assert.deepEqual(calls, [['fill', 1], ['enter', 1]]);
  await assert.rejects(tab.pressKey('Return'), /last observed input/);
  await tab.getAXState(); reverse = true;
  await assert.rejects(tab.setValue(inputs[1].index, 'other'), /changed/);
  reverse = false; await tab.getAXState(); count = 1;
  await assert.rejects(tab.setValue(inputs[1].index, 'other'), /changed/);
  assert.equal(calls.length, 2);
});

test('Enter on duplicate inputs rejects a sibling value change after fill', async () => {
  const values = ['', '']; let presses = 0;
  const candidates = { async count() { return 2; }, nth(i) { return { async isEnabled() { return true; },
    async fill(value) { values[i] = value; }, async press() { presses++; } }; } };
  const tab = createDOMTab({ id: '1', async url() { return 'https://example.org/'; }, async title() { return 'Page'; },
    playwright: { async domSnapshot() { return values.map(v => `- textbox "Search": ${v}`).join('\n'); }, getByRole() { return candidates; } } }, { duplicateInputs: true });
  await tab.getAXState(); await tab.setValue(2, 'query'); values[0] = 'changed';
  await assert.rejects(tab.pressKey('Return'), /changed/); assert.equal(presses, 0);
});

test('live active-input text children supply the actual value for one-shot Enter', async () => {
  let value = '', presses = 0;
  const tab = createDOMTab({ id: '1', async url() { return 'https://example.org/'; }, async title() { return 'Page'; },
    playwright: { async domSnapshot() { return `- textbox "Search" [active]:\n  - /placeholder: Query\n  - text: ${value}`; },
      getByRole() { return { async count() { return 1; }, async isEnabled() { return true; },
        async fill(text) { value = text; }, async press() { presses++; } }; } } });
  await tab.getAXState(); await tab.setValue(1, 'requested query');
  assert.match(await tab.getAXState(), /text field Search, Value: requested query/);
  await tab.pressKey('Return'); assert.equal(presses, 1);
  await tab.setValue(1, 'requested query'); value = 'changed';
  await assert.rejects(tab.pressKey('Return'), /changed/); assert.equal(presses, 1);
});

test('opted-in same-name buttons dispatch only the explicitly observed ordinal and reject reordered contexts', async () => {
  let reverse = false, chosen;
  const snapshot = () => (reverse ? ['Secondary', 'Primary'] : ['Primary', 'Secondary']).map(name =>
    `- search "${name}":\n  - button "Go"`).join('\n');
  const candidates = { async count() { return 2; }, nth(i) { return { async isEnabled() { return true; }, async click() { chosen = i; } }; } };
  const source = { id: '1', async url() { return 'https://example.org/'; }, async title() { return 'Page'; },
    playwright: { async domSnapshot() { return snapshot(); }, getByRole() { return candidates; } } };
  const tab = createDOMTab(source, { duplicateButtons: true });
  const buttons = parseAXState(await tab.getAXState()).filter(n => n.role === 'button');
  await tab.click(buttons[1].index); assert.equal(chosen, 1);
  reverse = true; await assert.rejects(tab.click(buttons[0].index), /changed/); assert.equal(chosen, 1);
  const defaults = createDOMTab(source);
  assert.ok(parseAXState(await defaults.getAXState()).filter(n => n.role === 'button').every(n => n.disabled));
});

test('DOM backend uses observed unique role/name locators and fresh input value', async () => {
  const f = fixture(), state = await f.tab.getAXState();
  assert.match(state, /DOM locator adapter/);
  const nodes = parseAXState(state), link = nodes.find(n => n.role === 'link'), input = nodes.find(n => n.role === 'textfield');
  await f.tab.click(link.index); await f.tab.setValue(input.index, 'query'); await f.tab.pressKey('Return');
  assert.ok(f.calls.includes('click')); assert.ok(f.calls.includes('query')); assert.ok(f.calls.includes('Enter'));
  assert.equal(f.tab.observationMetrics().inputs, 1);
});

test('changed href or newly duplicated name blocks dispatch', async () => {
  for (const next of ['- link "Details":\n  - /url: /changed', '- link "Details"\n- link "Details"']) {
    const f = fixture(); await f.tab.getAXState(); f.set(next);
    await assert.rejects(f.tab.click(1), /changed/); assert.ok(!f.calls.includes('click'));
  }
});

test('disabled branches, duplicate inputs and unsupported controls stay unavailable', async () => {
  const f = fixture(); f.set('- group [disabled]:\n  - button "Disabled"\n- textbox "Same"\n- textbox "Same"\n- combobox "Pick"');
  const state = await f.tab.getAXState();
  assert.ok(parseAXState(state).filter(n => ['button', 'textfield', 'combobox'].includes(n.role)).every(n => n.disabled));
  await assert.rejects(f.tab.click(2), /not current/);
});

test('explicit duplicate link selection maps its checked ordinal instead of selecting the first', async () => {
  let chosen;
  const snapshot = '- link "Item":\n  - /url: /one\n- link "Item":\n  - /url: /two';
  const links = { async count() { return 2; }, nth(index) { return {
    async getAttribute() { return ['/one', '/two'][index]; }, async isEnabled() { return true; },
    async click() { chosen = index; },
  }; } };
  const tab = createDOMTab({ id: '1', async url() { return 'https://example.org/'; }, async title() { return 'Page'; },
    playwright: { async domSnapshot() { return snapshot; }, getByRole() { return links; } } });
  await tab.getAXState(); await tab.click(2); assert.equal(chosen, 1);
  links.nth = () => ({ async getAttribute() { return '/wrong'; } });
  await assert.rejects(tab.click(2), /order changed/);
});

test('Enter cannot submit a field changed after filling', async () => {
  const f = fixture(); const state = await f.tab.getAXState();
  const input = parseAXState(state).find(n => n.role === 'textfield');
  await f.tab.setValue(input.index, 'query'); f.set('- textbox "Search": changed');
  await assert.rejects(f.tab.pressKey('Return'), /changed/); assert.ok(!f.calls.includes('Enter'));
});

test('a navigation during observation is retried, and persistent churn fails closed', async () => {
  for (const persistent of [false, true]) {
    let url = 'https://example.org/old', reads = 0;
    const tab = createDOMTab({ id: '1', async url() { return url; }, async title() { return 'Page'; },
      playwright: { getByRole() {}, async domSnapshot() {
        reads++; if (persistent || reads === 1) url = `https://example.org/${reads}`;
        return '- heading "Page" [level=1]';
      } } });
    if (persistent) { await assert.rejects(tab.getAXState(), /changed/); assert.equal(reads, 3); }
    else { assert.match(await tab.getAXState(), /https:\/\/example.org\/1/); assert.equal(reads, 2); }
  }
});

test('named inactive tabs execute through checked locators; selected or changed tabs do not', async () => {
  let snapshot = '- tab "Description" [selected]\n- tab "History"', clicks = 0;
  const tab = createDOMTab({ id: '1', async url() { return 'https://example.org/'; }, async title() { return 'Page'; },
    playwright: { async domSnapshot() { return snapshot; }, getByRole(role, options) {
      assert.equal(role, 'tab'); assert.equal(options.name, 'History');
      return { async count() { return 1; }, async isEnabled() { return true; }, async click() { clicks++; } };
    } } });
  const state = await tab.getAXState();
  assert.ok(parseAXState(state).find(n => n.name === 'Description').disabled);
  await tab.click(2); assert.equal(clicks, 1);
  snapshot = '- tab "Description"\n- tab "History" [selected]';
  await assert.rejects(tab.click(2), /changed/); assert.equal(clicks, 1);
});

test('only text-editable comboboxes can become buffered input targets', async () => {
  for (const tagName of ['INPUT', 'SELECT']) {
    let fills = 0;
    const tab = createDOMTab({ id: '1', async url() { return 'https://example.org/'; }, async title() { return 'Page'; },
      playwright: { async domSnapshot() { return '- combobox "Search": query'; }, getByRole() { return {
        async count() { return 1; }, async isEnabled() { return true; },
        async evaluate(fn) { return fn({ tagName, isContentEditable: false }); }, async fill() { fills++; },
      }; } } });
    const state = await tab.getAXState(), node = parseAXState(state).find(n => n.role === 'combobox');
    if (tagName === 'INPUT') { assert.equal(node.disabled, false); await tab.setValue(node.index, 'new query'); assert.equal(fills, 1); }
    else { assert.equal(node.disabled, true); await assert.rejects(tab.setValue(node.index, 'query'), /not current/); assert.equal(fills, 0); }
  }
});

test('Enter is consumed once, including when submission reports an error', async () => {
  const f = fixture(); const initial = await f.tab.getAXState();
  const input = parseAXState(initial).find(n => n.role === 'textfield');
  await f.tab.setValue(input.index, 'query'); await f.tab.pressKey('Return');
  await assert.rejects(f.tab.pressKey('Return'), /last observed input/);
  assert.equal(f.calls.filter(c => c === 'Enter').length, 1);
  let presses = 0;
  const tab = createDOMTab({ id: '1', async url() { return 'https://example.org/'; }, async title() { return 'Page'; }, playwright: {
    async domSnapshot() { return '- textbox "Search": query'; }, getByRole() { return {
      async count() { return 1; }, async isEnabled() { return true; }, async fill() {},
      async press() { presses++; throw new Error('navigation failed'); },
    }; },
  } });
  await tab.getAXState(); await tab.setValue(1, 'query');
  await assert.rejects(tab.pressKey('Return'), /navigation failed/);
  await assert.rejects(tab.pressKey('Return'), /last observed input/); assert.equal(presses, 1);
});

test('a navigation during final locator inspection blocks dispatch', async () => {
  let url = 'https://example.org/', clicks = 0;
  const tab = createDOMTab({ id: '1', async url() { return url; }, async title() { return 'Page'; }, playwright: {
    async domSnapshot() { return '- link "Read":\n  - /url: /read'; }, getByRole() { return {
      async count() { return 1; }, async isEnabled() { url = 'https://example.org/changed'; return true; },
      async getAttribute() { return '/read'; }, async click() { clicks++; },
    }; },
  } });
  await tab.getAXState(); await assert.rejects(tab.click(1), /changed before dispatch/); assert.equal(clicks, 0);
});
