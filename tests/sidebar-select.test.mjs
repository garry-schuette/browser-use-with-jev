import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseNativeSelects, selectNativeOption } from '../skills/browser-use-with-jev/sidebar-select.mjs';
import { availableActions, createSession } from '../skills/browser-use-with-jev/sidebar.mjs';

const header = 'Browser tab: 2, Title: "BlazeDemo", URL: "https://blazedemo.com/".';
const origins = ['https://blazedemo.com'];
function fixture({ expanded = false, selected = 'Paris', offset = 0, disabled = '', secondBoston = false } = {}) {
  return `${header}\n0 AXWebArea BlazeDemo\n  11 container${disabled}\n    ${12 + offset} pop up button (${expanded ? 'expanded' : 'collapsed'}, settable) Value: ${selected}, Secondary Actions: ${expanded ? 'Collapse' : 'Expand'}\n      ${13 + offset} menu\n        ${14 + offset} ${selected === 'Paris' ? '(selected) ' : ''}Paris\n        ${16 + offset} ${selected === 'Boston' ? '(selected) ' : ''}Boston\n    23 pop up button (collapsed, settable) Value: London\n      24 menu\n        27 (selected) London${secondBoston ? '\n        28 Boston' : ''}`;
}
function tab(options = {}) {
  return { clicks: [], expanded: false, selected: 'Paris', offset: 0,
    async getAXState() { return fixture(this); },
    async click(index) {
      this.clicks.push(index);
      if (index === 12) { this.expanded = true; this.offset = 100; }
      else if (index === 116) { this.expanded = false; this.selected = 'Boston'; }
      else throw new Error('Unexpected stale click');
    }, ...options };
}

test('native AX parser accepts both space and tab hierarchy with exact selected options', () => {
  for (const state of [fixture(), fixture().replaceAll('  ', '\t')]) {
    const selects = parseNativeSelects(state);
    assert.equal(selects.length, 2);
    assert.equal(selects[0].value, 'Paris');
    assert.deepEqual(selects[0].options.map(({ label, selected }) => ({ label, selected })),
      [{ label: 'Paris', selected: true }, { label: 'Boston', selected: false }]);
  }
});

test('selection rederives indices after opening and verifies the exact selected value', async () => {
  const target = tab(); const events = [];
  const result = await selectNativeOption(target, { option: 'Boston', allowedOrigins: origins, onEvent: event => events.push(event) });
  assert.deepEqual(target.clicks, [12, 116]);
  assert.equal(result.actions, 2);
  assert.equal(result.alreadySelected, false);
  assert.ok(result.state.includes('Value: Boston'));
  assert.deepEqual(events.map(event => [event.phase, event.index]), [['open', 12], ['choose', 116]]);
  assert.ok(events.every(event => event.elapsedMs >= 0));
});

test('an already selected option produces no clicks', async () => {
  const target = tab({ selected: 'Boston' });
  const result = await selectNativeOption(target, { option: 'Boston', allowedOrigins: origins });
  assert.equal(result.alreadySelected, true);
  assert.deepEqual(target.clicks, []);
});

test('ambiguous dropdowns and duplicate options never dispatch clicks', async () => {
  for (const state of [fixture({ secondBoston: true }), fixture().replace('16 Boston', '16 Boston\n        18 Boston')]) {
    const target = tab({ async getAXState() { return state; } });
    await assert.rejects(selectNativeOption(target, { option: 'Boston', allowedOrigins: origins }), { code: 'ambiguous_target' });
    assert.deepEqual(target.clicks, []);
  }
});

test('disabled ancestors and disabled options are excluded', async () => {
  for (const state of [fixture({ disabled: ' (disabled)' }), fixture().replace('16 Boston', '16 (disabled) Boston')]) {
    const target = tab({ async getAXState() { return state; } });
    await assert.rejects(selectNativeOption(target, { option: 'Boston', allowedOrigins: origins }), { code: 'disabled_target' });
    assert.deepEqual(target.clicks, []);
  }
});

test('missing, malformed and outside-origin options fail before clicks', async () => {
  const missing = tab();
  await assert.rejects(selectNativeOption(missing, { option: 'Unknown', allowedOrigins: origins }), { code: 'target_not_found' });
  await assert.rejects(selectNativeOption(missing, { option: '', allowedOrigins: origins }), { code: 'contract_error' });
  const outside = tab({ async getAXState() { return fixture().replace('https://blazedemo.com/', 'https://outside.example/'); } });
  await assert.rejects(selectNativeOption(outside, { option: 'Boston', allowedOrigins: origins }), { code: 'outside_origin' });
  assert.deepEqual(outside.clicks, []);
});

