import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterDecision, parseAXState, scopeAXState } from '../skills/browser-use-with-jev/sidebar-filter.mjs';
import { availableActions, createSession, discoverActions } from '../skills/browser-use-with-jev/sidebar.mjs';

const header = 'Browser tab: 8, Title: "Reference", URL: "https://example.org/reference".';
const state = `${header}
0 AXWebArea Reference
  1 container Private account
    2 text Unrelated private notes
  3 container Article, ID: article
    4 heading Reference, Value: 1
    5 text entry area (settable) const values = [1, 2];

values.map(value => value * 2);

    6 container Execute, ID: execute
      7 button Run
    8 container Output, ID: output
      9 text Result 4
    10 link Related
  11 navigation Other sections
    12 link Related`;

function response(request, choice, confidence = 0.99) {
  return { model: 'jev-1.14.0', answers: { next: { type: 'choice', choice, confidence,
    probabilities: Object.fromEntries(Object.keys(request.questions.next.criteria).map(key => [key, key === choice ? 1 : 0])),
  } } };
}
function tab(initial = state) {
  return { id: 'filter-tab', state: initial, clicks: [], values: [],
    async getAXState() { return this.state; },
    async click(index) { this.clicks.push(index); this.state += '\n20 text Finished'; },
    async setValue(index, value) { this.values.push([index, value]); this.state += '\n21 text Query submitted'; },
  };
}
const base = { provider: 'typesafe', model: 'jev-latest', allowedOrigins: ['https://example.org'] };

test('multiline editor contents never truncate the rest of an explicit subtree', () => {
  const scoped = scopeAXState(state, { id: 'article' });
  assert.match(scoped.state, /values\.map/);
  assert.match(scoped.state, /Result 4/);
  assert.match(scoped.state, /10 link Related/);
  assert.doesNotMatch(scoped.state, /Private account|private notes|11 navigation|12 link/);
  assert.equal(parseAXState(scoped.state).find(node => node.index === 7).ancestors.at(-1).id, 'execute');
});

test('duplicate discovery can expose both observed identities without guessing the first match', () => {
  assert.equal(discoverActions(state, { click: true }).filter(a => a.name === 'Related').length, 0);
  const links = discoverActions(state, { click: true, disambiguate: true }).filter(a => a.name === 'Related');
  assert.deepEqual(links.map(a => a.index), [10, 12]);
  assert.notEqual(links[0].description, links[1].description);
  assert.equal(discoverActions(state, { click: true, disambiguate: true, denyNames: ['Related'] }).some(a => a.name === 'Related'), false);
});

test('focused projection keeps offered targets and nearby results, and declares its fallback', () => {
  const actions = availableActions(state, [{ op: 'click', name: 'Run' }]);
  const projected = filterDecision({ state, actions, goal: 'Run the example and inspect Result 4' });
  assert.match(projected.state, /7 button Run/);
  assert.match(projected.state, /Result 4/);
  assert.match(projected.state, /NOT evidence of absence/);
  assert.equal(projected.actions[0], actions[0]);
  assert.equal(projected.actions.at(-1).op, 'view');
  assert.equal(projected.actions.at(-1).cursor.level, 'balanced');
});

test('every eligible action remains reachable at full level, including hundreds of identical labels', () => {
  const large = header + '\n0 AXWebArea Reference\n' + Array.from({ length: 530 }, (_, i) => `  ${i + 1} button Open, ID: item-${i}`).join('\n');
  const actions = discoverActions(large, { click: true, disambiguate: true });
  const reached = new Set(); let pages = 1;
  for (let page = 0; page < pages; page++) {
    const projected = filterDecision({ state: large, actions, goal: 'Open an item', level: 'full', page, maxChars: 40000 });
    assert.equal(projected.error, undefined); pages = projected.details.pages;
    assert.ok(projected.actions.length <= 252);
    for (const action of projected.actions.filter(a => a.op === 'click')) reached.add(action.index);
  }
  assert.equal(reached.size, 530);
});

test('browser primitives remain visible among a thousand strongly matching links', () => {
  const large = header + '\n0 AXWebArea Reference\n' + Array.from({ length: 1000 }, (_, i) => `  ${i + 1} link Return reference from collection ${i}`).join('\n');
  const actions = [...discoverActions(large, { click: true, disambiguate: true }), { op: 'back', description: 'Go back' }];
  const projected = filterDecision({ state: large, actions, goal: 'Go back to return from the collection reference' });
  assert.equal(projected.error, undefined);
  assert.ok(projected.actions.some(action => action.op === 'back'));
});

