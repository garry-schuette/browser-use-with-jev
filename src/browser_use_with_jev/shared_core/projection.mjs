// Structured evidence projection, extracted from the sidebar's layered filter.
import { CoreError, invariant, validateFrame, initialCursor } from './model.mjs';

export const filterLevels = ['focused', 'balanced', 'full'];
const words = text => new Set((text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter(w => w.length > 2));
const fullSlice = e => ({ evidenceId: e.id, startUtf16: 0, endUtf16: e.text.length });
const continuation = (id, label, cursor, scope = 'both') => ({ id, label, target: { kind: 'view', scope, cursor } });

export function project(frame, cursor = initialCursor(), maxChars = frame.budget.request.maxSize) {
  validateFrame(frame);
  invariant(['off', ...filterLevels].includes(cursor.level) && Number.isInteger(cursor.actionPage) && cursor.actionPage >= 0 &&
    Number.isInteger(cursor.evidencePage) && cursor.evidencePage >= 0 && Number.isFinite(maxChars) && maxChars >= 0);
  const { nodes, evidence } = frame.observation, candidates = frame.candidateSet.candidates;
  const byNode = new Map(nodes.map(n => [n.id, n])), byEvidence = new Map(evidence.map(e => [e.id, e]));
  const ancestors = node => {
    const result = [];
    for (let parent = node?.parentId; parent != null; parent = byNode.get(parent).parentId) result.unshift(byNode.get(parent));
    return result;
  };
  if (cursor.level === 'off') return {
    view: { candidateIds: candidates.map(c => c.id), evidence: evidence.map(fullSlice), omittedCandidateIds: [], omittedEvidenceIds: [], cursor },
    options: candidates.map(c => ({ id: c.id, label: c.label, target: { kind: 'candidate', candidateId: c.id } })),
    groups: [], details: { level: 'off', totalActions: candidates.length, shownActions: candidates.length },
  };
  const terms = words(frame.task.goal), frequencies = new Map();
  for (const node of nodes) for (const word of words(node.name)) frequencies.set(word, (frequencies.get(word) ?? 0) + 1);
  const weights = new Map([...terms].map(term => [term, Math.log1p(nodes.length / (1 + (frequencies.get(term) ?? 0)))]));
  const relevance = text => [...words(text)].reduce((sum, word) => sum + (terms.has(word) ? weights.get(word) : 0), 0);
  const limit = Math.min({ focused: 24, balanced: 64, full: 120 }[cursor.level], Math.max(1, Math.floor(maxChars / 160)));
  let pool = cursor.operation ? candidates.filter(c => c.operation === cursor.operation) : candidates;
  const grouped = !cursor.operation && cursor.level === 'focused' && pool.length > limit;
  const groups = [], groupOptions = [];
  if (grouped) {
    const byOp = new Map();
    for (const candidate of pool) if (['click', 'input', 'select', 'report'].includes(candidate.operation)) {
      if (!byOp.has(candidate.operation)) byOp.set(candidate.operation, []);
      byOp.get(candidate.operation).push(candidate);
    }
    pool = pool.filter(c => !byOp.has(c.operation) || byOp.get(c.operation).length === 1);
    for (const [operation, members] of byOp) if (members.length > 1) {
      const examples = members.map((c, order) => ({ label: c.terms[0] ?? c.label, order,
        score: relevance(c.label) })).filter(c => c.label.length <= 160)
        .sort((a, b) => b.score - a.score || a.order - b.order).slice(0, 3).map(c => c.label);
      const id = `focus:${operation}`;
      groups.push({ id, candidateIds: members.map(c => c.id) });
      groupOptions.push(continuation(id,
        `Choose a ${operation} target from ${members.length} permitted observed ${operation} options` +
        `${examples.length ? ` (observed examples: ${examples.join(' | ')})` : ''}; inspect concrete targets next, no browser interaction yet`,
        { ...cursor, operation, actionPage: 0, evidencePage: 0 }, 'actions'));
    }
  }
  const ranked = pool.map((candidate, order) => {
    const node = candidate.target?.kind === 'node' ? byNode.get(candidate.target.id) : null;
    const parents = ancestors(node), rel = relevance(`${candidate.label} ${candidate.terms.join(' ')}`);
    return { candidate, order, score: rel * 12 +
      relevance(parents.filter(p => p.role !== 'axwebarea').map(p => p.name).join(' ')) * 2 +
      (['input', 'select'].includes(candidate.operation) ? 3 : 0) -
      (parents.some(p => ['navigation', 'contentinfo', 'footer'].includes(p.role)) ? 2 : 0) +
      (['back', 'reload', 'scroll_up', 'scroll_down', 'custom:press'].includes(candidate.operation) && rel > 0 ? 1000 : 0) };
  }).sort((a, b) => b.score - a.score || a.order - b.order);
  const pages = Math.max(1, Math.ceil(pool.length / limit)), page = Math.min(cursor.actionPage, pages - 1);
  const selected = ranked.slice(cursor.level === 'full' ? page * limit : 0,
    cursor.level === 'full' ? (page + 1) * limit : limit).sort((a, b) => a.order - b.order).map(x => x.candidate);
  const pinned = new Set(), targets = new Set(), nearby = new Set();
  for (const candidate of selected) {
    for (const id of candidate.evidenceIds) pinned.add(id);
    const dependencyIds = candidate.guard?.dependencyNodeIds ?? [];
    const nodeIds = [...dependencyIds, ...(candidate.target?.kind === 'node' ? [candidate.target.id] : [])];
    for (const id of nodeIds) {
      const node = byNode.get(id), parents = ancestors(node);
      targets.add(id);
      for (const n of [node, ...parents]) for (const eid of n.evidenceIds) pinned.add(eid);
      const parent = parents.at(-2) ?? parents.at(-1);
      if (parent) for (const n of nodes) if (ancestors(n).some(p => p.id === parent.id)) nearby.add(n.id);
    }
  }
  const budget = Math.max(0, Math.min(maxChars - 500, { focused: 8500, balanced: 18000, full: 32000 }[cursor.level]));
  const slices = [], retained = new Set(); let used = 0;
  for (const item of evidence.filter(e => pinned.has(e.id))) {
    if (used + item.text.length + 1 > budget) throw new CoreError('context_limit');
    slices.push(fullSlice(item)); retained.add(item.id); used += item.text.length + 1;
  }
  let contextPages = 1, contextPage = 0;
  if (cursor.level === 'full') {
    const available = budget - used, pages = [[]]; let size = 0;
    for (const item of evidence.filter(e => !pinned.has(e.id))) {
      if (available < 256) throw new CoreError('context_limit');
      const width = available - 128;
      for (let start = 0; start < item.text.length;) {
        let end = Math.min(item.text.length, start + width);
        if (end < item.text.length && /[\uD800-\uDBFF]/.test(item.text[end - 1])) end--;
        const cost = end - start + 100;
        if (size + cost > available && pages.at(-1).length) { pages.push([]); size = 0; }
        pages.at(-1).push({ evidenceId: item.id, startUtf16: start, endUtf16: end }); size += cost; start = end;
      }
      if (!item.text.length) pages.at(-1).push(fullSlice(item));
    }
    contextPages = pages.length; contextPage = Math.min(cursor.evidencePage, contextPages - 1);
    slices.push(...pages[contextPage]);
  } else {
    const scored = evidence.filter(e => !pinned.has(e.id)).map((item, order) => {
      const linked = item.nodeIds.map(id => byNode.get(id));
      const topic = Math.max(0, ...linked.flatMap(node => ancestors(node)).filter(p => ['container', 'section'].includes(p.role)).map(p => relevance(p.name)));
      return { item, order, score: relevance(item.text) * 4 + topic * 16 +
        (item.kind === 'heading' ? 20 : 0) + (linked.some(n => nearby.has(n.id)) ? 8 : 0) -
        (linked.some(n => ['button', 'link'].includes(n.role) && !targets.has(n.id)) ? 8 : 0) };
    }).sort((a, b) => b.score - a.score || a.order - b.order);
    for (const { item, score } of scored) {
      if (cursor.level === 'focused' && score === 0 || used + item.text.length + 1 > budget) continue;
      slices.push(fullSlice(item)); used += item.text.length + 1;
    }
  }
  slices.sort((a, b) => byEvidence.get(a.evidenceId).order - byEvidence.get(b.evidenceId).order || a.startUtf16 - b.startUtf16);
  const fullIds = new Set(slices.filter(s => s.startUtf16 === 0 && s.endUtf16 === byEvidence.get(s.evidenceId).text.length).map(s => s.evidenceId));
  const candidateIds = selected.map(c => c.id), shown = new Set(candidateIds);
  const view = { candidateIds, evidence: slices, omittedCandidateIds: candidates.filter(c => !shown.has(c.id)).map(c => c.id),
    omittedEvidenceIds: evidence.filter(e => !fullIds.has(e.id)).map(e => e.id),
    cursor: { ...cursor, actionPage: page, evidencePage: contextPage } };
  const options = [...selected.map(c => ({ id: c.id, label: c.label, target: { kind: 'candidate', candidateId: c.id } })), ...groupOptions];
  if (cursor.operation) options.push(continuation('all-operations', 'Show all permitted operation types again; no browser interaction',
    { ...view.cursor, operation: null, actionPage: 0, evidencePage: 0 }, 'actions'));
  const next = filterLevels[filterLevels.indexOf(cursor.level) + 1];
  if (next) options.push(continuation(`broaden:${next}`, `Show broader ${next} page context and more permitted actions before deciding; some evidence or controls may be filtered out`,
    { ...view.cursor, level: next, actionPage: 0, evidencePage: 0 }));
  if (cursor.level === 'full') for (const direction of [-1, 1]) {
    const n = page + direction;
    if (n >= 0 && n < pages) options.push(continuation(`actions:${n}`, `Show ${direction > 0 ? 'next' : 'previous'} permitted action page (${n + 1}/${pages}); no browser interaction`,
      { ...view.cursor, actionPage: n }, 'actions'));
    const e = contextPage + direction;
    if (e >= 0 && e < contextPages) options.push(continuation(`evidence:${e}`, `Show ${direction > 0 ? 'next' : 'previous'} evidence page (${e + 1}/${contextPages}); no browser interaction`,
      { ...view.cursor, evidencePage: e }, 'evidence'));
  }
  return { view, options, groups, details: { level: cursor.level, page, pages, contextPage, contextPages,
    operation: cursor.operation, grouped, totalNodes: nodes.length, shownNodes: new Set(slices.flatMap(s => byEvidence.get(s.evidenceId).nodeIds)).size,
    totalActions: candidates.length, shownActions: selected.length, omittedActions: candidates.length - selected.length } };
}

export function renderEvidence(observation, view) {
  const evidence = new Map(observation.evidence.map(e => [e.id, e]));
  return view.evidence.map(slice => {
    const item = evidence.get(slice.evidenceId);
    const text = item.text.slice(slice.startUtf16, slice.endUtf16);
    return slice.startUtf16 || slice.endUtf16 !== item.text.length ?
      `[Evidence ${item.id}, UTF-16 ${slice.startUtf16}:${slice.endUtf16}; continuation]\n${text}` : text;
  }).join('\n');
}