test('deadline expiry or cancellation stops before another action', async () => {
  const expired = tab();
  await assert.rejects(selectNativeOption(expired, { option: 'Boston', allowedOrigins: origins, deadline: performance.now() - 1 }), { code: 'deadline_exceeded' });
  assert.deepEqual(expired.clicks, []);
  const abort = new AbortController();
  const target = tab();
  await assert.rejects(selectNativeOption(target, { option: 'Boston', allowedOrigins: origins, signal: abort.signal,
    onEvent() { abort.abort(); } }), { code: 'cancelled' });
  assert.deepEqual(target.clicks, [12]);
});

test('origin and target changes after opening stop before selecting an option', async () => {
  for (const nextState of [fixture({ expanded: true }).replace('https://blazedemo.com/', 'https://outside.example/'),
    fixture({ expanded: true }).replaceAll('Boston', 'Portland')]) {
    const target = tab({
      async getAXState() { return this.clicks.length ? nextState : fixture(); },
      async click(index) { this.clicks.push(index); },
    });
    await assert.rejects(selectNativeOption(target, { option: 'Boston', allowedOrigins: origins }), error =>
      ['outside_origin', 'target_not_found'].includes(error.code));
    assert.deepEqual(target.clicks, [12]);
  }
});

test('selection rejects a missing effect and suppresses raw browser errors', async () => {
  const unchanged = tab({ async click(index) { this.clicks.push(index); } });
  await assert.rejects(selectNativeOption(unchanged, { option: 'Boston', allowedOrigins: origins }), { code: 'expected_effect_missing' });
  const broken = tab({ async click() { throw new Error('private page content'); } });
  await assert.rejects(selectNativeOption(broken, { option: 'Boston', allowedOrigins: origins }), error =>
    error.code === 'native_select_error' && !error.message.includes('private'));
});

function transport(choices, requests = []) {
  return { async request(body) {
    requests.push(body);
    const choice = choices.shift();
    const criteria = body.questions.next.criteria;
    assert.ok(Object.hasOwn(criteria, choice));
    return { model: 'jev-1.14.0', answers: { next: { type: 'choice', choice, confidence: 0.99,
      probabilities: Object.fromEntries(Object.keys(criteria).map(key => [key, key === choice ? 1 : 0])),
    } } };
  } };
}

test('Jev chooses a native-select candidate and continues to verification without host actions', async () => {
  const target = tab(); const requests = [];
  const session = createSession(target, { provider: 'typesafe', model: 'jev-latest',
    allowedOrigins: origins, transport: transport(['a0', 'VERIFY'], requests) });
  const runner = session.start({ goal: 'Select Boston as departure city', maxSteps: 1,
    controls: [{ op: 'select', option: 'Boston' }], policy: {},
  }, { verify: state => ({ accepted: parseNativeSelects(state)[0].selectedValue === 'Boston',
    reason: 'Exact departure value is selected', evidence: state }) });
  const result = await runner.wait({ timeoutMs: 10000 });
  assert.equal(result.status, 'verified');
  assert.equal(result.sessionMetrics.apiRequests, 2);
  assert.equal(result.sessionMetrics.executedActions, 1);
  assert.equal(result.sessionMetrics.hostActions, 0);
  assert.deepEqual(target.clicks, [12, 116]);
  assert.deepEqual(session.history()[0].nativeActions.map(event => event.phase), ['open', 'choose']);
  assert.equal(requests[0].questions.next.criteria.a0, 'Select Boston in its native dropdown');
});

test('native selection stays unexecuted when Jev chooses HOST', async () => {
  const target = tab();
  const session = createSession(target, { allowedOrigins: origins,
    transport: transport(['HOST']) });
  const result = await session.run({ goal: 'Select Boston', filter: { autoFallback: false }, controls: [{ op: 'select', option: 'Boston' }] });
  assert.equal(result.handoff, 'host');
  assert.deepEqual(target.clicks, []);
});

test('native candidates exclude selected, disabled, duplicate and reserved options', () => {
  const examples = [
    [fixture({ selected: 'Boston' }), {}, 'already_selected'],
    [fixture({ disabled: ' (disabled)' }), {}, 'disabled_target'],
    [fixture({ secondBoston: true }), {}, 'ambiguous_target'],
    [fixture(), { requireCodexNames: ['Boston'] }, 'reserved_target'],
  ];
  for (const [state, policy, expected] of examples) {
    const excluded = [];
    assert.deepEqual(availableActions(state, [{ op: 'select', option: 'Boston' }], policy, excluded), []);
    assert.equal(excluded[0].reason, expected);
  }
  assert.throws(() => availableActions(fixture(), [{ op: 'select', option: 'Boston', index: 12 }]),
    { code: 'contract_error' });
});