test('operation hierarchy represents every action and allows returning to other operation types', () => {
  const large = header + '\n0 AXWebArea Reference\n' + Array.from({ length: 90 }, (_, i) => `  ${i + 1} button Inspect ${i}`).join('\n');
  const actions = [...discoverActions(large, { click: true }), { op: 'back', description: 'Go back' }];
  const root = filterDecision({ state: large, actions, goal: 'Inspect a reference' });
  assert.ok(root.actions.some(action => action.op === 'view' && action.cursor.operation === 'click'));
  assert.ok(root.actions.some(action => action.op === 'back'));
  assert.equal(root.actions.some(action => action.op === 'click'), false);
  const clicks = filterDecision({ state: large, actions, goal: 'Inspect a reference', operation: 'click' });
  assert.ok(clicks.actions.some(action => action.op === 'click'));
  assert.ok(clicks.actions.some(action => action.op === 'view' && action.cursor.operation === null));
});

test('full evidence pages retain all omitted text, including a node larger than one request', () => {
  const largeText = 'Long evidence '.repeat(6000);
  const large = `${header}\n0 AXWebArea Reference\n  1 text ${largeText}\n` +
    Array.from({ length: 70 }, (_, i) => `  ${i + 2} text Evidence-${i} ${'detail '.repeat(100)}`).join('\n');
  const seen = []; let pages = 1;
  for (let contextPage = 0; contextPage < pages; contextPage++) {
    const projected = filterDecision({ state: large, actions: [], goal: 'Read evidence', level: 'full', contextPage, maxChars: 7000 });
    assert.equal(projected.error, undefined); pages = projected.details.contextPages;
    assert.ok(projected.state.length <= 7000);
    seen.push(projected.state);
  }
  assert.ok(pages > 2);
  for (let i = 0; i < 70; i++) assert.ok(seen.some(part => part.includes(`Evidence-${i} `)));
  assert.match(seen.join('\n'), /UTF-16 0:\d+; continuation/);
});

test('automatic low-confidence widening changes no browser state or confidence threshold', async () => {
  const target = tab(); const requests = [];
  const transport = { async request(body) {
    requests.push(body);
    const key = Object.entries(body.questions.next.criteria).find(([, label]) => label === 'Click Run')[0];
    return response(body, target.clicks.length ? 'VERIFY' : key, requests.length < 3 ? 0.3 : 0.99);
  } };
  const result = await createSession(target, { ...base, transport }).run({ goal: 'Run example', controls: [{ op: 'click', name: 'Run' }] });
  assert.equal(result.status, 'needs_verification');
  assert.deepEqual(target.clicks, [7]);
  assert.equal(result.sessionMetrics.filterChanges, 2);
  assert.deepEqual(result.rounds.slice(0, 3).map(round => round.filter.level), ['focused', 'balanced', 'full']);
});

test('Jev can request broader evidence explicitly without a browser action', async () => {
  const target = tab(); let calls = 0;
  const transport = { async request(body) {
    const key = Object.entries(body.questions.next.criteria).find(([, label]) => /Show broader/.test(label))?.[0];
    return response(body, calls++ === 0 ? key : 'VERIFY');
  } };
  const result = await createSession(target, { ...base, transport }).run({ goal: 'Inspect reference', policy: { click: true } });
  assert.equal(result.status, 'needs_verification');
  assert.deepEqual(target.clicks, []);
  assert.equal(result.sessionMetrics.executedActions, 0);
  assert.equal(result.sessionMetrics.filterChanges, 1);
});

test('widening never escapes an explicit privacy scope, and unsupported scope still fails closed', async () => {
  const bodies = [], target = tab();
  const transport = { async request(body) { bodies.push(body); return response(body, 'HOST'); } };
  const session = createSession(target, { ...base, transport });
  const result = await session.run({ goal: 'Inspect article', contextScope: { id: 'article' }, policy: {} });
  assert.equal(result.handoff, 'host'); assert.equal(bodies.length, 3);
  for (const body of bodies) assert.doesNotMatch(body.state.browser, /Private account|private notes/);
  assert.equal((await session.run({ goal: 'Inspect', policy: {}, contextScope: { id: 'missing' } })).handoff, 'context_scope_not_found');
  assert.equal(bodies.length, 3);
});

