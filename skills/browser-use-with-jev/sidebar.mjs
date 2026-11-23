// Codex CUA backend, adapted from jev-browser-use. See THIRD_PARTY_NOTICES.md.
// This module accepts an existing authorized tab; it never launches a browser.
import { open } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { decide, buildDecisionRequest, SidebarError } from './sidebar-client.mjs';
import { parseAXState as parseState, scopeAXState as decisionState, matchesAXSelector as matchesSelector,
  filterDecision, validFilter } from './sidebar-filter.mjs';
export { loadConfig } from './sidebar-client.mjs';

const clickRoles = new Set(['button', 'link', 'checkbox', 'radiobutton', 'radio', 'menuitem', 'tab']);
const inputRoles = new Set(['textfield', 'textarea']);
const safeKeys = new Set(['Enter', 'Return', 'Escape', 'Tab', 'Shift+Tab', 'PageUp', 'PageDown', 'Home', 'End']);
const clone = value => structuredClone(value);
const safeErrorCodes = new Set(['api_error', 'candidate_limit', 'cancelled', 'config_error',
  'context_limit', 'contract_error', 'credential_in_context', 'dns_error', 'outside_origin',
  'schema_error', 'session_busy', 'transport_error', 'unreadable_origin', 'verification_stale',
  'worker_stopped']);
function errorCode(error, fallback) {
  return error instanceof SidebarError && safeErrorCodes.has(error.code) ? error.code : fallback;
}
function errorText(code) {
  const messages = {
    api_error: 'Jev API rejected the request',
    cancelled: 'Jev run was cancelled',
    config_error: 'Jev configuration or credential is unavailable',
    context_limit: 'Jev request exceeds the context budget',
    contract_error: 'Invalid Jev task or runner contract',
    credential_in_context: 'Jev request contained a credential',
    dns_error: 'Jev API DNS lookup failed. Check network access; use the API worker with host-authorized network permissions if this runtime is restricted.',
    outside_origin: 'Browser left the authorized origins',
    schema_error: 'Invalid Jev Choice response',
    session_busy: 'The Jev session is already running',
    transport_error: 'Jev request cancelled or transport failed',
    unreadable_origin: 'Cannot establish the browser origin',
    verification_stale: 'Browser state changed during verification; inspect fresh evidence',
    worker_stopped: 'Jev API worker stopped',
  };
  return messages[code] ?? 'Jev stopped; inspect the session before resuming';
}

const normalizedRole = role => role.replace(/\s/g, '').toLowerCase();
function validSelector(selector) {
  return selector && typeof selector === 'object' &&
    Object.keys(selector).length > 0 &&
    Object.entries(selector).every(([key, value]) =>
      key === 'index' ? Number.isInteger(value) && value >= 0 :
      ['name', 'role', 'id'].includes(key) && typeof value === 'string' && !!value.trim());
}
function validCondition(condition) {
  return condition && typeof condition === 'object' &&
    ['includes', 'excludes'].every(key => condition[key] === undefined ||
      Array.isArray(condition[key]) && condition[key].every(value => typeof value === 'string' && value.length)) &&
    [...(condition.includes ?? []), ...(condition.excludes ?? [])].length > 0;
}
function conditionMatches(state, condition) {
  return (condition.includes ?? []).every(value => state.includes(value)) &&
    (condition.excludes ?? []).every(value => !state.includes(value));
}

function matches(name, pattern) {
  if (pattern instanceof RegExp) { pattern.lastIndex = 0; return pattern.test(name); }
  return name === pattern;
}

function validateControl(control) {
  if (!control || typeof control !== 'object') return false;
  if (['click', 'input'].includes(control.op)) return typeof control.name === 'string' && !!control.name.trim() &&
    (control.value === undefined || control.op === 'input' && typeof control.value === 'string' && control.value.length <= 10000) &&
    (control.aliases === undefined || Array.isArray(control.aliases) && control.aliases.every(value => typeof value === 'string')) &&
    (control.target === undefined || validSelector(control.target)) &&
    (control.within === undefined || validSelector(control.within)) &&
    (control.role === undefined || typeof control.role === 'string' && !!control.role.trim()) &&
    (control.expect === undefined || validCondition(control.expect));
  if (control.op === 'scroll') return ['up', 'down'].includes(control.direction) &&
    Number.isInteger(control.amount ?? 1) && (control.amount ?? 1) >= 1 && (control.amount ?? 1) <= 5 &&
    (control.targetName === undefined || typeof control.targetName === 'string') &&
    (control.point === undefined || (Array.isArray(control.point) && control.point.length === 2 && control.point.every(Number.isFinite))) &&
    !(control.targetName && control.point);
  if (control.op === 'press') return safeKeys.has(control.key);
  return ['reload', 'back'].includes(control.op);
}

function blockedName(name, policy) {
  return [...(policy.denyNames ?? []), ...(policy.requireCodexNames ?? [])].some(pattern => matches(name, pattern));
}

