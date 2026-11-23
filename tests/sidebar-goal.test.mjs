import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSession } from '../skills/browser-use-with-jev/sidebar.mjs';

// A different domain from the flight example exercises the same generic runner.
const origin = 'https://inventory.example';
const header = `Browser tab: 4, Title: "Inventory", URL: "${origin}/".`;
const items = [
  { id: 'A', price: 450, stock: 0 },
  { id: 'B', price: 480, stock: 4 },
  { id: 'C', price: 520, stock: 8 },
];
function inventoryTab() {
  return { id: 'inventory', clicks: [], selected: 'All', expanded: false, searched: false,
    async getAXState() {
      if (this.searched) return `${header}\n0 AXWebArea Inventory\n  1 heading Laptop inventory\n${items.map((item, i) => `  ${2 + i} text Offer ${item.id}: price ${item.price}, stock ${item.stock}`).join('\n')}`;
      return `${header}\n0 AXWebArea Inventory\n  ${this.expanded ? 112 : 12} pop up button (${this.expanded ? 'expanded' : 'collapsed'}, settable) Value: ${this.selected}\n    13 menu\n      14 ${this.selected === 'All' ? '(selected) ' : ''}All\n      ${this.expanded ? 115 : 15} ${this.selected === 'Laptops' ? '(selected) ' : ''}Laptops\n  20 button Search`;
    },
    async click(index) {
      this.clicks.push(index);
      if (index === 12) this.expanded = true;
      else if (index === 115 && this.expanded) { this.selected = 'Laptops'; this.expanded = false; }
      else if (index === 20 && this.selected === 'Laptops') this.searched = true;
      else throw new Error('Unexpected or stale inventory action');
    },
  };
}
function parseOffers(state) {
  return Array.from(state.matchAll(/text Offer (\w+): price (\d+), stock (\d+)/g), match =>
    ({ id: match[1], price: Number(match[2]), stock: Number(match[3]) }));
}
function reportProvider(state) {
  if (!state.includes('heading Laptop inventory')) return [];
  const offers = parseOffers(state);
  if (offers.length !== 3) throw new Error('Malformed inventory table');
  return [...offers.map(offer => ({ id: offer.id,
    description: `Report offer ${offer.id}: price ${offer.price}, stock ${offer.stock}`, data: offer })),
  { id: 'none', description: 'Report no offer satisfies every requirement', data: null }];
}
function model(chooseReport = 'B', confidence = 0.99, requests = []) {
  return { async request(body) {
    requests.push(body);
    const criteria = body.questions.next.criteria;
    const entries = Object.entries(criteria);
    const selected = !body.state.browser.includes('heading Laptop inventory') ?
      entries.find(([, text]) => text === (body.state.browser.includes('Value: Laptops') ? 'Click Search' : 'Select Laptops in its native dropdown'))?.[0] :
      chooseReport === 'VERIFY' ? 'VERIFY' : entries.find(([, text]) => text.startsWith(`Report offer ${chooseReport}:`))?.[0];
    assert.ok(selected && Object.hasOwn(criteria, selected));
    return { model: 'jev-1.14.0', answers: { next: { type: 'choice', choice: selected,
      confidence, probabilities: Object.fromEntries(entries.map(([key]) => [key, key === selected ? 1 : 0])),
    } } };
  } };
}
const task = { goal: 'Find the cheapest laptop costing at most 500 with positive stock. Report no match if none qualifies.',
  allowedOrigins: [origin], controls: [{ op: 'select', option: 'Laptops' }, { op: 'click', name: 'Search' }],
  policy: {}, reportProvider };
function verifyOffer(state, { report } = {}) {
  const expected = parseOffers(state).filter(offer => offer.stock > 0 && offer.price <= 500).sort((a, b) => a.price - b.price)[0];
  return { accepted: !!report && report.id === (expected?.id ?? 'none'),
    reason: 'Compared model report against all freshly observed stock and price constraints', evidence: state };
}

test('one generic run selects a category, searches, parses every candidate and verifies the Jev report', async () => {
  const tab = inventoryTab(); const requests = []; let context;
  const session = createSession(tab, { transport: model('B', 0.99, requests) });
  const result = await session.runCompact(task, { verify: (state, reportContext) => {
    context = reportContext;
    return verifyOffer(state, reportContext);
  } });
  assert.equal(result.status, 'verified');
  assert.deepEqual(tab.clicks, [12, 115, 20]);
  assert.equal(requests.length, 3); // Select, Search, Report; no redundant VERIFY call.
  assert.equal(result.sessionMetrics.hostActions, 0);
  assert.equal(result.sessionMetrics.reportsSelected, 1);
  assert.equal(context.report.id, 'B');
  assert.deepEqual(context.report.data, items[1]);
  assert.equal(context.decision.provider, 'typesafe');
  const finalCriteria = Object.values(requests[2].questions.next.criteria);
  for (const id of ['A', 'B', 'C']) assert.ok(finalCriteria.some(text => text.startsWith(`Report offer ${id}:`)));
  assert.ok(finalCriteria.includes('Report no offer satisfies every requirement'));
});