test('low confidence after full widening remains a handoff and cannot execute', async () => {
  const target = tab();
  const transport = { async request(body) { return response(body, 'a0', 0.1); } };
  const result = await createSession(target, { ...base, transport }).run({ goal: 'Run', controls: [{ op: 'click', name: 'Run' }] });
  assert.equal(result.status, 'low_confidence'); assert.deepEqual(target.clicks, []);
  assert.equal(result.sessionMetrics.filterChanges, 2);
});

test('text-bearing combo boxes accept an exact host-provided input, not generated text', async () => {
  const target = tab(`${header}\n0 AXWebArea Search\n  1 combo box (settable) Description: Search`);
  const transport = { async request(body) { return response(body, target.values.length ? 'VERIFY' : 'a0'); } };
  const result = await createSession(target, { ...base, transport }).run({ goal: 'Enter the supplied query', controls: [{ op: 'input', name: 'Search', value: 'typed host query' }] });
  assert.equal(result.status, 'needs_verification');
  assert.deepEqual(target.values, [[1, 'typed host query']]);
  assert.equal(result.sessionMetrics.hostActions, 0);
});

test('buffered duplicate inputs retain distinct observed identity labels', async () => {
  const target = tab(`${header}\n0 AXWebArea Reference\n  1 text field Search\n  2 text field Search`);
  let labels;
  const transport = { async request(body) { labels = Object.values(body.questions.next.criteria); return response(body, 'VERIFY'); } };
  await createSession(target, { ...base, transport }).run({ goal: 'Enter query', controls: [1, 2].map(index => ({ op: 'input', name: 'Search', value: 'same query', target: { index } })) });
  assert.match(labels[0], /Enter host-provided text.*node 1/);
  assert.match(labels[1], /Enter host-provided text.*node 2/);
  assert.notEqual(labels[0], labels[1]);
  assert.equal(labels.some(label => label.includes('same query')), false);
});

test('incidental text churn does not starve a fully rechecked target', async () => {
  const target = tab();
  const transport = { async request(body) {
    target.state = target.state.replace('Result 4', 'Result 5');
    return response(body, target.clicks.length ? 'VERIFY' : 'a0');
  } };
  const result = await createSession(target, { ...base, transport }).run({ goal: 'Run', controls: [{ op: 'click', name: 'Run' }] });
  assert.deepEqual(target.clicks, [7]);
  assert.equal(result.history[0].recheckedTarget, true);
});

test('a changed link destination is stale even when its label and index are unchanged', async () => {
  const target = tab(`${header}\n0 AXWebArea Reference\n  1 link Open, Value: example.org/a`);
  const transport = { async request(body) {
    target.state = target.state.replace('example.org/a', 'example.org/b');
    return response(body, 'a0');
  } };
  const result = await createSession(target, { ...base, transport }).run({ goal: 'Open', maxSteps: 1, controls: [{ op: 'click', name: 'Open' }] });
  assert.deepEqual(target.clicks, []);
  assert.equal(result.history[0].reason, 'stale_state');
});

test('a stable button cannot execute if a neighboring form value changed during selection', async () => {
  const target = tab(`${header}\n0 AXWebArea Reference\n  1 form Query\n    2 container Inputs\n      3 text field Search, Value: original\n    4 container Submit\n      5 button Search`);
  const transport = { async request(body) {
    target.state = target.state.replace('Value: original', 'Value: replaced');
    return response(body, 'a0');
  } };
  const result = await createSession(target, { ...base, transport }).run({ goal: 'Search original query', maxSteps: 1, controls: [{ op: 'click', name: 'Search' }] });
  assert.deepEqual(target.clicks, []);
  assert.equal(result.history[0].reason, 'stale_state');
});

