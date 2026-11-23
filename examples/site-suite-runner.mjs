// Drive from CUA with repeated await runner.wait(). No background browser work.
import { mkdir, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { createSiteTrial, entryFailure, suiteProtocol } from './site-suite.mjs';

const done = status => !['pending', 'running'].includes(status);
export async function createSuiteRunner({ definitions, openTab, config, artifactDir,
  sourceHashes = {}, skipReviewRequired = true, closeTab } = {}) {
  if (!Array.isArray(definitions) || !definitions.length || definitions.some(d => !/^[a-z0-9-]+$/.test(d.id) || typeof d.stages !== 'function') ||
      new Set(definitions.map(d => d.id)).size !== definitions.length || typeof openTab !== 'function' ||
      !isAbsolute(artifactDir ?? '') || typeof skipReviewRequired !== 'boolean' || closeTab !== undefined && typeof closeTab !== 'function')
    throw new Error('Invalid suite configuration');
  await mkdir(artifactDir, { mode: 0o700 }); // Refuse reuse/overwrite of a run.
  const report = { version: 'automated-site-suite-v1', protocol: suiteProtocol, sourceHashes,
    cases: definitions.map(d => ({ id: d.id, entry: d.entry, backend: d.backend ?? 'dom-locators',
      expectedStages: d.stages().length, verifiedStages: 0, status: 'pending', metrics: null, batches: [] })) };
  let index = 0, active, handle, waiting = false, cancelled = false, checkpoint = 0, ended = false;
  const snapshot = () => ({ status: ended ? cancelled ? 'cancelled' : 'complete' : 'running',
    index, total: definitions.length, active: index < definitions.length ? report.cases[index].id : null,
    phase: active ? 'execute' : 'prepare',
    cases: report.cases.map(c => ({ id: c.id, status: c.status, verified: c.verifiedStages, total: c.expectedStages,
      requests: c.metrics?.apiRequests ?? 0, handoff: c.batches.at(-1)?.steps.at(-1)?.handoff })) });
  async function persist() {
    await writeFile(join(artifactDir, `suite-checkpoint-${++checkpoint}.json`), JSON.stringify(report, null, 2), { flag: 'wx', mode: 0o600 });
    if (index >= definitions.length || cancelled) {
      ended = true; report.status = cancelled ? 'cancelled' : 'complete';
      await writeFile(join(artifactDir, 'suite-results.json'), JSON.stringify(report, null, 2), { flag: 'wx', mode: 0o600 });
    }
  }
  return {
    snapshot, results: () => structuredClone(report),
    cancel() { cancelled = true; active?.session.cancel(); },
    async wait({ timeoutMs = 45000 } = {}) {
      if (waiting) throw new Error('Suite already running');
      if (!Number.isFinite(timeoutMs) || timeoutMs < 1 || timeoutMs > 45000) throw new Error('Invalid suite checkpoint budget');
      if (ended) return snapshot();
      waiting = true;
      try {
        if (cancelled) {
          if (index < report.cases.length) {
            report.cases[index].status = 'cancelled';
            if (active) {
              report.cases[index].metrics = active.session.metrics();
              await active.session.saveLog(join(artifactDir, `${definitions[index].id}-cancelled.json`));
            }
            if (handle && closeTab) await closeTab(handle, definitions[index]);
          }
          await persist(); return snapshot();
        }
        const definition = definitions[index];
        if (!active) {
          if (skipReviewRequired && definition.specification === 'review-required') {
            Object.assign(report.cases[index], { status: 'skipped_spec_review', reason: definition.reviewReason ?? 'Reviewed replacement required' });
            index++; await persist(); return snapshot();
          }
          const started = performance.now();
          try {
            handle = await openTab(definition);
            if (cancelled) { report.cases[index].status = 'cancelled'; await persist(); return snapshot(); }
            active = createSiteTrial(definition, definition.backend === 'native' ? handle.nativeTab : handle.domTab, config, artifactDir);
            Object.assign(report.cases[index], active.result, { setupMs: Math.round(performance.now() - started) });
          } catch (error) {
            if (/permission|interrupt|user took|disconnected/i.test(String(error?.message ?? error))) { cancelled = true; report.cases[index].status = 'interrupted'; await persist(); throw error; }
            const failure = entryFailure(definition, error);
            if (/URL policy/i.test(String(error?.message ?? error))) failure.category = 'browser_policy';
            if (/timed? out.*(?:navigate|CDP)|CDP.*timed? out/i.test(String(error?.message ?? error))) failure.category = 'navigation_timeout';
            Object.assign(report.cases[index], failure, { setupMs: Math.round(performance.now() - started) });
            index++;
          }
          await persist(); return snapshot(); // Setup never reduces a task batch's budget.
        }
        const result = await active.batch({ maxMs: timeoutMs });
        Object.assign(report.cases[index], result);
        if (done(result.status)) {
          Object.assign(report.cases[index], await active.finish());
          if (closeTab) { await closeTab(handle, definition); report.cases[index].closedAfterCapture = true; }
          active = undefined; handle = undefined; index++;
        }
        await persist(); return snapshot();
      } catch (error) {
        if (!ended) {
          cancelled = true; active?.session.cancel();
          if (index < report.cases.length) Object.assign(report.cases[index], {
            status: 'runner_error', error: 'Suite operation failed; inspect artifacts before resuming',
            ...(active ? { metrics: active.session.metrics() } : {}),
          });
          try { await persist(); } finally { ended = true; }
        }
        throw error;
      } finally { waiting = false; }
    },
  };
}
