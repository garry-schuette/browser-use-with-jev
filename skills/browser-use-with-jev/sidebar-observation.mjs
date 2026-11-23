// Optional read-only DOM observation fallback for an existing CUA tab.
// It has no DOM click/input driver and never fabricates executable AX indices.
import { SidebarError } from './sidebar-client.mjs';

function scalar(value) {
  const text = value.trim();
  if (text.startsWith('"')) {
    try { return JSON.parse(text); } catch { /* Preserve non-JSON snapshot text. */ }
  }
  return text;
}

export function parseDOMSnapshot(snapshot) {
  if (typeof snapshot !== 'string' || !snapshot.trim()) throw new SidebarError('contract_error', 'Invalid DOM observation');
  const nodes = [], stack = [];
  for (const line of snapshot.split('\n')) {
    const match = line.match(/^(\s*)- (.*)$/);
    if (!match) continue;
    const indent = match[1].length;
    let body = match[2];
    // The documented DOM snapshot uses YAML quoting for names containing ':'
    // or apostrophes. This decodes only scalar display data, never code.
    if (body.startsWith("'")) {
      body = body.replace(/'(?::)?$/, '').slice(1).replaceAll("''", "'");
    }
    while (stack.length && stack.at(-1).indent >= indent) stack.pop();
    if (body.startsWith('/url:')) {
      if (stack.at(-1)) stack.at(-1).url = scalar(body.slice(5));
      continue;
    }
    const roleMatch = body.match(/^([a-zA-Z][\w-]*)(.*)$/);
    if (!roleMatch) continue;
    const role = roleMatch[1], tail = roleMatch[2];
    const quoted = tail.trimStart().match(/^"(?:[^"\\]|\\.)*"/);
    const name = quoted ? scalar(quoted[0]) : tail.trimStart().startsWith(':') ? scalar(tail.trimStart().slice(1)) : '';
    // Some live snapshots render the value under an active input as a direct
    // text child instead of on the input's own line. Retain that actual value
    // for model context and the pre-Enter identity check.
    const parent = stack.at(-1);
    if (role === 'text' && parent && ['textbox', 'searchbox', 'combobox', 'spinbutton'].includes(parent.role)) {
      if (parent.value && parent.value !== String(name)) throw new SidebarError('contract_error', 'Conflicting DOM input value evidence');
      parent.value = String(name);
    }
    const node = { index: nodes.length + 1, indent, role, name: String(name),
      ancestry: stack.map(parent => [parent.role, parent.name]),
      level: tail.match(/\[level=(\d+)\]/)?.[1], depth: stack.length + 1,
      disabled: /\[disabled\]/.test(tail) || stack.some(parent => parent.disabled),
      selected: ['tab', 'option'].includes(role) ? /\[selected\]/.test(tail) : undefined,
      checked: ['checkbox', 'radio', 'switch'].includes(role) ? (/\[checked=mixed\]/.test(tail) ? 'mixed' : /\[checked\]/.test(tail)) : undefined,
      value: quoted && /^(textbox|searchbox|combobox|spinbutton)$/.test(role) ?
        scalar(tail.trimStart().slice(quoted[0].length).match(/^\s*(?:\[[^\]]*\]\s*)*:\s*(.*)$/)?.[1] ?? '') : undefined };
    nodes.push(node); stack.push(node);
  }
  for (const node of nodes.filter(n => n.role === 'combobox')) {
    const descendants = nodes.slice(node.index);
    const end = descendants.findIndex(n => n.depth <= node.depth);
    node.options = descendants.slice(0, end < 0 ? undefined : end).filter(n => n.role === 'option')
      .map(n => ({ name: n.name, selected: n.selected, disabled: n.disabled }));
    if (node.options.some(n => n.selected)) node.value = node.options.find(n => n.selected).name;
  }
  if (!nodes.length) throw new SidebarError('contract_error', 'Empty DOM observation');
  return nodes;
}

