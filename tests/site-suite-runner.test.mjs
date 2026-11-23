import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSuiteRunner } from '../examples/site-suite-runner.mjs';
import { createSiteTrial } from '../examples/site-suite.mjs';
import { fiveRoundRegression } from '../examples/site-regression-catalog.mjs';

const definition = (id, accepted = true, count = 1) => ({ id, entry: 'https://example.org/', stages: () =>
  Array.from({ length: count }, (_, i) => ({ id: `${id}-${i}`, task: { goal: 'Read Article' },
    verify: fresh => ({ accepted, reason: accepted ? 'Article present' : 'Destination missing', evidence: fresh }) })) });
const dom = { id: 'test', async url() { return 'https://example.org/'; }, async title() { return 'Article'; },
  playwright: { getByRole() {}, async domSnapshot() { return '- heading "Article" [level=1]'; } },
  async screenshot() { return new Uint8Array([1]); }, async markDeliverable() {} };
const config = { provider: 'typesafe', model: 'jev-latest', transport: { async request(request) {
  const criteria = request.questions.next.criteria, choice = criteria.VERIFY ? 'VERIFY' : 'HOST';
  return { model: 'jev-1.14.0', answers: { next: { type: 'choice', choice, confidence: 0.99,
    probabilities: Object.fromEntries(Object.keys(criteria).map(key => [key, key === choice ? 1 : 0])) } } };
} } };

test('suite automatically skips invalid contracts, advances after failure and checkpoints multi-batch cases', async () => {
  const root = await mkdtemp(join(tmpdir(), 'jev-suite-runner-'));
  try {
    const opened = [];
    const runner = await createSuiteRunner({ definitions: [{ ...definition('review'), specification: 'review-required' },
      definition('blocked', false), definition('good', true, 4)], config, artifactDir: join(root, 'run'),
    openTab: async d => { opened.push(d.id); return { domTab: dom }; } });
    let status;
    for (let i = 0; i < 12; i++) { status = await runner.wait(); if (status.status === 'complete') break; }
    assert.equal(status.status, 'complete'); assert.deepEqual(opened, ['blocked', 'good']);
    assert.deepEqual(runner.results().cases.map(c => c.status), ['skipped_spec_review', 'host_required', 'verified']);
    assert.equal(runner.results().cases[2].batches.length, 2);
    assert.equal(runner.results().cases[2].verifiedStages, 4);
    const path = join(root, 'run/suite-results.json');
    assert.equal((await stat(path)).mode & 0o777, 0o600);
    assert.equal(JSON.parse(await readFile(path)).cases[1].verifiedStages, 0);
    assert.deepEqual(await runner.wait(), status);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('entry failures are retained without replacing the case or stopping later cases', async () => {
  const root = await mkdtemp(join(tmpdir(), 'jev-suite-entry-'));
  try {
    const runner = await createSuiteRunner({ definitions: [definition('bad'), definition('next')], config,
      artifactDir: join(root, 'run'), openTab: async d => { if (d.id === 'bad') throw new Error('net::ERR_CERT_COMMON_NAME_INVALID'); return { domTab: dom }; } });
    await runner.wait(); assert.equal(runner.results().cases[0].category, 'certificate');
    await runner.wait(); await runner.wait(); assert.equal(runner.snapshot().status, 'complete');
    assert.equal(runner.results().cases[1].status, 'verified');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('cancellation or user-control interruption cannot open a later task', async () => {
  const root = await mkdtemp(join(tmpdir(), 'jev-suite-cancel-'));
  try {
    let opens = 0;
    const runner = await createSuiteRunner({ definitions: [definition('first'), definition('second')], config,
      artifactDir: join(root, 'run'), openTab: async () => { opens++; throw new Error('user took control'); } });
    await assert.rejects(runner.wait(), /user took control/);
    assert.equal((await runner.wait()).status, 'cancelled'); assert.equal(opens, 1);
    const cancelled = await createSuiteRunner({ definitions: [definition('first')], config,
      artifactDir: join(root, 'cancelled'), openTab: async () => { assert.fail('must not open'); } });
    cancelled.cancel(); assert.equal((await cancelled.wait()).status, 'cancelled');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('the promoted Python case keeps duplicate-input and submit-button capabilities through the regression harness', async () => {
  const root = await mkdtemp(join(tmpdir(), 'jev-promoted-python-'));
  try {
    let url = 'https://docs.python.org/3/'; const values = ['', ''], calls = [];
    const source = { id: 'python', async url() { return url; }, async title() { return 'Python docs'; },
      async screenshot() { return new Uint8Array([1]); }, async markDeliverable() {},
      playwright: { async domSnapshot() {
        return url.includes('/search.html?') ? '- heading "Search" [level=1]\n- link "pathlib":\n  - /url: library/pathlib.html' :
          ['Header', 'Footer'].map((name, i) => `- search "${name}":\n  - searchbox "Quick search": ${values[i]}\n  - button "Go"`).join('\n');
      }, getByRole(role, { name }) {
        assert.ok(role === 'searchbox' && name === 'Quick search' || role === 'button' && name === 'Go');
        return { async count() { return 2; }, nth(i) { return { async isEnabled() { return true; },
          async fill(value) { calls.push(['fill', i]); values[i] = value; },
          async click() { calls.push(['submit', i]); url = `https://docs.python.org/3/search.html?q=${values[i]}`; },
        }; } };
      } } };
    const promoted = fiveRoundRegression.find(d => d.id === 'python-paths-v2');
    const definition = { ...promoted, stages: () => [promoted.stages()[0]] };
    const trial = createSiteTrial(definition, source, { ...config, transport: { async request(request) {
      const criteria = request.questions.next.criteria;
      const choice = criteria.VERIFY ? 'VERIFY' : Object.keys(criteria).find(key => values[1] ?
        /Click Go .*within Footer/.test(criteria[key]) : /Enter host-provided text.*node 5/.test(criteria[key]));
      assert.ok(choice, 'The exact duplicated input/submit must remain executable');
      return { model: 'jev-1.14.0', answers: { next: { type: 'choice', choice, confidence: 0.99,
        probabilities: Object.fromEntries(Object.keys(criteria).map(key => [key, key === choice ? 1 : 0])) } } };
    } } }, root);
    assert.equal((await trial.batch()).status, 'verified');
    assert.deepEqual(calls, [['fill', 1], ['submit', 1]]);
    assert.equal((await trial.finish()).verifiedStages, 1);
  } finally { await rm(root, { recursive: true, force: true }); }
});