export function availableActions(state, controls = [], policy = {}, excluded = [], onAction) {
  const entries = parseState(state);
  const actions = [];
  for (const control of controls) {
    if (!validateControl(control)) throw new SidebarError('contract_error', 'Unsupported control');
    if (['click', 'input'].includes(control.op)) {
      const roles = control.op === 'input' ? inputRoles : clickRoles;
      const names = [control.name, ...(control.aliases ?? [])];
      let found = entries.filter(entry => names.includes(entry.name));
      if (control.role) found = found.filter(entry => entry.role === normalizedRole(control.role));
      if (control.target) found = found.filter(entry => matchesSelector(entry, control.target));
      if (control.within) found = found.filter(entry => entry.ancestors.some(parent => matchesSelector(parent, control.within)));
      const specialRole = control.role ?? control.target?.role;
      const supported = entry => roles.has(entry.role) || control.op === 'click' &&
        specialRole && normalizedRole(specialRole) === entry.role &&
        ['container', 'textfield', 'textarea', 'combobox'].includes(entry.role);
      const eligible = found.filter(supported);
      if (eligible.length) found = eligible;
      const reason = !found.length ? 'target_not_found' : found.length !== 1 ? 'ambiguous_target' :
        !supported(found[0]) ? 'unsupported_role' : found[0].disabled ? 'disabled_target' :
        blockedName(found[0].name, policy) ? 'reserved_target' : null;
      if (reason) { excluded.push({ control: clone(control), reason, matches: found.map(({ index, role, name, id, ancestors }) => ({ index, role, name, id, ancestors })) }); continue; }
      const entry = found[0];
      const duplicate = entries.filter(item => item.name === entry.name && supported(item)).length > 1;
      const qualifier = duplicate ? ` [${entry.role}, ${entry.id ? `ID: ${entry.id}, ` : ''}node ${entry.index}${entry.ancestors.length ? `, within ${entry.ancestors.at(-1).name || entry.ancestors.at(-1).index}` : ''}]` : '';
      const action = { op: control.op, name: entry.name, index: entry.index,
        identity: { role: entry.role, id: entry.id, ancestors: entry.ancestors },
        ...(control.expect ? { expect: clone(control.expect) } : {}),
        description: control.description ?? `${control.op === 'input' ? 'Ask Codex to enter text in' : 'Click'} ${entry.name}${qualifier}` };
      actions.push(action);
      onAction?.(action, control);
    } else if (control.op === 'scroll') {
      const names = [control.targetName, ...(control.targetAliases ?? [])].filter(Boolean);
      const found = names.length ? entries.filter(entry => names.includes(entry.name)) : [];
      if (names.length && found.length !== 1) { excluded.push({ control: clone(control), reason: found.length ? 'ambiguous_target' : 'target_not_found' }); continue; }
      actions.push({ op: 'scroll', direction: control.direction, amount: control.amount ?? 1,
        target: control.point ?? found[0]?.index,
        description: control.description ?? `Scroll ${control.direction}${names.length ? ` within ${control.targetName}` : ''}` });
    } else actions.push({ ...control, description: control.description ??
      (control.op === 'press' ? `Press ${control.key}` : control.op === 'back' ? 'Go back' : 'Reload page') });
  }
  return actions;
}

export function discoverActions(state, policy = {}, excluded = []) {
  const entries = parseState(state);
  const counts = new Map();
  const kind = entry => inputRoles.has(entry.role) ? 'input' : 'click';
  const key = entry => `${kind(entry)}:${entry.name}`;
  for (const entry of entries) {
    if (clickRoles.has(entry.role) || inputRoles.has(entry.role)) counts.set(key(entry), (counts.get(key(entry)) ?? 0) + 1);
  }
  const controls = [];
  for (const entry of entries) {
    if (!entry.name) continue;
    const relevant = policy.click === true || policy.input === true;
    const reason = entry.disabled ? 'disabled_target' : blockedName(entry.name, policy) ? 'reserved_target' :
      policy.allowNames?.length && !policy.allowNames.some(pattern => matches(entry.name, pattern)) ? 'outside_allow_names' :
      !clickRoles.has(entry.role) && !inputRoles.has(entry.role) ? 'unsupported_role' :
      counts.get(key(entry)) !== 1 && !policy.disambiguate ? 'ambiguous_target' : null;
    if (reason) { if (relevant) excluded.push({ source: 'discovery', index: entry.index, role: entry.role, name: entry.name, reason }); continue; }
    if (policy.click === true && clickRoles.has(entry.role)) controls.push({ op: 'click', name: entry.name, ...(policy.disambiguate ? { target: { index: entry.index } } : {}) });
    if (policy.input === true && inputRoles.has(entry.role)) controls.push({ op: 'input', name: entry.name, ...(policy.disambiguate ? { target: { index: entry.index } } : {}) });
  }
  for (const direction of policy.scrollDirections ?? []) {
    controls.push({ op: 'scroll', direction, amount: policy.scrollAmount ?? 1,
      targetName: policy.scrollTargetName, targetAliases: policy.scrollTargetAliases, point: policy.scrollPoint });
  }
  for (const key of policy.keys ?? []) controls.push({ op: 'press', key });
  if (policy.reload === true) controls.push({ op: 'reload' });
  if (policy.back === true) controls.push({ op: 'back' });
  return availableActions(state, controls, policy, excluded);
}

