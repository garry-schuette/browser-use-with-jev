// CUA observation/parameter adapter. Filtering algorithms live in shared_core.
export { filterLevels } from '../../src/browser_use_with_jev/shared_core/index.mjs';
import { filterLevels, prepare, renderEvidence } from '../../src/browser_use_with_jev/shared_core/index.mjs';
import { randomUUID } from 'node:crypto';

export function parseAXState(state) {
  const entries = [], stack = [], lines = state.split('\n');
  for (const [lineNumber, line] of lines.entries()) {
    const match = line.trim().match(/^(\d+) (search text field|text entry area|text field|text area|combo box|pop up button|content list|radio button|menu item|[\w]+)(?: \(([^)]*)\))?(?: (?:Description:\s*)?(.*)|(,\s*(?:Value|ID|URL|Help|Secondary Actions):.*))?$/);
    if (!match) continue;
    const indent = line.length - line.trimStart().length;
    while (stack.length && stack.at(-1).indent >= indent) stack.pop();
    const tail = (match[4] ?? match[5] ?? '').replace(/^,\s*(?=(?:Value|ID|URL|Help|Secondary Actions):)/, '');
    const id = tail.match(/(?:^|,\s*)ID: ([^,]*)/)?.[1]?.trim();
    let name = tail.replace(/,\s*(?:Value|ID|URL|Help|Secondary Actions):[\s\S]*$/, '').trim();
    if (/^(?:Value|ID|URL|Help):(?:\s|$)/.test(name)) name = id ?? '';
    const entry = {
      index: Number(match[1]), role: match[2].replace(/^search /, '').replace(/\s/g, '').toLowerCase(),
      name, id, indent, lineNumber,
      // Adapter inability applies to this node only. A real disabled ancestor
      // still disables its entire subtree; an unsupported listbox option must
      // not disable an independently executable link inside it.
      disabled: /disabled|unavailable/i.test(match[3] ?? '') || stack.some(item => item.subtreeDisabled),
      subtreeDisabled: /disabled|unavailable/i.test((match[3] ?? '').replace(/adapter unavailable/gi, '')) || stack.some(item => item.subtreeDisabled),
      ancestors: stack.map(({ index, role, name, id }) => ({ index, role, name, id })),
    };
    entries.push(entry); stack.push(entry);
  }
  for (let i = 0; i < entries.length; i++) {
    entries[i].endLine = entries[i + 1]?.lineNumber ?? lines.length;
    entries[i].raw = lines.slice(entries[i].lineNumber, entries[i].endLine).join('\n').trimEnd();
  }
  return entries;
}

export function matchesAXSelector(entry, selector) {
  return Object.entries(selector).every(([key, value]) => entry[key] ===
    (key === 'role' ? value.replace(/\s/g, '').toLowerCase() : value));
}

export function scopeAXState(state, scope) {
  if (!scope) return { state };
  const entries = parseAXState(state), found = entries.filter(entry => matchesAXSelector(entry, scope));
  if (found.length !== 1) return { error: found.length ? 'context_scope_ambiguous' : 'context_scope_not_found' };
  const entry = found[0], start = entries.indexOf(entry);
  // Multiline text/code may contain blank or unindented lines. Only a parsed AX
  // sibling/ancestor ends a subtree, not the indentation of those payload lines.
  const next = entries.slice(start + 1).find(node => !node.ancestors.some(parent => parent.index === entry.index));
  return { state: [state.split('\n')[0], ...state.split('\n').slice(entry.lineNumber, next?.lineNumber)].join('\n') };
}

export function validFilter(value) {
  return value === undefined || value === false || value && typeof value === 'object' &&
    !Array.isArray(value) && Object.keys(value).every(key => ['level', 'autoFallback'].includes(key)) &&
    (value.level === undefined || [...filterLevels, 'off'].includes(value.level)) &&
    (value.autoFallback === undefined || typeof value.autoFallback === 'boolean');
}

