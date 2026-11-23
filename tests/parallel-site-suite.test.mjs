import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createParallelSuite } from '../examples/parallel-site-suite.mjs';

const definition = (id, accepted = true) => ({ id, entry: 'https://example.org/', stages: () => [
  { id: `${id}-first`, task: { goal: 'Inspect the public article.', policy: { click: true } },
    verify: fresh => ({ accepted, reason: accepted ? 'Full article present' : 'Article absent', evidence: fresh }) },
] });
function dom(id) { return { id, async url() { return 'https://example.org/'; }, async title() { return 'Article'; },
  playwright: { getByRole() {}, async domSnapshot() { return '- heading "Article" [level=1]'; } },
  async screenshot() { return new Uint8Array([1]); }, async markDeliverable() {}, async markHandoff() {} }; }
function config(onRequest) { return { provider: 'typesafe', model: 'jev-latest', transport: { async request(request) {
  await onRequest?.(); const criteria = request.questions.next.criteria, choice = criteria.VERIFY ? 'VERIFY' : 'HOST';
  return { model: 'jev-1.14.0', answers: { next: { type: 'choice', choice, confidence: 0.99,
    probabilities: Object.fromEntries(Object.keys(criteria).map(k => [k, k === choice ? 1 : 0])) } } };
} } }; }

test('independent tasks really overlap, retain failures and write private immutable evidence', async () => {
  const root = await mkdtemp(join(tmpdir(), 'jev-parallel-'));
  try {
    let arrived = 0, release;
    const barrier = new Promise(resolve => { release = resolve; });
    const onRequest = async () => { if (++arrived >= 2) release(); await barrier; };
    const runner = await createParallelSuite({ definitions: [definition('good'), definition('bad', false)],
      configs: [config(onRequest), config(onRequest)], artifactDir: join(root, 'run'),
      openTab: async d => dom(d.id), sourceHashes: { fixture: 'frozen' } });
    assert.equal((await runner.wait()).status, 'running');
    const result = await runner.wait();
    assert.equal(result.status, 'complete'); assert.ok(arrived >= 2);
    assert.deepEqual(result.cases.map(c => c.status), ['verified', 'host_required']);
    assert.deepEqual(result.cases.map(c => c.verified), [1, 0]);
    const path = join(root, 'run/suite-results.json');
    assert.equal((await stat(path)).mode & 0o777, 0o600);
    assert.equal(JSON.parse(await readFile(path)).cases[0].hostActions, 0);
    assert.deepEqual(await runner.wait(), result);
    await assert.rejects(createParallelSuite({ definitions: [definition('again')], configs: [config()],
      artifactDir: join(root, 'run'), openTab: async () => dom('again') }), /EEXIST/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('a case setup error does not replace it or prevent other cases from running', async () => {
  const root = await mkdtemp(join(tmpdir(), 'jev-parallel-setup-'));
  try {
    const runner = await createParallelSuite({ definitions: [definition('bad'), definition('good')],
      configs: [config(), config()], artifactDir: join(root, 'run'),
      openTab: async d => { if (d.id === 'bad') throw new Error('entry unavailable'); return dom(d.id); } });
    await runner.wait(); assert.equal((await runner.wait()).status, 'complete');
    assert.deepEqual(runner.results().cases.map(c => c.status), ['error', 'verified']);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('cancelling before setup opens no pages and persists cancelled outcomes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'jev-parallel-cancel-'));
  try {
    const runner = await createParallelSuite({ definitions: [definition('one'), definition('two')],
      configs: [config(), config()], artifactDir: join(root, 'run'), openTab: async () => assert.fail('cancelled') });
    runner.cancel(); assert.equal((await runner.wait()).status, 'cancelled');
    assert.deepEqual(runner.results().cases.map(c => c.status), ['cancelled', 'cancelled']);
  } finally { await rm(root, { recursive: true, force: true }); }
});
