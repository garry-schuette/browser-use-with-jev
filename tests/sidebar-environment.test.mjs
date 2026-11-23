import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyEnvironment, classifyNavigationError, createEnvironmentTab } from '../skills/browser-use-with-jev/sidebar-environment.mjs';
import { createSession } from '../skills/browser-use-with-jev/sidebar.mjs';

const state = (heading, body = '', url = 'https://example.org/page') =>
  `Browser tab: 1, Title: "Page", URL: "${url}".\n0 AXWebArea Page\n  1 heading ${heading}, Value: 1\n${body}`;
const policy = { allowedOrigins: ['https://example.org'], readOnly: true, retryDelaysMs: [0] };
function fixture(recover = true) {
  let current = state('504 Gateway Time-out'), reloads = 0;
  const inner = { id: '1', async getAXState() { return current; }, async reload() {
    reloads++; if (recover) current = state('Article', '  2 text Actual requested content');
  } };
  return { inner, set: value => { current = value; }, reloads: () => reloads };
}

test('transient gateway pages are distinct from an article mentioning an HTTP status', () => {
  assert.deepEqual(classifyEnvironment(state('504 Gateway Time-out')), { category: 'transient', retryable: true, status: 504 });
  assert.equal(classifyEnvironment(state('HTTP status reference', '  2 text 504 Gateway Time-out')), null);
  assert.equal(classifyEnvironment(state('404 Not Found')).retryable, false);
  assert.equal(classifyNavigationError(new Error('net::ERR_CERT_COMMON_NAME_INVALID')).retryable, false);
});

test('safe transient reload recovers before any model decision and records its own action count', async () => {
  const f = fixture(), tab = createEnvironmentTab(f.inner, policy);
  assert.match(await tab.getAXState(), /Actual requested content/);
  assert.equal(f.reloads(), 1); assert.equal(tab.environmentMetrics().recovered, 1);
  assert.equal(tab.environmentMetrics().reloads, 1);
});

test('persistent 504 stops at the per-URL limit, including across subsequent reads', async () => {
  const f = fixture(false), tab = createEnvironmentTab(f.inner, policy);
  await assert.rejects(tab.getAXState(), error => error.code === 'environment_transient');
  assert.equal(f.reloads(), 2);
  await assert.rejects(tab.getAXState(), error => error.code === 'environment_transient');
  assert.equal(f.reloads(), 2);
});

test('unknown or mutating navigation never gets an automatic reload', async () => {
  const f = fixture(false), tab = createEnvironmentTab(f.inner, { ...policy, readOnly: false });
  await assert.rejects(tab.getAXState(), error => error.code === 'environment_transient');
  assert.equal(f.reloads(), 0);
});

test('certificate warnings, permanent errors, checkpoints and outside origins never reload', async () => {
  for (const [page, code] of [
    [state('您的连接不是私密连接', '  2 button net::ERR_CERT_COMMON_NAME_INVALID'), 'environment_certificate'],
    [state('404 Not Found'), 'environment_permanent'],
    [state('Checking').replace('Title: "Page"', 'Title: "Vercel Security Checkpoint"'), 'environment_checkpoint'],
    [state('正在进行安全验证'), 'environment_checkpoint'],
    [state('我们需要确认您是人类').replace('Title: "Page"', 'Title: "Human Verification"'), 'environment_checkpoint'],
    [state('504 Gateway Time-out', '', 'https://outside.example/'), 'outside_origin'],
  ]) {
    const f = fixture(false); f.set(page);
    await assert.rejects(createEnvironmentTab(f.inner, policy).getAXState(), error => error.code === code);
    assert.equal(f.reloads(), 0);
  }
});

test('cancellation during backoff prevents the next reload', async () => {
  const f = fixture(false), tab = createEnvironmentTab(f.inner, { ...policy, retryDelaysMs: [100] });
  const reading = tab.getAXState(); setTimeout(() => tab.cancelRecovery(), 5);
  await assert.rejects(reading, error => error.code === 'cancelled'); assert.equal(f.reloads(), 0);
});