export function frameFromAX(state, actions, {
  goal = 'Select the next observed action', runId = randomUUID(), revision = '1', sessionId = runId,
  observationId = randomUUID(), maxChars = 40000, minConfidence = 0.65, inputBindings = new WeakMap(), remainingMs = 45000, remainingActions = 12,
} = {}) {
  const entries = parseAXState(state), known = new Set(entries.map(e => e.index));
  const tabId = state.match(/^Browser tab: ([^,]+)/)?.[1] ?? 'active';
  const url = state.match(/^Browser tab:.* URL: "([^"]+)"\./)?.[1] ?? '';
  const title = state.match(/^Browser tab:.* Title: "([^"]+)"/)?.[1] ?? '';
  const evidence = entries.map((entry, order) => ({ id: `e:${entry.index}`, documentId: 'document',
    nodeIds: [`n:${entry.index}`], kind: entry.role === 'heading' ? 'heading' :
      ['text', 'container'].includes(entry.role) ? 'body' : 'control', text: entry.raw, order }));
  // Unindexed leading evidence is retained too, rather than silently discarded.
  const leading = state.split('\n').slice(1, entries[0]?.lineNumber ?? undefined).join('\n');
  if (leading) evidence.unshift({ id: 'e:leading', documentId: 'document', nodeIds: [], kind: 'body', text: leading, order: -1 });
  // Schema order is a nonnegative document-order ordinal.
  evidence.forEach((e, i) => { e.order = i; });
  const nodes = entries.map(entry => ({ id: `n:${entry.index}`, documentId: 'document',
    parentId: entry.ancestors.length ? `n:${entry.ancestors.at(-1).index}` : null,
    role: entry.role, name: entry.name, state: { disabled: entry.disabled }, evidenceIds: [`e:${entry.index}`] }));
  const bindings = new Map();
  const candidates = actions.map((action, i) => {
    const id = `a${i}`;
    const targetIndex = action.index ?? (action.op === 'scroll' && Number.isInteger(action.target) ? action.target : undefined);
    if (targetIndex !== undefined && !known.has(targetIndex)) throw new Error('candidate_outside_observation');
    const node = targetIndex !== undefined ? `n:${targetIndex}` : null;
    const operation = action.op === 'scroll' ? `scroll_${action.direction}` :
      ['click', 'input', 'select', 'back', 'reload', 'wait'].includes(action.op) ? action.op : `custom:${action.op ?? 'action'}`;
    bindings.set(id, action);
    const handoff = action.op === 'input' && !inputBindings.has(action);
    return { id, kind: handoff ? 'handoff' : 'action', operation, label: action.description, terms: [action.name ?? action.option ?? action.description],
      evidenceIds: node ? [`e:${targetIndex}`] : [], target: node ? { kind: 'node', id: node } : { kind: 'session', id: sessionId },
      ...(handoff ? { reason: 'text_input' } : { bindingRef: `binding:${observationId}:${id}`,
        guard: { mode: 'strict_observation', dependencyNodeIds: [] } }) };
  });
  return { bindings, frame: {
    task: { runId, revision, goal, constraints: [], memoryBlocks: [], acceptanceRef: 'host:sidebar-verifier' },
    observation: { id: observationId, backend: 'cua-ax', sessionId, tabId,
      sourceRef: `raw:${observationId}`, documents: [{ id: 'document', tabId, parentId: null, url, title }],
      tabs: [{ id: tabId, url, title }], nodes, evidence,
      coverage: { scopeId: 'host-observation', completeness: 'unknown' } },
    candidateSet: { id: `pool:${observationId}`, observationId, candidates },
    policy: { profile: 'sidebar-v1', minConfidence },
    budget: { remainingMs: Math.max(0, Math.floor(remainingMs)), remainingActions, remainingRequests: 64,
      request: { maxSize: maxChars, unit: 'utf16_code_units', maxChoicesPerQuestion: 255, maxQuestions: 1 } },
  } };
}

export function filterDecision({ state, actions, goal, level = 'focused', page = 0,
  contextPage = 0, operation = null, maxChars = 24000, maxRequestChars = maxChars, minConfidence = 0.65, inputBindings, runId, sessionId, observationId, remainingMs, remainingActions }) {
  try {
    const { frame, bindings } = frameFromAX(state, actions, { goal, maxChars: maxRequestChars, minConfidence, inputBindings, runId, sessionId, observationId, remainingMs, remainingActions });
    const cursor = { level, actionPage: page, evidencePage: contextPage, operation, groupId: null };
    const { plan, projection } = prepare(frame, cursor, { maxChars: maxChars - state.split('\n')[0].length });
    const decisionBindings = new Map();
    const offered = plan.questions[0].options.filter(o => !['HOST', 'VERIFY', 'WAIT'].includes(o.id)).map(option => {
      const action = option.target.kind === 'candidate' ? bindings.get(option.target.candidateId) :
        { op: 'view', cursor: option.target.cursor, description: option.label };
      decisionBindings.set(option.id, action);
      return action;
    });
    const projected = level === 'off' ? state : [state.split('\n')[0],
      `[AX projection: ${level}; omitted content is NOT evidence of absence. Use broader-context/action/evidence-page options when needed.]`,
      renderEvidence(frame.observation, projection.view)].join('\n');
    return { state: projected, actions: offered, frame, plan, projection, decisionBindings,
      details: { ...projection.details, omittedNodes: frame.observation.nodes.length - (projection.details.shownNodes ?? frame.observation.nodes.length), chars: projected.length } };
  } catch (error) {
    return { error: ['context_limit', 'candidate_limit'].includes(error.code) ? error.code : 'contract_error' };
  }
}


export { sidebarTerminals } from '../../src/browser_use_with_jev/shared_core/index.mjs';
