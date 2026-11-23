// Bounded native dropdown selection from fresh, observed CUA accessibility data.
import { SidebarError } from './sidebar-client.mjs';

const fail = (code, message) => { throw new SidebarError(code, message); };
const flagsDisabled = flags => /(?:^|,\s*)(?:disabled|unavailable)(?:,|$)/i.test(flags ?? '');

/** Parse native select controls, preserving exact option labels and indices. */
export function parseNativeSelects(state) {
  if (typeof state !== 'string') fail('contract_error', 'Native dropdown state must be text');
  const nodes = [];
  const stack = [];
  const selects = [];
  for (const line of state.split('\n')) {
    const match = line.trim().match(/^(\d+)\s+(.+)$/);
    if (!match) continue;
    const indent = line.length - line.trimStart().length;
    while (stack.length && stack.at(-1).indent >= indent) stack.pop();
    const flags = match[2].match(/^[^(]*\(([^)]*)\)/)?.[1];
    const node = { index: Number(match[1]), body: match[2], indent,
      disabled: flagsDisabled(flags) || stack.some(parent => parent.disabled),
      parents: [...stack] };
    nodes.push(node);
    stack.push(node);
    const domSelect = /^combo box \([^)]*native select/.test(match[2]);
    const popup = domSelect ? match[2].match(/^combo box(?: \(([^)]*)\))?(?: (.*))?$/) : match[2].match(/^pop up button(?: \(([^)]*)\))?(?: (.*))?$/);
    if (!popup) continue;
    const value = popup[2]?.match(/(?:^|,\s*)Value:\s*(.*?)(?=,\s*(?:ID|URL|Help|Secondary Actions):|$)/)?.[1];
    selects.push({ index: node.index, value, selectedValue: value,
      domSelect, expanded: /(?:^|,\s*)expanded(?:,|$)/.test(popup[1] ?? ''),
      disabled: node.disabled, options: [], node });
  }
  for (const select of selects) {
    for (const node of nodes) {
      if (!node.parents.includes(select.node)) continue;
      // Menu descendants contain roleless option nodes on macOS. Containers,
      // nested selects and unrelated controls are never executable options.
      if (!select.domSelect && !node.parents.some(parent => /^menu(?: \(|$)/.test(parent.body))) continue;
      if (node.parents.some(parent => parent !== select.node && /^pop up button(?: \(|$)/.test(parent.body))) continue;
      const typedOption = /^(?:menu item|option) /.test(node.body);
      const option = node.body.match(/^(?:menu item |option )?(?:\(([^)]*)\) )?(.+)$/);
      if (!option || !typedOption && /^(?:menu|container|button|text|heading|link|pop up button)(?: |$)/.test(node.body)) continue;
      select.options.push({ index: node.index, label: option[2],
        selected: /(?:^|,\s*)selected(?:,|$)/.test(option[1] ?? ''), disabled: node.disabled });
    }
    delete select.node;
  }
  return selects;
}

function checkOrigin(state, allowedOrigins) {
  const url = state.match(/^Browser tab:.* URL: "([^"]+)"\./)?.[1];
  let origin;
  try { origin = new URL(url).origin; }
  catch { fail('unreadable_origin', 'Cannot establish the browser origin'); }
  if (!allowedOrigins.includes(origin)) fail('outside_origin', 'Browser left the authorized origins');
}

/** Select only a host-supplied exact value observed in one unambiguous popup. */
export async function selectNativeOption(tab, { option, allowedOrigins, signal,
  deadline = performance.now() + 20000, onEvent } = {}) {
  if (typeof option !== 'string' || !option.trim() || option.length > 10000 ||
      !Array.isArray(allowedOrigins) || !allowedOrigins.length ||
      allowedOrigins.some(origin => {
        try { return !/^https?:/.test(origin) || new URL(origin).origin !== origin; }
        catch { return true; }
      }) || !Number.isFinite(deadline) || (onEvent !== undefined && typeof onEvent !== 'function')) {
    fail('contract_error', 'Invalid native dropdown selection contract');
  }
  const checkBudget = () => {
    if (signal?.aborted) fail('cancelled', 'Native dropdown operation was cancelled');
    if (performance.now() >= deadline) fail('deadline_exceeded', 'Native dropdown operation exceeded its deadline');
  };
  let actions = 0;
  const observe = async () => {
    checkBudget();
    const state = await tab.getAXState({ emit: false, disableDiffing: true });
    checkBudget();
    checkOrigin(state, allowedOrigins);
    return state;
  };
  const target = state => {
    const found = parseNativeSelects(state).filter(select => select.options.some(item => item.label === option));
    if (found.length !== 1) fail(found.length ? 'ambiguous_target' : 'target_not_found', 'Native dropdown target must match exactly once');
    const matches = found[0].options.filter(item => item.label === option);
    if (matches.length !== 1) fail('ambiguous_target', 'Native dropdown option must match exactly once');
    if (found[0].disabled || matches[0].disabled) fail('disabled_target', 'Native dropdown target is disabled');
    return { select: found[0], option: matches[0] };
  };
  const click = async (index, phase) => {
    checkBudget();
    const started = performance.now();
    await tab.click(index);
    actions++;
    try { onEvent?.({ kind: 'native_select', phase, index, option, elapsedMs: performance.now() - started }); }
    catch { /* Observability must not interrupt a dispatched action. */ }
    checkBudget();
  };
  try {
    let state = await observe();
    let selected = target(state);
    if (selected.select.value === option && selected.option.selected) return { state, actions, alreadySelected: true };
    if (!selected.select.expanded) {
      await click(selected.select.index, 'open');
      state = await observe();
      selected = target(state);
      if (!selected.select.expanded) fail('expected_effect_missing', 'Native dropdown did not open');
    }
    await click(selected.option.index, 'choose');
    state = await observe();
    selected = target(state);
    if (selected.select.value !== option || !selected.option.selected) {
      fail('expected_effect_missing', 'Native dropdown did not select the requested option');
    }
    return { state, actions, alreadySelected: false };
  } catch (error) {
    if (error instanceof SidebarError) throw error;
    fail('native_select_error', 'Native dropdown operation failed');
  }
}
