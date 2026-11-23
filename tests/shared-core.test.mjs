import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { project, routePlan, renderQuestions, initialCursor, requestSize, validateFrame } from '../src/browser_use_with_jev/shared_core/index.mjs';
import { filterDecision, frameFromAX } from '../skills/browser-use-with-jev/sidebar-filter.mjs';
import { createSession } from '../skills/browser-use-with-jev/sidebar.mjs';

const fixture = async name => JSON.parse(await readFile(new URL(`../contracts/shared-core/v1/examples/${name}.json`, import.meta.url)));
const header = 'Browser tab: 1, Title: "Reference", URL: "https://example.org/reference".';

test('all backend frames run through the same immutable core and preserve original labels', async () => {
  for (const name of ['cua-ax', 'browser-use', 'cua-dom-dispatched-error']) {
    const frame = (await fixture(name)).frame, before = JSON.stringify(frame);
    const projection = project(frame);
    const plan = routePlan(frame, projection.view);
    const questions = renderQuestions(plan, frame.candidateSet.candidates);
    assert.equal(JSON.stringify(frame), before);
    assert.equal(plan.basis.observationId, frame.observation.id);
    for (const candidate of frame.candidateSet.candidates) assert.equal(questions.next.criteria[candidate.id], candidate.label);
  }
});

test('operation fan-out and recursive groups cover every candidate in provider order', async () => {
  const frame = (await fixture('cua-ax')).frame;
  frame.candidateSet.candidates = Array.from({ length: 1000 }, (_, i) => ({
    ...frame.candidateSet.candidates[1], id: `a${i}`, label: `Observed button ${i}`, bindingRef: `binding:${i}`,
  }));
  frame.budget.request.maxChoicesPerQuestion = 6;
  frame.budget.request.maxQuestions = 8;
  const view = project(frame, { ...initialCursor(), level: 'off' }).view;
  const root = routePlan(frame, view);
  assert.equal(root.questions[0].id, 'operation');
  assert.equal(root.questions[1].when.optionId, 'op0');
  const reached = [];
  function traverse(poolIds) {
    const plan = routePlan(frame, view, { poolIds, description: 'click' });
    assert.ok(plan.questions[0].options.length <= 6);
    for (const option of plan.questions[0].options) {
      if (option.target.kind === 'candidate') reached.push(option.target.candidateId);
      if (option.target.kind === 'group') {
        const group = plan.groups.find(g => g.id === option.target.groupId);
        assert.ok(group.candidateIds.length < poolIds.length);
        traverse(group.candidateIds);
      }
    }
  }
  traverse(view.candidateIds);
  assert.deepEqual(reached, frame.candidateSet.candidates.map(c => c.id));
});

test('partial evidence remains recoverable with UTF-16 character boundaries', async () => {
  const frame = (await fixture('cua-ax')).frame;
  frame.candidateSet.candidates = [];
  frame.observation.evidence.push({ id: 'long', documentId: 'doc-main', nodeIds: [], kind: 'body', order: 10,
    text: '😀汉字'.repeat(3000) });
  const covered = new Set(); let pages = 1;
  for (let page = 0; page < pages; page++) {
    const projection = project(frame, { ...initialCursor(), level: 'full', evidencePage: page }, 1400);
    pages = projection.details.contextPages;
    assert.ok(projection.options.some(o => o.target.kind === 'view'));
    for (const span of projection.view.evidence.filter(s => s.evidenceId === 'long')) {
      const raw = frame.observation.evidence.at(-1).text;
      assert.doesNotMatch(raw.slice(span.startUtf16, span.endUtf16), /(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])/u);
      for (let i = span.startUtf16; i < span.endUtf16; i++) covered.add(i);
      assert.ok(projection.view.omittedEvidenceIds.includes('long'));
    }
  }
  assert.equal(covered.size, frame.observation.evidence.at(-1).text.length);
});

test('filter exposes hundreds of duplicate labels through bounded operation and action views', () => {
  const state = `${header}\n0 AXWebArea Reference\n` + Array.from({ length: 530 }, (_, i) => `  ${i + 1} button Open, ID: item-${i}`).join('\n');
  const actions = Array.from({ length: 530 }, (_, i) => ({ op: 'click', index: i + 1, name: 'Open', description: `Open item ${i}` }));
  const focused = filterDecision({ state, actions, goal: 'Open an item' });
  assert.ok(focused.actions.some(a => a.op === 'view' && a.cursor.operation === 'click'));
  const reached = new Set(); let pages = 1;
  for (let page = 0; page < pages; page++) {
    const projected = filterDecision({ state, actions, goal: 'Open an item', level: 'full', page, maxChars: 40000 });
    assert.equal(projected.error, undefined);
    pages = projected.details.pages;
    for (const action of projected.actions.filter(a => a.op === 'click')) reached.add(action.index);
    assert.ok(projected.plan.questions[0].options.length <= 255);
  }
  assert.equal(reached.size, actions.length);
});

test('essential target and ancestor evidence cannot be silently omitted to fit a budget', () => {
  const state = `${header}\n0 AXWebArea Reference\n  1 container ${'large '.repeat(1000)}\n    2 button Run`;
  const result = filterDecision({ state, goal: 'Run', actions: [{ op: 'click', index: 2, name: 'Run', description: 'Run' }], maxChars: 1500 });
  assert.equal(result.error, 'context_limit');
});