function checkState(state, allowedOrigins) {
  const url = state.match(/^Browser tab:.* URL: "([^"]+)"\./)?.[1];
  let origin;
  try { origin = new URL(url).origin; }
  catch { throw new SidebarError('unreadable_origin', 'Cannot establish the browser origin'); }
  if (!allowedOrigins.includes(origin)) throw new SidebarError('outside_origin', 'Browser left the authorized origins');
}

function validateTask(options) {
  const { goal, controls = [], policy, allowedOrigins, maxSteps, maxMs, minConfidence,
    decisionTimeoutMs, maxDecisionRetries, maxContextChars, waitPollMs, ready, effectTimeoutMs, contextScope } = options;
  if ((ready !== undefined && !validCondition(ready)) || !Number.isFinite(effectTimeoutMs) || effectTimeoutMs < 1 || effectTimeoutMs > 10000 || typeof goal !== 'string' || !goal.trim() || !Array.isArray(controls) ||
      (contextScope !== undefined && !validSelector(contextScope)) || !validFilter(options.filter) ||
      (!controls.length && !policy) || controls.some(control => !validateControl(control)) ||
      !Array.isArray(allowedOrigins) || !allowedOrigins.length || allowedOrigins.some(origin => {
        try { return !/^https?:/.test(origin) || new URL(origin).origin !== origin; } catch { return true; }
      }) || !Number.isInteger(maxSteps) || maxSteps < 1 || maxSteps > 30 ||
      !Number.isFinite(maxMs) || maxMs < 1 || maxMs > 45000 ||
      !Number.isFinite(minConfidence) || minConfidence < 0 || minConfidence > 1 ||
      !Number.isInteger(decisionTimeoutMs) || decisionTimeoutMs < 1000 || decisionTimeoutMs > 30000 ||
      !Number.isInteger(maxDecisionRetries) || maxDecisionRetries < 0 || maxDecisionRetries > 2 ||
      !Number.isInteger(maxContextChars) || maxContextChars < 1 || maxContextChars > 40000 ||
      !Number.isInteger(waitPollMs) || waitPollMs < 100 || waitPollMs > 5000) {
    throw new SidebarError('contract_error', 'Invalid sidebar task contract');
  }
}

async function execute(tab, action) {
  if (action.op === 'click') await tab.click(action.index);
  else if (action.op === 'scroll' && action.target !== undefined) await tab.scroll(action.target, action.direction, action.amount);
  else if (action.op === 'scroll') {
    for (let i = 0; i < action.amount; i++) await tab.pressKey(action.direction === 'down' ? 'PageDown' : 'PageUp');
  } else if (action.op === 'press') await tab.pressKey(action.key === 'Enter' ? 'Return' : action.key);
  else if (action.op === 'reload') await tab.reload();
  else if (action.op === 'back') await tab.back();
  else throw new SidebarError('contract_error', 'Action requires Codex');
}