test('the same generic verifier rejects an unsuitable model report instead of repairing it silently', async () => {
  const tab = inventoryTab();
  const session = createSession(tab, { transport: model('A') });
  const result = await session.runCompact(task, { verify: verifyOffer });
  assert.equal(result.status, 'verification_rejected');
  assert.equal(result.sessionMetrics.browserTaskVerified, false);
});

test('low-confidence reports cannot become verified and premature VERIFY has no selected report', async () => {
  const low = inventoryTab(); low.searched = true;
  const lowSession = createSession(low, { transport: model('B', 0.3) });
  const lowResult = await lowSession.runCompact(task, { verify: verifyOffer });
  assert.equal(lowResult.handoff, 'low_confidence');
  assert.equal(lowResult.sessionMetrics.browserTaskVerified, false);
  const premature = inventoryTab(); premature.searched = true;
  const prematureSession = createSession(premature, { transport: model('VERIFY') });
  const prematureResult = await prematureSession.runCompact(task, { verify: verifyOffer });
  assert.equal(prematureResult.status, 'verification_rejected');
  assert.equal(prematureResult.sessionMetrics.reportsSelected, 0);
});

test('malformed or duplicate report candidates fail before any API request', async () => {
  const invalidProviders = [
    () => [{ id: 'x', description: 'Missing data' }],
    () => [{ id: 'x', description: 'One', data: null }, { id: 'x', description: 'Duplicate', data: null }],
    () => [{ id: 'x', description: 'Non-JSON data', data: { score: Infinity } }],
    () => { throw new Error('Malformed inventory table'); },
  ];
  for (const provider of invalidProviders) {
    const tab = inventoryTab(); tab.searched = true;
    const requests = [];
    const session = createSession(tab, { transport: model('B', 0.99, requests) });
    const result = await session.runCompact({ ...task, reportProvider: provider }, { verify: verifyOffer });
    assert.equal(result.sessionMetrics.browserTaskVerified, false);
    assert.equal(requests.length, 0);
  }
});

test('a plan shares its wall-clock budget through verification and cannot report success after overrun', async () => {
  const tab = inventoryTab(); tab.searched = true;
  const session = createSession(tab, { allowedOrigins: [origin], transport: model('B') });
  const result = await session.runPlan([{ task,
    verify: async (state, context) => {
      await new Promise(resolve => setTimeout(resolve, 30));
      return verifyOffer(state, context);
    },
  }], { allowedOrigins: [origin], maxMs: 20 });
  assert.notEqual(result.status, 'verified');
  assert.equal(result.sessionMetrics.browserTaskVerified, false);
});

test('candidate extraction exhausting the budget cannot dispatch a late API request', async () => {
  const tab = inventoryTab(); tab.searched = true;
  const requests = [];
  const session = createSession(tab, { transport: model('B', 0.99, requests) });
  const result = await session.runCompact({ ...task, maxMs: 2,
    reportProvider: state => {
      const started = performance.now();
      while (performance.now() - started < 5) { /* Synchronous extraction overrun. */ }
      return reportProvider(state);
    },
  }, { verify: verifyOffer });
  assert.notEqual(result.status, 'verified');
  assert.equal(requests.length, 0);
});

test('cancellation during an asynchronous verdict prevents verification acceptance', async () => {
  const tab = inventoryTab(); tab.searched = true;
  const session = createSession(tab, { transport: model('B') });
  let enteredVerification, releaseVerification;
  const entered = new Promise(resolve => { enteredVerification = resolve; });
  const pending = new Promise(resolve => { releaseVerification = resolve; });
  const run = session.runCompact(task, { verify: async (state, context) => {
    enteredVerification();
    await pending;
    return verifyOffer(state, context);
  } });
  await entered;
  session.cancel();
  releaseVerification();
  const result = await run;
  assert.notEqual(result.status, 'verified');
  assert.equal(result.handoff, 'cancelled');
  assert.equal(result.sessionMetrics.browserTaskVerified, false);
  assert.equal(result.sessionMetrics.verificationAccepted, 0);
});
