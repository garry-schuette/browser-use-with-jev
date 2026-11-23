// Independent tabs, sessions, transports; browser work only during CUA wait().
import { mkdir, writeFile } from 'node:fs/promises';
import { join, isAbsolute } from 'node:path';
import { createSession } from '../skills/browser-use-with-jev/sidebar.mjs';
import { createDOMTab } from '../skills/browser-use-with-jev/sidebar-dom.mjs';
import { createEnvironmentTab } from '../skills/browser-use-with-jev/sidebar-environment.mjs';

export async function createParallelSuite({ definitions, openTab, configs, artifactDir, sourceHashes = {} }) {
  if (!Array.isArray(definitions) || !definitions.length || new Set(definitions.map(d => d.id)).size !== definitions.length ||
      definitions.some(d => !/^[a-z0-9-]+$/.test(d.id) || typeof d.stages !== 'function') ||
      !Array.isArray(configs) || configs.length !== definitions.length || typeof openTab !== 'function' || !isAbsolute(artifactDir ?? ''))
    throw new Error('Invalid parallel suite configuration');
  await mkdir(artifactDir, { mode: 0o700 });
  const report = { version: 'parallel-site-suite-v1', sourceHashes, startedAt: new Date().toISOString(),
    cases: definitions.map(d => ({ id: d.id, entry: d.entry, status: 'pending', verifiedStages: 0, expectedStages: d.stages().length,
      hostActions: 0, stages: [], metrics: null })) };
  const active = new Map(); let waiting = false, cancelled = false, checkpoint = 0, ended = false;
  const snapshot = () => ({ status: ended ? cancelled ? 'cancelled' : 'complete' : 'running',
    cases: report.cases.map(c => ({ id: c.id, status: c.status, verified: c.verifiedStages, total: c.expectedStages,
      requests: c.metrics?.apiRequests ?? 0, actions: c.metrics?.executedActions ?? 0, handoff: c.handoff })) });
  async function finish(c, a) {
    if (a) {
      c.metrics = a.session.metrics(); c.hostActions = c.metrics.hostActions;
      c.observer = a.backend.observationMetrics(); c.environment = a.tab.environmentMetrics();
      await a.session.saveLog(join(artifactDir, `${c.id}-final.json`));
      try { await writeFile(join(artifactDir, `${c.id}.png`), await a.tab.getScreenshot(), { flag: 'wx', mode: 0o600 }); }
      catch { c.screenshotUnavailable = true; }
      await a.session.keepOpen({ done: c.status === 'verified' });
    }
    c.finishedAt = new Date().toISOString();
  }
  async function advance(d, c, index, timeoutMs) {
    if (!['pending', 'running'].includes(c.status) || cancelled) return;
    let a = active.get(c.id);
    try {
      if (!a) {
        const dom = await openTab(d, index), backend = createDOMTab(dom, d.domOptions);
        const tab = createEnvironmentTab(backend, { readOnly: true, allowedOrigins: [new URL(d.entry).origin] });
        const session = createSession(tab, { ...configs[index], allowedOrigins: [new URL(d.entry).origin], maxSteps: 30,
          minConfidence: 0.65, completionGuard: true, verificationStability: 'predicate', verificationRetries: 2, actionSettleMs: 2500 });
        a = { backend, tab, session, stages: d.stages(), runner: null }; active.set(c.id, a); c.status = 'running';
        c.startedAt = new Date().toISOString(); return;
      }
      if (!a.runner) {
        const stage = a.stages[c.verifiedStages];
        const task = typeof stage.task === 'function' ? await stage.task(await a.tab.getAXState()) : stage.task;
        a.runner = a.session.start(task, { verify: stage.verify, maxTotalSteps: 45, maxTotalMs: 180000 });
      }
      const result = await a.runner.wait({ timeoutMs }); c.metrics = a.session.metrics();
      if (result.status === 'running') return;
      c.stages.push({ id: a.stages[c.verifiedStages].id, status: result.status, handoff: result.handoff });
      if (result.status === 'verified') {
        c.verifiedStages++; a.runner = null;
        if (c.verifiedStages === c.expectedStages) { c.status = 'verified'; await finish(c, a); }
      } else { c.status = result.status; c.handoff = result.handoff; await finish(c, a); }
    } catch (error) {
      c.status = 'error'; c.error = error.code ?? 'suite_error';
      c.errorMessage = String(error.message ?? error).slice(0, 300);
      if (/permission|interrupt|user took|disconnected/i.test(c.errorMessage)) { cancelled = true; for (const value of active.values()) value.session.cancel(); }
      await finish(c, a);
    }
  }
  return { snapshot, results: () => structuredClone(report), cancel() { cancelled = true; for (const a of active.values()) a.session.cancel(); },
    async wait({ timeoutMs = 25000 } = {}) {
      if (waiting || !Number.isFinite(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000) throw new Error('Invalid parallel wait');
      if (ended) return snapshot(); waiting = true;
      try {
        if (!cancelled) await Promise.all(definitions.map((d, i) => advance(d, report.cases[i], i, timeoutMs)));
        if (cancelled) for (const c of report.cases.filter(c => ['pending', 'running'].includes(c.status))) { c.status = 'cancelled'; await finish(c, active.get(c.id)); }
        ended = cancelled || report.cases.every(c => !['pending', 'running'].includes(c.status));
        await writeFile(join(artifactDir, `checkpoint-${++checkpoint}.json`), JSON.stringify(report, null, 2), { flag: 'wx', mode: 0o600 });
        if (ended) { report.status = cancelled ? 'cancelled' : 'complete'; report.finishedAt = new Date().toISOString();
          await writeFile(join(artifactDir, 'suite-results.json'), JSON.stringify(report, null, 2), { flag: 'wx', mode: 0o600 }); }
        return snapshot();
      } finally { waiting = false; }
    },
  };
}