test('predicate stability revalidates all requirements instead of accepting a stale first verdict', async () => {
  for (const nextValue of ['Goal present; clock changed', 'Goal missing']) {
    const target = tab(`${header}\n0 AXWebArea Reference\n  1 text Goal present`);
    const transport = { async request(body) { return response(body, 'VERIFY'); } };
    const session = createSession(target, { ...base, transport });
    let verifications = 0;
    const result = await session.runCompact({ goal: 'Inspect goal', policy: {}, verificationStability: 'predicate' }, { verify: fresh => {
      if (++verifications === 1) target.state = `${header}\n0 AXWebArea Reference\n  1 text ${nextValue}`;
      return { accepted: fresh.includes('Goal present'), reason: 'Check complete required goal evidence', evidence: fresh };
    } });
    assert.equal(verifications, 2);
    assert.equal(result.status, nextValue.startsWith('Goal present') ? 'verified' : 'verification_rejected');
  }
});

test('bounded rejected-verification retry carries the original goal and host feedback into the new run', async () => {
  const target = tab(); const requests = [];
  const transport = { async request(body) {
    requests.push(body);
    return response(body, requests.length === 1 || target.clicks.length ? 'VERIFY' : 'a0');
  } };
  const session = createSession(target, { ...base, transport, verificationRetries: 2 });
  const result = await session.runCompact({ goal: 'Run the original example', controls: [{ op: 'click', name: 'Run' }] }, {
    verify: fresh => ({ accepted: target.clicks.length === 1, reason: target.clicks.length ? 'Run executed' : 'Run has not executed on this page', evidence: fresh }),
  });
  assert.equal(result.status, 'verified'); assert.deepEqual(target.clicks, [7]);
  assert.equal(session.metrics().verificationRejected, 1);
  assert.equal(session.metrics().hostActions, 0);
  assert.equal(requests[0].state.goal, requests[1].state.goal);
  assert.notEqual(requests[0].state.currentTask.run, requests[1].state.currentTask.run);
  assert.match(requests[1].state.currentTask.verificationFeedback, /not executed/);
});

test('current-run action results distinguish a completed transition from older page history', async () => {
  const target = tab(); let finalRequest;
  const transport = { async request(body) {
    if (target.clicks.length) finalRequest = body;
    return response(body, target.clicks.length ? 'VERIFY' : 'a0');
  } };
  await createSession(target, { ...base, transport }).run({ goal: 'Run example once', controls: [{ op: 'click', name: 'Run' }] });
  assert.equal(finalRequest.state.currentTask.executedActionCount, 1);
  assert.equal(finalRequest.state.currentTask.executedActions[0].browserResult, 'updated');
  assert.ok(finalRequest.state.currentTask.executedActions[0].observedChanges.nodes.some(line => line.includes('Finished')));
});

test('Back describes locally observed navigation destinations and pops them after execution', async () => {
  const page = name => `Browser tab: 8, Title: "Page ${name}", URL: "https://example.org/${name}".\n0 AXWebArea Page ${name}\n  1 link Next`;
  const target = { id: 'navigation', current: 'a', stack: [],
    async getAXState() { return page(this.current); },
    async click() { this.stack.push(this.current); this.current = this.current === 'a' ? 'b' : 'c'; },
    async back() { this.current = this.stack.pop(); },
  };
  const bodies = [];
  const transport = { async request(body) { bodies.push(body); return response(body, 'a0'); } };
  const session = createSession(target, { ...base, transport });
  const move = controls => session.run({ goal: 'Navigate', controls, maxSteps: 1 });
  await move([{ op: 'click', name: 'Next' }]);
  await move([{ op: 'click', name: 'Next' }]);
  await move([{ op: 'back' }]);
  await move([{ op: 'back' }]);
  assert.match(bodies[2].questions.next.criteria.a0, /Page b.*example.org\/b/);
  assert.match(bodies[3].questions.next.criteria.a0, /Page a.*example.org\/a/);
  assert.equal(target.current, 'a');
});

test('rejected-verification retry cannot exceed its step/retry budget', async () => {
  const target = tab(); let calls = 0;
  const transport = { async request(body) { calls++; return response(body, 'VERIFY'); } };
  const session = createSession(target, { ...base, transport, verificationRetries: 3 });
  const result = await session.runCompact({ goal: 'Run', policy: {}, maxSteps: 2 }, {
    verify: fresh => ({ accepted: false, reason: 'Missing result', evidence: fresh }),
  });
  assert.equal(result.status, 'verification_rejected');
  assert.equal(calls, 2); assert.deepEqual(target.clicks, []);
  assert.equal(session.metrics().browserTaskVerified, false);
});
