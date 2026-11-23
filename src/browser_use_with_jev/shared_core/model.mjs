// Shared-core v1: JSON-only, immutable inputs; no browser, network or filesystem.
export const version = '1.0-draft';
export class CoreError extends Error {
  constructor(code) { super(code); this.code = code; }
}
export function invariant(value, code = 'contract_error') {
  if (!value) throw new CoreError(code);
}
export function indexBy(items) {
  invariant(Array.isArray(items));
  const result = new Map();
  for (const item of items) {
    invariant(item && typeof item.id === 'string' && item.id.length && !result.has(item.id));
    result.set(item.id, item);
  }
  return result;
}
export function basisOf(frame) {
  return { runId: frame.task.runId, taskRevision: frame.task.revision,
    observationId: frame.observation.id, candidateSetId: frame.candidateSet.id };
}
export const initialCursor = () => ({ level: 'focused', operation: null,
  actionPage: 0, evidencePage: 0, groupId: null });
export function validateFrame(frame) {
  invariant(frame && frame.task?.goal && frame.task.acceptanceRef && frame.task.runId && frame.task.revision);
  const observation = frame.observation;
  invariant(['cua-ax', 'cua-dom', 'browser-use'].includes(observation?.backend));
  invariant(observation.id === frame.candidateSet?.observationId);
  invariant(observation.sessionId && observation.tabId && observation.coverage?.scopeId);
  const nodes = indexBy(observation.nodes), evidence = indexBy(observation.evidence);
  const documents = indexBy(observation.documents), tabs = indexBy(observation.tabs);
  invariant(tabs.has(observation.tabId));
  const tree = (items, parentCheck) => {
    for (const node of items.values()) {
      const seen = new Set([node.id]); let parent = node.parentId;
      while (parent !== null) {
        invariant(items.has(parent) && !seen.has(parent));
        parentCheck(node, items.get(parent)); seen.add(parent); parent = items.get(parent).parentId;
      }
    }
  };
  tree(documents, (a, b) => invariant(a.tabId === b.tabId));
  tree(nodes, (a, b) => invariant(a.documentId === b.documentId));
  for (const document of documents.values()) invariant(tabs.has(document.tabId));
  for (const node of nodes.values()) {
    invariant(documents.has(node.documentId) && typeof node.name === 'string');
    invariant(node.evidenceIds.every(id => evidence.has(id) && evidence.get(id).nodeIds.includes(node.id)));
  }
  for (const item of evidence.values()) {
    invariant(typeof item.text === 'string' && documents.has(item.documentId));
    invariant(item.nodeIds.every(id => nodes.has(id) && nodes.get(id).documentId === item.documentId && nodes.get(id).evidenceIds.includes(item.id)));
  }
  const bindings = new Set();
  for (const candidate of indexBy(frame.candidateSet.candidates).values()) {
    invariant(['action', 'handoff', 'report'].includes(candidate.kind) && typeof candidate.label === 'string');
    invariant(candidate.evidenceIds.every(id => evidence.has(id)));
    if (candidate.target) {
      const targets = { node: nodes, document: documents, tab: tabs,
        session: new Map([[observation.sessionId, observation]]) };
      invariant(targets[candidate.target.kind]?.has(candidate.target.id));
    }
    if (candidate.kind === 'action') {
      invariant(candidate.bindingRef && !bindings.has(candidate.bindingRef) && candidate.target);
      bindings.add(candidate.bindingRef);
      invariant(['strict_observation', 'target_dependencies'].includes(candidate.guard?.mode));
      invariant(candidate.guard.dependencyNodeIds.every(id => nodes.has(id)));
      if (candidate.target.kind === 'node') {
        invariant(nodes.get(candidate.target.id).state.disabled !== true);
        if (candidate.guard.mode === 'target_dependencies') invariant(candidate.guard.dependencyNodeIds.includes(candidate.target.id));
      }
    }
  }
  const limits = frame.budget?.request;
  invariant(limits && Number.isInteger(limits.maxChoicesPerQuestion) && limits.maxChoicesPerQuestion >= 2 && limits.maxChoicesPerQuestion <= 255);
  invariant(Number.isInteger(limits.maxQuestions) && limits.maxQuestions >= 1);
  invariant(['sidebar-v1', 'python-v1', 'hybrid-v1'].includes(frame.policy?.profile));
  return frame;
}
export function requestSize(text, unit) {
  if (unit === 'utf16_code_units') return text.length;
  if (unit === 'unicode_code_points') return [...text].length;
  if (unit === 'utf8_bytes') return new TextEncoder().encode(text).length;
  throw new CoreError('contract_error');
}