test('environment exhaustion is reported separately without spending a Jev call', async () => {
  const f = fixture(false), tab = createEnvironmentTab(f.inner, policy);
  const session = createSession(tab, { provider: 'typesafe', model: 'jev-latest', allowedOrigins: policy.allowedOrigins,
    transport: { request() { throw new Error('must not call model'); } } });
  const result = await session.run({ goal: 'Read the article', policy: { click: true } });
  assert.equal(result.handoff, 'environment_transient'); assert.equal(session.metrics().apiRequests, 0);
  assert.equal(session.metrics().environment.reloads, 2);
});

test('429 rate limits do not trigger automatic short-interval reloads', async () => {
  const f = fixture(false); f.set(state('429 Too Many Requests'));
  const tab = createEnvironmentTab(f.inner, policy);
  await assert.rejects(tab.getAXState(), error => error.code === 'environment_rate_limited');
  assert.equal(f.reloads(), 0);
});

test('numbered article headings and status-code subsections are not gateway pages', () => {
  assert.equal(classifyEnvironment(state('500 ways to improve your site')), null);
  assert.equal(classifyEnvironment(state('Status code reference', '  2 heading 504 Gateway Timeout, Value: 2')), null);
  assert.equal(classifyEnvironment(state('504 Gateway Timeout explained')), null);
  assert.equal(classifyEnvironment(state('Article').replace('Title: "Page"', 'Title: "Just a moment of reflection"')), null);
  const references = Array.from({ length: 8 }, (_, i) => `  ${i + 2} link Reference ${i}`).join('\n');
  assert.equal(classifyEnvironment(state('Reference', references).replace('Title: "Page"', 'Title: "Vercel Security Checkpoint"')), null);
});

test('passive recovery during backoff avoids an unnecessary reload', async () => {
  let reads = 0, reloads = 0;
  const tab = createEnvironmentTab({ id: '1', async getAXState() {
    return ++reads === 1 ? state('504 Gateway Time-out') : state('Article');
  }, async reload() { reloads++; } }, policy);
  assert.match(await tab.getAXState(), /heading Article/);
  assert.equal(reloads, 0); assert.equal(tab.environmentMetrics().recovered, 1);
  assert.equal(tab.environmentMetrics().events[0].outcome, 'recovered_without_reload');
});

test('backoff cannot refresh a different page or bypass a newly shown security barrier', async () => {
  for (const [next, expected] of [
    [state('Article', '', 'https://example.org/other'), 'verification_stale'],
    [state('正在进行安全验证'), 'environment_checkpoint'],
  ]) {
    let reads = 0, reloads = 0;
    const tab = createEnvironmentTab({ id: '1', async getAXState() { return ++reads === 1 ? state('504 Gateway Time-out') : next; },
      async reload() { reloads++; } }, policy);
    await assert.rejects(tab.getAXState(), error => error.code === expected); assert.equal(reloads, 0);
  }
});

test('concurrent observations share serialized recovery and cannot overspend the URL budget', async () => {
  const f = fixture(false), tab = createEnvironmentTab(f.inner, policy);
  const results = await Promise.allSettled([tab.getAXState(), tab.getAXState(), tab.getAXState()]);
  assert.ok(results.every(r => r.status === 'rejected' && r.reason.code === 'environment_transient'));
  assert.equal(f.reloads(), 2); assert.equal(tab.environmentMetrics().reloads, 2);
});

test('changing fragments does not reset retries, and redirects cannot evade the total budget', async () => {
  for (const fragments of [true, false]) {
    let reloads = 0;
    const tab = createEnvironmentTab({ id: '1', async getAXState() {
      return state('504 Gateway Time-out', '', fragments ? `https://example.org/page#${reloads}` : `https://example.org/page${reloads}`);
    }, async reload() { reloads++; } }, { ...policy, maxTotalRetries: 3 });
    await assert.rejects(tab.getAXState(), error => error.code === 'environment_transient');
    assert.equal(reloads, fragments ? 2 : 3);
    assert.equal(tab.environmentMetrics().events.at(-1).reason, fragments ? 'url_budget' : 'total_budget');
  }
});