test('side input buffers stay private and distinguish action from targeted handoff', () => {
  const state = `${header}\n0 AXWebArea Reference\n  1 text field Query`;
  const action = { op: 'input', index: 1, name: 'Query', description: 'Enter host-provided query' };
  const inputBindings = new WeakMap([[action, 'private-buffer-value']]);
  const executable = frameFromAX(state, [action], { inputBindings });
  const handoff = frameFromAX(state, [action]);
  assert.equal(executable.frame.candidateSet.candidates[0].kind, 'action');
  assert.equal(handoff.frame.candidateSet.candidates[0].kind, 'handoff');
  assert.ok(!JSON.stringify(executable.frame).includes('private-buffer-value'));
  assert.equal(executable.bindings.get('a0'), action);
});

test('page primitives bind to the browser session rather than the per-chunk run identity', () => {
  const state = `${header}\n0 AXWebArea Reference`;
  const { frame } = frameFromAX(state, [{ op: 'press', key: 'Escape', description: 'Press Escape' }],
    { runId: 'run-1', sessionId: 'browser-session-1' });
  validateFrame(frame);
  assert.equal(frame.candidateSet.candidates[0].target.id, 'browser-session-1');
  assert.equal(frame.task.runId, 'run-1');
});

test('stale pools, duplicate identities, unknown targets and disabled targets fail closed', async () => {
  for (const mutate of [
    f => { f.candidateSet.observationId = 'old'; },
    f => { f.observation.nodes.push(f.observation.nodes[0]); },
    f => { f.candidateSet.candidates[0].target.id = 'missing'; },
    f => { f.observation.nodes[1].state.disabled = true; },
  ]) {
    const frame = (await fixture('cua-ax')).frame;
    mutate(frame);
    assert.throws(() => validateFrame(frame));
  }
});

test('request size units differ explicitly for multilingual data', () => {
  assert.equal(requestSize('a😀汉', 'utf16_code_units'), 4);
  assert.equal(requestSize('a😀汉', 'unicode_code_points'), 3);
  assert.equal(requestSize('a😀汉', 'utf8_bytes'), 8);
});

test('sidebar runner uses shared operation views and still independently verifies completion', async () => {
  let state = `${header}\n0 AXWebArea Reference\n` + Array.from({ length: 300 }, (_, i) => `  ${i + 1} button Item ${i}`).join('\n');
  const clicks = [], requests = [];
  const tab = {
    id: 'shared-live-contract', async getAXState() { return state; },
    async click(index) { clicks.push(index); state += '\n1001 text Goal reached'; },
  };
  const transport = { async request(request) {
    requests.push(request);
    const criteria = request.questions.next.criteria;
    const choice = request.state.browser.includes('Goal reached') ? 'VERIFY' :
      Object.entries(criteria).find(([, label]) => label.startsWith('Click Item 299'))?.[0] ??
      Object.entries(criteria).find(([, label]) => label.startsWith('Choose a click target'))?.[0];
    assert.ok(choice);
    return { model: 'jev-test', answers: { next: { type: 'choice', choice, confidence: 0.99,
      probabilities: Object.fromEntries(Object.keys(criteria).map(key => [key, Number(key === choice)])) } } };
  } };
  const session = createSession(tab, { provider: 'typesafe', model: 'jev-latest', transport });
  const result = await session.runCompact({ goal: 'Open Item 299 and verify Goal reached', policy: { click: true },
    filter: { level: 'focused' }, allowedOrigins: ['https://example.org'], maxSteps: 8 },
    { verify: fresh => ({ accepted: fresh.includes('Goal reached'), reason: 'Fresh observed result', evidence: fresh }) });
  assert.equal(result.status, 'verified');
  assert.deepEqual(clicks, [300]);
  assert.equal(requests.length, 3);
  assert.equal(session.metrics().executedActions, 1);
});

test('ambiguous native observation indices never reach the provider or executor', async () => {
  const state = `${header}\n0 AXWebArea Reference\n  1 button Run\n  1 text Different node`;
  let requests = 0, clicks = 0;
  const session = createSession({ async getAXState() { return state; }, async click() { clicks++; } },
    { provider: 'typesafe', model: 'jev-latest', transport: { async request() { requests++; } } });
  const result = await session.run({ goal: 'Run', policy: { click: true }, allowedOrigins: ['https://example.org'] });
  assert.equal(result.handoff, 'contract_error');
  assert.equal(requests, 0);
  assert.equal(clicks, 0);
});

test('runner preserves view cursors across one-round chunks and does not count paging as actions', async () => {
  let state = `${header}\n0 AXWebArea Reference\n  1 button Run\n  2 text Ready`;
  let clicks = 0, requests = 0;
  const tab = { async getAXState() { return state; }, async click() { clicks++; state += '\n3 text Goal reached'; } };
  const transport = { async request(request) {
    requests++;
    const criteria = request.questions.next.criteria;
    const choice = request.state.browser.includes('Goal reached') ? 'VERIFY' :
      Object.entries(criteria).find(([, text]) => text.startsWith('Show broader'))?.[0] ?? 'a0';
    return { model: 'jev-test', answers: { next: { type: 'choice', choice, confidence: 0.99,
      probabilities: Object.fromEntries(Object.keys(criteria).map(key => [key, Number(key === choice)])) } } };
  } };
  const session = createSession(tab, { provider: 'typesafe', model: 'jev-latest', transport });
  const runner = session.start({ goal: 'Run and verify Goal reached', policy: { click: true },
    allowedOrigins: ['https://example.org'], filter: { level: 'focused' }, maxSteps: 1 });
  const result = await runner.wait({ timeoutMs: 10000 });
  assert.equal(result.handoff, 'verify');
  assert.equal(clicks, 1);
  assert.equal(requests, 4);
  assert.equal(session.metrics().viewTransitions, 2);
  assert.equal(session.metrics().executedActions, 1);
});
