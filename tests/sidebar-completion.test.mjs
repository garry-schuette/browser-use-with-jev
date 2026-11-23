import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSession } from '../skills/browser-use-with-jev/sidebar.mjs';

const initial = 'Browser tab: 1, Title: "Page", URL: "https://example.org/".\n0 AXWebArea Page\n  1 link Destination';
const response = (request, choice) => ({ model: 'jev-1.14.0', answers: { next: {
  type: 'choice', choice, confidence: 0.99,
  probabilities: Object.fromEntries(Object.keys(request.questions.next.criteria).map(key => [key, key === choice ? 1 : 0])),
} } });

test('a complete host predicate gates VERIFY without accepting its positive precheck', async () => {
  let current = initial, clicks = 0, finalVerifications = 0;
  const tab = { id: '1', async getAXState() { return current; }, async click() { clicks++; current += '\n  2 text Destination content'; } };
  const requests = [];
  const session = createSession(tab, { provider: 'typesafe', model: 'jev-latest', allowedOrigins: ['https://example.org'],
    completionGuard: true, transport: { async request(request) {
      requests.push(request); const criteria = request.questions.next.criteria;
      if (requests.length === 1) {
        assert.equal(criteria.VERIFY, undefined);
        assert.equal(request.state.currentTask.completionCheck.allowed, false);
        return response(request, Object.keys(criteria).find(k => criteria[k] === 'Click Destination'));
      }
      assert.match(criteria.VERIFY, /precheck currently holds/); return response(request, 'VERIFY');
    } } });
  const result = await session.runCompact({ goal: 'Open Destination and inspect its content', policy: { click: true } }, {
    verify(fresh, context) { if (!context.precheck) finalVerifications++;
      return { accepted: fresh.includes('Destination content'), reason: 'Destination content required', evidence: fresh }; },
  });
  assert.equal(result.status, 'verified'); assert.equal(clicks, 1); assert.equal(finalVerifications, 1);
  assert.equal(session.metrics().completionSuppressed, 1);
  assert.equal(session.metrics().verificationAccepted, 1);
});

test('positive precheck guidance still requires and can fail independent final verification', async () => {
  const session = createSession({ id: '1', async getAXState() { return initial; } }, {
    provider: 'typesafe', model: 'jev-latest', allowedOrigins: ['https://example.org'], completionGuard: true,
    transport: { async request(request) {
      assert.ok(request.questions.next.criteria.HOST);
      assert.match(request.questions.next.criteria.VERIFY, /not final acceptance/);
      return response(request, 'VERIFY');
    } },
  });
  const result = await session.runCompact({ goal: 'Inspect the destination' }, {
    verify: (fresh, context) => ({ accepted: !!context.precheck, reason: 'Final evidence rejected', evidence: fresh }),
  });
  assert.equal(result.status, 'verification_rejected');
  assert.equal(session.metrics().verificationAccepted, 0);
});

test('a malicious or malformed model response cannot choose a gated VERIFY', async () => {
  const session = createSession({ id: '1', async getAXState() { return initial; } }, {
    provider: 'typesafe', model: 'jev-latest', allowedOrigins: ['https://example.org'], completionGuard: true,
    transport: { async request(request) { return response(request, 'VERIFY'); } },
  });
  const result = await session.runCompact({ goal: 'Missing destination' }, { verify: fresh => ({ accepted: false, reason: 'Missing', evidence: fresh }) });
  assert.equal(result.handoff, 'schema_error'); assert.equal(session.metrics().verificationAccepted, 0);
});

test('bounded passive settling observes delayed navigation without repeating the click', async () => {
  let current = initial, clicks = 0;
  const session = createSession({ id: '1', async getAXState() { return current; }, async click() {
    clicks++; setTimeout(() => { current += '\n  2 text Destination content'; }, 20);
  } }, { provider: 'typesafe', model: 'jev-latest', allowedOrigins: ['https://example.org'], completionGuard: true,
    actionSettleMs: 300, transport: { async request(request) {
      const criteria = request.questions.next.criteria;
      return response(request, criteria.VERIFY ? 'VERIFY' : Object.keys(criteria).find(key => criteria[key] === 'Click Destination'));
    } } });
  const answer = await session.runCompact({ goal: 'Open Destination', policy: { click: true } }, {
    verify: fresh => ({ accepted: fresh.includes('Destination content'), reason: 'Destination required', evidence: fresh }),
  });
  assert.equal(answer.status, 'verified'); assert.equal(clicks, 1);
});