export function domObservation(snapshot, { id, url, title }, executableIndices, nativeSelectIndices, submitIndices) {
  if (typeof title !== 'string' || typeof url !== 'string' || !/^https?:\/\//.test(url)) {
    throw new SidebarError('contract_error', 'Invalid DOM observation');
  }
  const nodes = parseDOMSnapshot(snapshot);
  const aliases = { generic: 'container', textbox: 'text field', searchbox: 'search text field',
    combobox: 'combo box', listitem: 'container', list: 'content list' };
  const interactive = new Set(['link', 'button', 'textbox', 'searchbox', 'combobox', 'checkbox',
    'radio', 'switch', 'menuitem', 'tab', 'slider', 'spinbutton', 'option']);
  return [`Browser tab: ${id}, Title: ${JSON.stringify(title)}, URL: ${JSON.stringify(url)}.`,
    `0 AXWebArea ${title} [${executableIndices ? 'DOM locator adapter' : 'read-only DOM observation'}]`,
    executableIndices ? '[DOM adapter indices identify observed role/name locators, not native AX indices. Duplicate links have separately checked ordinals and URLs. Unsupported or ambiguous nodes are unavailable.]' :
      '[Observation fallback: DOM evidence only. Interactive nodes are unavailable to the native AX executor; use browser navigation or HOST for unsupported interactions.]',
    ...nodes.map(node => {
      const role = aliases[node.role] ?? node.role;
      const flags = [node.disabled ? 'unavailable' : interactive.has(node.role) && !executableIndices?.has(node.index) ? 'adapter unavailable' : '',
        nativeSelectIndices?.has(node.index) ? 'native select' : '', submitIndices?.has(node.index) ? 'form submit' : '', node.selected ? 'selected' : '', node.checked === true ? 'checked' : node.checked === 'mixed' ? 'mixed' : ''].filter(Boolean);
      const unavailable = flags.length ? ` (${flags.join(', ')})` : '';
      const label = node.name ? `${node.role === 'link' ? ' Description:' : ''} ${node.name.replaceAll('\n', ' ')}` : '';
      const value = node.level ? `, Value: ${node.level}` : node.value ? `, Value: ${node.value}` : '';
      const href = node.url ? `, URL: ${node.url}` : '';
      return `${'  '.repeat(node.depth)}${node.index} ${role}${unavailable}${label}${value}${href}`;
    }),
  ].join('\n');
}

/** Both handles must be the same already-authorized tab in the same browser.
 * AX normally remains authoritative. DOM is used only after an observation
 * availability failure, never after a permission/user-interruption failure.
 */
export function createObservationFallback(nativeTab, domTab) {
  if (!nativeTab || !domTab || nativeTab.id !== domTab.id ||
      typeof domTab.playwright?.domSnapshot !== 'function') {
    throw new SidebarError('contract_error', 'Observation handles must reference the same tab');
  }
  let fallbackURL = null, nativeReady = false;
  const counts = { nativeObservations: 0, domObservations: 0, availabilityFailures: 0, domChars: 0 };
  const domState = async () => {
    const before = await domTab.url();
    const snapshot = await domTab.playwright.domSnapshot();
    const after = await domTab.url();
    if (before !== after) throw new SidebarError('verification_stale', 'Page changed during DOM observation');
    const state = domObservation(snapshot, { id: nativeTab.id, url: after, title: await domTab.title() });
    fallbackURL = after; nativeReady = false;
    counts.domObservations++; counts.domChars += snapshot.length;
    return state;
  };
  const wrapper = {
    id: nativeTab.id,
    observationMetrics: () => ({ ...counts, mode: nativeReady ? 'native' : 'read-only-dom' }),
    async getAXState(options) {
      if (fallbackURL && await domTab.url() === fallbackURL) return domState();
      fallbackURL = null;
      try {
        const state = await nativeTab.getAXState(options);
        if (typeof state !== 'string' || !/^Browser tab:/.test(state)) throw new Error('AX observation unavailable');
        nativeReady = true; counts.nativeObservations++; return state;
      } catch (error) {
        const message = String(error?.message ?? error);
        if (/cancel|interrupt|permission|denied|disconnect|user took/i.test(message) ||
            !/unreachable|unavailable|accessibility|timed?\s*out/i.test(message)) throw error;
        counts.availabilityFailures++;
        return domState();
      }
    },
  };
  for (const method of ['click', 'setValue', 'scroll', 'pressKey']) wrapper[method] = async (...args) => {
    if (!nativeReady) throw new SidebarError('contract_error', 'Read-only DOM evidence cannot execute an indexed native action');
    return nativeTab[method](...args);
  };
  for (const method of ['back', 'reload', 'goto', 'getScreenshot', 'markDeliverable', 'markHandoff', 'close']) {
    if (typeof nativeTab[method] === 'function') wrapper[method] = (...args) => nativeTab[method](...args);
  }
  return wrapper;
}