// The host keeps the tab/session bindings across input and verification handoffs.
export function createSession(tab, defaults = {}) {
  const sharedSessionId = randomUUID();
  const sharedFilterState = { key: null, cursor: null };
  let viewTransitions = 0;
  let history = [];
  let runs = 0;
  let elapsedMs = 0;
  let lastStatus = null;
  let running = false;
  let cancelled = false;
  let controller;
  const handoffs = {};
  const rounds = [];
  const outcomes = [];
  const blockedTargets = new Set();
  const actionKey = action => JSON.stringify([action.op, action.index, action.identity, action.target, action.direction, action.key]);
  let pendingHandoff = null;
  let activeRunner = null;
  let activeRunnerToken = null;
  let operationToken = null;
  function decisionHistory() {
    const items = history.map(({ stateAfter, evidence, ...item }) => item);
    if (items.length <= 12) return items;
    const older = items.slice(0, -12);
    return [{ actor: 'session', kind: 'history_summary',
      earlierEvents: older.length,
      executedActions: older.filter(item => item.executed).length,
      hostActions: older.filter(item => item.actor === 'host' && item.kind === 'action').length,
      rejectedVerifications: older.filter(item => item.reason === 'verification_rejected').length },
    ...items.slice(-12)];
  }
  function safeFailure(stage, error) {
    const handoff = errorCode(error, `${stage}_error`);
    const result = { status: 'blocked', handoff,
      error: errorText(handoff) };
    lastStatus = result.status;
    pendingHandoff = handoff;
    handoffs[handoff] = (handoffs[handoff] ?? 0) + 1;
    history.push({ actor: 'host', kind: 'error', reason: handoff, executed: false,
      at: new Date().toISOString() });
    outcomes.push({ run: runs, status: result.status, handoff, at: new Date().toISOString() });
    return { ...result, sessionMetrics: metrics() };
  }
  function lastEvent() {
    const last = history.at(-1);
    return last && { actor: last.actor, kind: last.kind, choice: last.choice,
      action: last.action, reason: last.reason, detail: last.detail,
      accepted: last.accepted, confidence: last.confidence, executed: last.executed };
  }
  function metrics() {
    return { backend: 'codex-sidebar', runs, viewTransitions,
      apiRequests: rounds.filter(item => item.requestSubmitted).length,
      apiResponses: rounds.filter(item => item.responseReceived).length,
      apiSuccessRate: rounds.some(item => item.requestSubmitted) ? rounds.filter(item => item.responseReceived).length / rounds.filter(item => item.requestSubmitted).length : null,
      browserTaskVerified: lastStatus === 'verified',
      decisions: history.filter(item => item.actor === 'jev').length,
      executedActions: history.filter(item => item.actor === 'jev' && item.executed).length,
      hostActions: history.filter(item => item.actor === 'host' && item.kind === 'action').length,
      hostActionCoverage: 'Only wrapped or explicitly recorded actions; direct tab calls are not observed',
      verificationAccepted: history.filter(item => item.kind === 'verification' && item.accepted).length,
      verificationRejected: history.filter(item => item.reason === 'verification_rejected').length,
      failedDecisions: history.filter(item => item.choice === 'ERROR').length,
      apiMs: history.reduce((sum, item) => sum + (item.apiMs ?? 0), 0), elapsedMs,
      internalContinuations: outcomes.filter(item => item.internalContinuation).length,
      handoffs: { ...handoffs } };
  }
  return {
    metrics,
    history: () => clone(history),
    cancel() { cancelled = true; controller?.abort(); },
    recordHostAction(note) {
      if (running || activeRunner || operationToken) throw new SidebarError('session_busy', 'Wait for the Jev runner before recording a host action');
      if (typeof note !== 'string' || !note || note.length > 2000) throw new SidebarError('contract_error', 'Invalid host action note');
      history.push({ actor: 'host', kind: 'action', handoff: pendingHandoff, action: note, outcome: 'host_reported', at: new Date().toISOString() });
      blockedTargets.clear();
      pendingHandoff = null;
      lastStatus = 'host_action_recorded';
    },
    async hostAction(note, action) {
      if (running || activeRunner || operationToken) throw new SidebarError('session_busy', 'Wait for the Jev runner before host actions');
      if (typeof note !== 'string' || !note || note.length > 2000 || typeof action !== 'function') throw new SidebarError('contract_error', 'Invalid host action');
      const record = { actor: 'host', kind: 'action', action: note, handoff: pendingHandoff, executed: false, at: new Date().toISOString() };
      history.push(record);
      pendingHandoff = null;
      lastStatus = 'host_action';
      running = true;
      try {
        const result = await action(tab);
        record.executed = true;
        blockedTargets.clear();
        record.stateAfter = await tab.getAXState({ emit: false, disableDiffing: true });
        return result;
      } catch (error) { record.reason = record.executed ? 'observation_error' : 'host_action_error'; throw error; }
      finally { running = false; }
    },
    recordVerification({ accepted, reason, evidence }, token) {
      if (running || activeRunner && token !== activeRunnerToken ||
          operationToken && token !== operationToken) throw new SidebarError('session_busy', 'Wait for the Jev runner before verification');
      if (pendingHandoff !== 'verify' || typeof accepted !== 'boolean' || typeof reason !== 'string' || !reason.trim() || typeof evidence !== 'string' || !evidence.trim())
        throw new SidebarError('contract_error', 'Verification requires a pending VERIFY, reason and fresh evidence');
      history.push({ actor: 'host', kind: 'verification', accepted, reason: accepted ? 'verification_accepted' : 'verification_rejected', detail: reason, evidence, at: new Date().toISOString() });
      lastStatus = accepted ? 'verified' : 'verification_rejected';
      pendingHandoff = null;
    },
    async keepOpen({ done = false } = {}) {
      if (running || activeRunner || operationToken) throw new SidebarError('session_busy', 'Wait for the Jev runner before marking the tab');
      if (done) await tab.markDeliverable();
      else await tab.markHandoff();
    },
    async saveLog(path) {
      if (running || activeRunner || operationToken) throw new SidebarError('session_busy', 'Wait for the Jev runner before saving');
      if (!isAbsolute(path)) throw new SidebarError('contract_error', 'Log path must be absolute');
      const file = await open(path, 'wx', 0o600);
      try { await file.writeFile(JSON.stringify({ version: 2, tabId: tab.id,
        status: lastStatus, metrics: metrics(), history, rounds, outcomes }, null, 2)); }
      finally { await file.close(); }
    },
    async runPlan(stages, planOptions = {}) {
      if (activeRunner || running || operationToken) return { status: 'blocked', handoff: 'session_busy',
        error: 'A Jev runner is already active', sessionMetrics: metrics(), steps: [] };
      const steps = [];
      const token = Symbol('jev-plan');
      operationToken = token;
      try {
        if (!planOptions || typeof planOptions !== 'object' || Array.isArray(planOptions)) {
          throw new SidebarError('contract_error', 'Invalid sidebar plan options');
        }
        const allowedOrigins = planOptions.allowedOrigins ?? defaults.allowedOrigins;
        if (!Array.isArray(stages) || !stages.length || stages.length > 8 ||
            stages.some(stage => !stage || typeof stage !== 'object' || !stage.task ||
              !['function', 'object'].includes(typeof stage.task) || typeof stage.verify !== 'function') ||
            !Array.isArray(allowedOrigins) || !allowedOrigins.length) {
          throw new SidebarError('contract_error', 'Invalid sidebar plan');
        }
        for (const stage of stages) {
          const freshState = await tab.getAXState({ emit: false, disableDiffing: true });
          checkState(freshState, allowedOrigins);
          const stageTask = typeof stage.task === 'function' ? await stage.task(freshState) : stage.task;
          if (!stageTask || typeof stageTask !== 'object' ||
              stageTask.allowedOrigins !== undefined &&
                (!Array.isArray(stageTask.allowedOrigins) ||
                  stageTask.allowedOrigins.some(origin => !allowedOrigins.includes(origin)))) {
            throw new SidebarError('contract_error', 'Invalid sidebar plan stage');
          }
          const result = await this.runCompact({ ...stageTask,
            allowedOrigins: stageTask.allowedOrigins ?? allowedOrigins }, { verify: stage.verify, _token: token });
          steps.push(result);
          if (result.status !== 'verified') return { status: result.status,
            failedStep: steps.length - 1, steps, sessionMetrics: metrics() };
        }
        return { status: 'verified', steps, sessionMetrics: metrics() };
      } catch (error) {
        const result = safeFailure('plan', error);
        steps.push(result);
        return { ...result, failedStep: steps.length - 1, steps };
      } finally {
        operationToken = null;
      }
    },
    async runCompact(task, compactOptions = {}) {
      const { verify, _token } = compactOptions && typeof compactOptions === 'object' ? compactOptions : {};
      if (running || activeRunner && _token !== activeRunnerToken ||
          operationToken && _token !== operationToken) return { status: 'blocked', handoff: 'session_busy',
        error: 'A Jev runner is already active', sessionMetrics: metrics(), lastEvent: lastEvent() };
      const token = _token ?? Symbol('jev-compact');
      const ownsOperation = !operationToken;
      if (ownsOperation) operationToken = token;
      try {
        if (!compactOptions || typeof compactOptions !== 'object' || Array.isArray(compactOptions)) {
          throw new SidebarError('contract_error', 'Invalid compact run options');
        }
        if (verify !== undefined && typeof verify !== 'function') throw new SidebarError('contract_error', 'Verification must be a function');
        const result = await this.run(task, token);
        if (result.status === 'needs_verification' && verify) {
          // This VERIFY is consumed by the host-defined callback inside the
          // same call. It did not interrupt the runner or require a model turn.
          handoffs.verify -= 1;
          if (!handoffs.verify) delete handoffs.verify;
          if (outcomes.at(-1)) outcomes.at(-1).internalVerification = true;
          try {
            const freshState = await tab.getAXState({ emit: false, disableDiffing: true });
            checkState(freshState, task.allowedOrigins ?? defaults.allowedOrigins);
            const verdict = await verify(freshState);
            if (verdict?.accepted) {
              const finalState = await tab.getAXState({ emit: false, disableDiffing: true });
              checkState(finalState, task.allowedOrigins ?? defaults.allowedOrigins);
              if (finalState !== freshState) throw new SidebarError('verification_stale', 'Browser state changed during verification');
            }
            this.recordVerification(verdict, token);
            result.status = verdict.accepted ? 'verified' : 'verification_rejected';
            result.handoff = null;
            if (!verdict.accepted) handoffs.verification_rejected =
              (handoffs.verification_rejected ?? 0) + 1;
            result.sessionMetrics = metrics();
          } catch (error) { return { ...safeFailure('verification', error), lastEvent: lastEvent() }; }
        }
        const { history: _history, rounds: _rounds, state, ...summary } = result;
        return { ...summary, stateHeader: state?.split('\n')[0],
          ...(result.handoff && result.handoff !== 'verify' ? { state } : {}),
          lastEvent: lastEvent() };
      } catch (error) {
        return { ...safeFailure('compact', error), lastEvent: lastEvent() };
      } finally { if (ownsOperation) operationToken = null; }
    },
    start(task, startOptions = {}) {
      const { verify, maxTotalSteps = 120, maxTotalMs = 600000 } =
        startOptions && typeof startOptions === 'object' ? startOptions : {};
      if (activeRunner || running || operationToken) return { wait: async () => ({ status: 'blocked', handoff: 'session_busy',
        error: 'A Jev runner is already active', sessionMetrics: metrics() }), cancel() {} };
      let chunks = 0;
      let latest = null;
      let finalOutcome = null;
      let completed = false;
      let waiting = false;
      let activeMs = 0;
      let emptyChunks = 0;
      const initialRounds = rounds.length;
      const session = this;
      const token = Symbol('jev-runner');
      const runningSnapshot = extra => ({ status: 'running', handoff: null,
        sessionMetrics: metrics(), chunks, lastEvent: lastEvent(), ...extra });
      const complete = outcome => {
        finalOutcome = outcome;
        completed = true;
        activeRunner = null;
        activeRunnerToken = null;
        return { ...outcome, chunks };
      };
      const runner = {
        cancel() { session.cancel(); },
        async wait(waitOptions = {}) {
          if (completed) return { ...finalOutcome, chunks };
          const timeoutMs = waitOptions && typeof waitOptions === 'object' ?
            waitOptions.timeoutMs ?? 45000 : NaN;
          if (!Number.isFinite(timeoutMs) || timeoutMs < 1 || timeoutMs > 55000) {
            return runningSnapshot({ waitError: 'Invalid runner wait timeout' });
          }
          if (waiting) return runningSnapshot({ waitError: 'A runner wait is already active' });
          waiting = true;
          const waitStarted = performance.now();
          try {
            if (!startOptions || typeof startOptions !== 'object' || Array.isArray(startOptions) ||
                verify !== undefined && typeof verify !== 'function' ||
                !Number.isInteger(maxTotalSteps) || maxTotalSteps < 1 || maxTotalSteps > 1000 ||
                !Number.isFinite(maxTotalMs) || maxTotalMs < 1 || maxTotalMs > 3600000) {
              throw new SidebarError('contract_error', 'Invalid Jev runner options');
            }
            while (true) {
              const spentThisWait = performance.now() - waitStarted;
              const remainingSteps = maxTotalSteps - (rounds.length - initialRounds);
              const remainingTotalMs = maxTotalMs - activeMs - spentThisWait;
              if (remainingSteps <= 0 || remainingTotalMs < 1) {
                lastStatus = 'limit_reached'; pendingHandoff = 'autonomy_limit';
                handoffs.autonomy_limit = (handoffs.autonomy_limit ?? 0) + 1;
                outcomes.push({ run: runs, status: lastStatus, handoff: pendingHandoff, at: new Date().toISOString() });
                return complete({ ...latest, status: 'limit_reached', handoff: 'autonomy_limit',
                  sessionMetrics: metrics(), lastEvent: lastEvent() });
              }
              const remainingWaitMs = timeoutMs - spentThisWait;
              if (remainingWaitMs <= 2000) return runningSnapshot();
              if (chunks && ['step_limit', 'budget'].includes(latest?.handoff)) {
                const previous = outcomes.at(-1);
                if (previous && previous.run === runs) previous.internalContinuation = true;
              }
              const before = metrics().executedActions, beforeViews = viewTransitions;
              latest = await session.runCompact({ ...task,
                ...(chunks ? { ready: undefined } : {}),
                maxSteps: Math.min(task?.maxSteps ?? defaults.maxSteps ?? 12, remainingSteps),
                maxMs: Math.min(task?.maxMs ?? defaults.maxMs ?? 45000,
                  remainingTotalMs, remainingWaitMs - 750) }, { verify, _token: token });
              chunks += 1;
              if (!['step_limit', 'budget'].includes(latest.handoff)) return complete(latest);
              emptyChunks = metrics().executedActions === before && viewTransitions === beforeViews ? emptyChunks + 1 : 0;
              if (emptyChunks >= 3) {
                lastStatus = 'no_progress'; pendingHandoff = 'runner_stalled';
                handoffs.runner_stalled = (handoffs.runner_stalled ?? 0) + 1;
                outcomes.push({ run: runs, status: lastStatus, handoff: pendingHandoff, at: new Date().toISOString() });
                return complete({ ...latest, status: 'no_progress', handoff: 'runner_stalled',
                  sessionMetrics: metrics(), lastEvent: lastEvent() });
              }
            }
          } catch (error) { return complete({ ...safeFailure('runner', error), lastEvent: lastEvent() }); }
          finally { activeMs += performance.now() - waitStarted; waiting = false; }
        },
      };
      activeRunner = runner;
      activeRunnerToken = token;
      return runner;
    },
    async run(task, token) {
      if (running || activeRunner && token !== activeRunnerToken ||
          operationToken && token !== operationToken) throw new SidebarError('session_busy', 'Sidebar session is already running');
      const options = { maxSteps: 12, maxMs: 45000, minConfidence: 0.65,
        decisionTimeoutMs: 20000, maxDecisionRetries: 1, maxContextChars: 40000,
        waitPollMs: 750, effectTimeoutMs: 4000, filter: false, controls: [], policy: {}, ...defaults, ...task };
      validateTask(options);
      // The host can supply exact text without placing the literal in action
      // candidates or history. Subsequent page observations may show its value.
      const inputValues = new WeakMap();
      const valuesByControl = new WeakMap();
      const publicControls = options.controls.map(control => {
        if (control.op !== 'input' || control.value === undefined) return control;
        const { value, ...publicControl } = control;
        publicControl.description ??= `Enter host-provided text in ${control.name}`;
        valuesByControl.set(publicControl, value);
        return publicControl;
      });
      running = true;
      controller = new AbortController();
      const started = performance.now();
      const remaining = () => options.maxMs - (performance.now() - started);
      let state = '';
      let retries = 0;
      let waits = 0;
      let phase = 'observation';
      let filterCursor = sharedFilterState.cursor;
      const finish = (status, handoff = null, details = {}) => {
        const autoContinue = !!activeRunner && ['step_limit', 'budget'].includes(handoff);
        lastStatus = status;
        pendingHandoff = autoContinue ? null : handoff;
        outcomes.push({ run: runs, status, handoff, internalContinuation: false,
          stateSummary: state.split('\n')[0], at: new Date().toISOString() });
        if (rounds.at(-1)?.run === runs) rounds.at(-1).outcome = { status, handoff };
        if (handoff && !autoContinue) handoffs[handoff] = (handoffs[handoff] ?? 0) + 1;
        elapsedMs += Math.round(performance.now() - started);
        return { status, handoff, state, ...details, history: clone(history), rounds: clone(rounds), sessionMetrics: metrics() };
      };
      const observe = async () => {
        phase = 'observation';
        const fresh = await tab.getAXState({ emit: false, disableDiffing: true });
        checkState(fresh, options.allowedOrigins);
        state = fresh;
        return state;
      };
      try {
        runs += 1;
        if (cancelled) return finish('cancelled', 'cancelled');
        await observe();
        if (options.ready && !conditionMatches(state, options.ready)) {
          const result = await waitForState(tab, { ...options.ready, allowedOrigins: options.allowedOrigins,
            timeoutMs: Math.max(1, Math.min(options.effectTimeoutMs, remaining())), pollMs: options.waitPollMs,
            signal: controller.signal });
          state = result.state;
          if (cancelled) return finish('cancelled', 'cancelled');
          if (result.status !== 'matched') return finish('blocked', result.handoff ?? 'form_not_ready');
        }
        for (let step = 0; step < options.maxSteps; step++) {
          if (cancelled) return finish('cancelled', 'cancelled');
          if (remaining() <= 0) return finish('budget', 'budget');
          phase = 'candidates';
          const seen = new Set();
          const excluded = [];
          const allActions = [...availableActions(state, publicControls, options.policy, excluded,
            (action, control) => {
              if (valuesByControl.has(control)) inputValues.set(action, valuesByControl.get(control));
            }), ...discoverActions(state, { ...options.policy, ...(options.filter && options.filter.level !== 'off' ? { disambiguate: true } : {}) }, excluded)]
            .filter(action => {
              const key = JSON.stringify([action.op, action.index, action.target, action.direction, action.amount, action.key]);
              if (blockedTargets.has(actionKey(action))) { excluded.push({ control: action, reason: 'previous_action_blocked' }); return false; }
              if (seen.has(key)) return false;
              seen.add(key); return true;
            });
          const scoped = decisionState(state, options.contextScope);
          if (scoped.error) return finish('host_required', scoped.error);
          const visible = new Set(parseState(scoped.state).map(node => node.index));
          const permitted = allActions.filter(action => {
            const targetIndex = action.index ?? (action.op === 'scroll' && Number.isInteger(action.target) ? action.target : undefined);
            return targetIndex === undefined || visible.has(targetIndex);
          });
          const filterKey = JSON.stringify([options.goal, options.filter, scoped.state,
            permitted.map(action => [action.op, action.index, action.target, action.description])]);
          if (sharedFilterState.key !== filterKey || !filterCursor) {
            filterCursor = { level: options.filter && options.filter?.level !== 'off' ? options.filter.level ?? 'focused' : 'off',
              actionPage: 0, evidencePage: 0, operation: null, groupId: null };
            sharedFilterState.key = filterKey; sharedFilterState.cursor = filterCursor;
          }
          let view, size = options.maxContextChars;
          for (let attempt = 0; attempt < 5; attempt++) {
            view = filterDecision({ state: scoped.state, actions: permitted, goal: options.goal,
              level: filterCursor.level, page: filterCursor.actionPage, contextPage: filterCursor.evidencePage,
              operation: filterCursor.operation, maxChars: size, maxRequestChars: options.maxContextChars, minConfidence: options.minConfidence, inputBindings: inputValues,
              sessionId: sharedSessionId, runId: `${sharedSessionId}:${runs}`,
              observationId: `${sharedSessionId}:${runs}:${step}`, remainingMs: remaining(), remainingActions: options.maxSteps - step });
            if (view.error) break;
            const chars = JSON.stringify(buildDecisionRequest({ ...options, state: view.state,
              actions: view.actions, history: decisionHistory(), plan: view.plan })).length;
            if (chars <= options.maxContextChars || filterCursor.level === 'off') break;
            size = Math.min(size - 1, view.state.length - (chars - options.maxContextChars) - 256);
            if (size < 256) { view = { error: 'context_limit' }; break; }
          }
          const actions = view.actions ?? [];
          const round = { run: runs, step, stateSummary: { header: state.split('\n')[0], chars: state.length, nodes: parseState(state).length },
            actions: clone(actions), excluded, filter: view.details, sharedPlan: view.plan,
            requestAttempted: false, requestSubmitted: false, responseReceived: false };
          rounds.push(round);
          if (view.error) return finish('host_required', view.error);
          round.decisionStateSummary = { chars: view.state.length, nodes: parseState(view.state).length };
          phase = 'decision';
          let decision;
          const decisionStarted = performance.now();
          try {
            round.requestAttempted = true;
            decision = await decide({ ...options, state: view.state, actions, plan: view.plan, decisionBindings: view.decisionBindings,
              history: decisionHistory(),
              onRequest: () => { round.requestSubmitted = true; },
              onResponse: () => { round.responseReceived = true; },
              timeoutMs: Math.max(1, Math.min(options.decisionTimeoutMs, Math.floor(remaining()))), signal: controller.signal });
          } catch (error) {
            const reason = errorCode(error, 'decision_error');
            round.error = reason;
            history.push({ actor: 'jev', choice: 'ERROR', reason, executed: false,
              apiMs: Math.round(performance.now() - decisionStarted) });
            if (reason === 'transport_error' && retries++ < options.maxDecisionRetries && remaining() >= 1000) {
              await observe(); step -= 1; continue;
            }
            return finish(cancelled ? 'cancelled' : reason === 'context_limit' ? 'host_required' : 'decision_error', reason,
              { error: errorText(reason) });
          }
          retries = 0;
          const record = { actor: 'jev', provider: decision.provider, model: decision.model,
            choice: decision.choice, confidence: decision.confidence, apiMs: decision.apiMs,
            action: decision.action?.description ?? decision.choice, executed: false };
          const before = state;
          const previous = history.at(-1);
          history.push(record);
          round.decision = record;
          await observe();
          if (cancelled) return finish('cancelled', 'cancelled');
          if (remaining() <= 0) { record.reason = 'budget'; return finish('budget', 'budget'); }
          if (state !== before) { record.reason = 'stale_state'; continue; }
          const widen = () => {
            if (options.filter?.autoFallback === false || !['focused', 'balanced'].includes(filterCursor.level)) return false;
            filterCursor = { ...filterCursor, level: filterCursor.level === 'focused' ? 'balanced' : 'full', actionPage: 0, evidencePage: 0 };
            sharedFilterState.cursor = filterCursor; viewTransitions++;
            return true;
          };
          if (decision.choice === 'HOST') { if (widen()) continue; return finish('host_required', 'host'); }
          if (decision.choice === 'VERIFY') return finish('needs_verification', 'verify');
          if (decision.confidence < options.minConfidence) { if (widen()) continue; return finish('low_confidence', 'low_confidence'); }
          if (decision.action?.op === 'view') { filterCursor = { ...decision.action.cursor }; sharedFilterState.cursor = filterCursor; viewTransitions++; continue; }
          if (decision.choice === 'WAIT') {
            record.reason = 'wait';
            if (++waits >= 3) return finish('loading_timeout', 'loading_timeout');
            await new Promise(resolve => setTimeout(resolve, Math.min(options.waitPollMs, Math.max(0, remaining()))));
            await observe(); continue;
          }
          waits = 0;
          if (decision.action.op === 'input' && !inputValues.has(decision.action)) return finish('host_required', 'text_input',
            { target: { index: decision.action.index, name: decision.action.name } });
          if (previous?.noEffect && previous.action === record.action) return finish('no_progress', 'no_progress');
          phase = 'action';
          try {
            if (decision.action.op === 'input') await tab.setValue(decision.action.index, inputValues.get(decision.action));
            else await execute(tab, decision.action);
          }
          catch {
            record.reason = 'action_error';
            blockedTargets.add(actionKey(decision.action));
            return finish('action_error', 'action_error', { error: 'Browser action failed; inspect the page before retrying' });
          }
          record.executed = true;
          filterCursor.actionPage = 0; filterCursor.evidencePage = 0; filterCursor.operation = null;
          await observe();
          if (decision.action.expect) {
            const result = await waitForState(tab, { ...decision.action.expect, allowedOrigins: options.allowedOrigins,
              timeoutMs: Math.max(1, Math.min(options.effectTimeoutMs, remaining())), pollMs: options.waitPollMs,
              signal: controller.signal });
            state = result.state;
            if (cancelled) return finish('cancelled', 'cancelled');
            record.effect = result.status;
            if (result.status !== 'matched') { blockedTargets.add(actionKey(decision.action)); record.reason = result.handoff ?? 'expected_effect_missing'; return finish('blocked', record.reason); }
          }
          if (state === before) {
            if (decision.action.op === 'scroll') record.effectNeedsVisualVerification = true;
            else { record.noEffect = true; blockedTargets.add(actionKey(decision.action)); return finish('no_progress', 'no_progress'); }
          }
        }
        return finish('step_limit', 'step_limit');
      } catch (error) {
        const reason = errorCode(error, `${phase}_error`);
        return finish('blocked', reason, { error: errorText(reason) });
      } finally { running = false; controller = undefined; }
    },
  };
}

