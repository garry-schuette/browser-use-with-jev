// Invoke inside CUA with an already authorized tab. No browser startup/driver.
import { writeFile } from 'node:fs/promises';
import { join, isAbsolute } from 'node:path';
import { createSession } from '../skills/browser-use-with-jev/sidebar.mjs';
import { createDOMTab } from '../skills/browser-use-with-jev/sidebar-dom.mjs';
import { createEnvironmentTab, classifyNavigationError } from '../skills/browser-use-with-jev/sidebar-environment.mjs';

export const suiteProtocol = {
  version: 'site-suite-v2.1', backend: 'dom-locators', minConfidence: 0.65,
  filter: { level: 'focused', autoFallback: true }, verificationStability: 'predicate',
  verificationRetries: 2, completionGuard: true, maxSteps: 30, actionSettleMs: 2500,
  environment: { readOnly: true, maxRetries: 2, maxTotalRetries: 4, retryDelaysMs: [500, 1500], maxRecoveryMs: 7500 },
  batchStages: 3, batchBudgetMs: 45000, stopOnFirstHandoff: true,
};

export function entryFailure(definition, error) {
  const issue = classifyNavigationError(error);
  return { id: definition.id, entry: definition.entry, expectedStages: definition.stages().length,
    status: 'entry_blocked', category: issue?.category ?? 'navigation_error', verifiedStages: 0, metrics: null, batches: [] };
}

export function createSiteTrial(definition, domTab, config, artifactDir) {
  if (!isAbsolute(artifactDir) || !/^[a-z0-9-]+$/.test(definition.id)) throw new Error('Invalid trial artifact location or ID');
  const stages = definition.stages(), origin = new URL(definition.entry).origin;
  const native = definition.backend === 'native' ? domTab : createDOMTab(domTab, definition.domOptions);
  const tab = createEnvironmentTab(native, { ...suiteProtocol.environment, allowedOrigins: [origin] });
  const session = createSession(tab, { ...config, ...suiteProtocol, allowedOrigins: [origin] });
  const result = { id: definition.id, entry: definition.entry, backend: definition.backend ?? 'dom-locators', expectedStages: stages.length,
    status: 'pending', verifiedStages: 0, batches: [], metrics: null };
  let finished = false;
  return {
    result, session, tab,
    async batch({ maxMs = suiteProtocol.batchBudgetMs } = {}) {
      if (!['pending', 'running'].includes(result.status)) throw new Error('Stopped trials cannot silently resume');
      const from = result.verifiedStages, to = Math.min(from + suiteProtocol.batchStages, stages.length);
      const answer = await session.runPlan(stages.slice(from, to), { maxMs });
      const log = join(artifactDir, `${definition.id}-batch-${result.batches.length + 1}.json`);
      await session.saveLog(log);
      const steps = answer.steps.map((step, i) => ({ id: stages[from + i]?.id ?? `${definition.id}-stage-${from + i + 1}`,
        status: step.status, handoff: step.handoff, error: step.error, stateHeader: step.stateHeader }));
      result.verifiedStages += steps.filter(step => step.status === 'verified').length;
      result.status = answer.status === 'verified' ? result.verifiedStages === stages.length ? 'verified' : 'running' : answer.status;
      result.batches.push({ from, to, status: answer.status, wallMs: answer.wallMs, withinBudget: answer.withinBudget, steps, log });
      result.metrics = session.metrics(); return structuredClone(result);
    },
    async finish() {
      if (finished) return structuredClone(result);
      if (['pending', 'running'].includes(result.status)) throw new Error('Unfinished trial requires more batches');
      await session.saveLog(join(artifactDir, `${definition.id}-final.json`));
      try { await writeFile(join(artifactDir, `${definition.id}.png`), await tab.getScreenshot(), { flag: 'wx', mode: 0o600 }); }
      catch { result.screenshotUnavailable = true; }
      await session.keepOpen({ done: true }); finished = true;
      result.metrics = session.metrics(); result.observer = native.observationMetrics?.(); return structuredClone(result);
    },
  };
}