test('possible submissions cannot be replayed; an explicit safe GET can re-arm recovery', async () => {
  let current = state('Form', '  2 button Submit\n  3 link Description: Read, URL: /read'), reloads = 0;
  const tab = createEnvironmentTab({ id: '1', async getAXState() { return current; },
    async click() { current = state('504 Gateway Time-out'); }, async pressKey() { current = state('504 Gateway Time-out'); },
    async goto(url) { current = state('504 Gateway Time-out', '', url); },
    async reload() { reloads++; current = state('Article'); } }, policy);
  await tab.getAXState(); await tab.click(2);
  await assert.rejects(tab.getAXState(), error => error.code === 'environment_transient'); assert.equal(reloads, 0);
  assert.equal(tab.environmentMetrics().events.at(-1).reason, 'unsafe_replay');
  await tab.goto('https://example.org/read'); assert.match(await tab.getAXState(), /heading Article/); assert.equal(reloads, 1);
  await tab.pressKey('Return');
  await assert.rejects(tab.getAXState(), error => error.code === 'environment_transient'); assert.equal(reloads, 1);
});

test('a known read-only HTTP hyperlink remains eligible for bounded recovery', async () => {
  let current = state('Article', '  2 link Description: Read, URL: /read'), reloads = 0;
  const tab = createEnvironmentTab({ id: '1', async getAXState() { return current; }, async click() { current = state('502 Bad Gateway'); },
    async reload() { reloads++; current = state('Article'); } }, policy);
  await tab.getAXState(); await tab.click(2); await tab.getAXState(); assert.equal(reloads, 1);
});

test('an interaction during backoff cancels recovery even if the URL is unchanged', async () => {
  const f = fixture(false); f.inner.setValue = async () => {};
  const tab = createEnvironmentTab(f.inner, { ...policy, retryDelaysMs: [40] });
  const reading = tab.getAXState();
  await new Promise(resolve => setTimeout(resolve, 5)); await tab.setValue(1, 'query');
  await assert.rejects(reading, error => error.code === 'verification_stale'); assert.equal(f.reloads(), 0);
});

test('a late recovery response cannot escape the time budget', async () => {
  let reads = 0, reloads = 0;
  const tab = createEnvironmentTab({ id: '1', async getAXState() {
    if (++reads > 1) await new Promise(resolve => setTimeout(resolve, 20));
    return reads === 1 ? state('504 Gateway Time-out') : state('Article');
  }, async reload() { reloads++; } }, { ...policy, maxRecoveryMs: 5 });
  await assert.rejects(tab.getAXState(), error => error.code === 'environment_transient'); assert.equal(reloads, 0);
});

test('browser observation/reload transport failures are classified without swallowing permission errors', async () => {
  const observation = createEnvironmentTab({ id: '1', async getAXState() { throw new Error('net::ERR_CONNECTION_RESET'); }, async reload() { assert.fail('unobservable page must not reload'); } }, policy);
  await assert.rejects(observation.getAXState(), error => error.code === 'environment_transient');
  const f = fixture(false); f.inner.reload = async () => { throw new Error('net::ERR_CONNECTION_RESET'); };
  const reload = createEnvironmentTab(f.inner, policy);
  await assert.rejects(reload.getAXState(), error => error.code === 'environment_transient');
  assert.equal(reload.environmentMetrics().events.find(e => e.action === 'reload').outcome, 'error');
  f.inner.reload = async () => { throw new Error('permission denied'); };
  await assert.rejects(createEnvironmentTab(f.inner, policy).getAXState(), /permission denied/);
});