export async function waitForState(tab, { allowedOrigins, includes = [], excludes = [], timeoutMs = 30000, pollMs = 750, signal }) {
  if (!Array.isArray(allowedOrigins) || !allowedOrigins.length || !Array.isArray(includes) || !Array.isArray(excludes) ||
      !Number.isFinite(timeoutMs) || timeoutMs < 1 || timeoutMs > 45000 || !Number.isFinite(pollMs) || pollMs < 100 || pollMs > 5000) {
    throw new SidebarError('contract_error', 'Invalid wait contract');
  }
  const started = performance.now();
  let state = '';
  try {
    while (performance.now() - started < timeoutMs) {
          if (signal?.aborted) return { status: 'cancelled', handoff: 'cancelled', state };
      const fresh = await tab.getAXState({ emit: false, disableDiffing: true });
      checkState(fresh, allowedOrigins);
      state = fresh;
      if (signal?.aborted) return { status: 'cancelled', handoff: 'cancelled', state };
      if (includes.every(value => state.includes(value)) && excludes.every(value => !state.includes(value))) return { status: 'matched', state };
      await new Promise(resolve => {
        const onAbort = () => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); resolve(); };
        const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); },
          Math.min(pollMs, Math.max(0, timeoutMs - (performance.now() - started))));
        signal?.addEventListener('abort', onAbort, { once: true });
        if (signal?.aborted) onAbort();
      });
    }
    return { status: 'timeout', state };
  } catch (error) {
    return { status: 'blocked', handoff: errorCode(error, 'observation_error'), state };
  }
}
