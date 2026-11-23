// Explicit optional CUA DOM locator backend. No site selectors or coordinates.
import { SidebarError } from './sidebar-client.mjs';
import { domObservation, parseDOMSnapshot } from './sidebar-observation.mjs';

const supported = new Set(['link', 'button', 'tab', 'textbox', 'searchbox', 'combobox', 'checkbox', 'radio', 'spinbutton', 'switch']);
const identity = node => JSON.stringify([node.role, node.name, node.url ?? null, node.disabled, node.selected, node.checked, node.options, node.value ?? null, node.depth, node.ancestry]);
const key = node => JSON.stringify([node.role, node.name]);

export function createDOMTab(domTab, { duplicateInputs = false, duplicateButtons = false, duplicateToggles = false, formMetadata = false } = {}) {
  if (typeof duplicateInputs !== 'boolean' || typeof duplicateButtons !== 'boolean' || typeof duplicateToggles !== 'boolean' || typeof formMetadata !== 'boolean' || !domTab?.playwright?.domSnapshot || !domTab.playwright.getByRole) {
    throw new SidebarError('contract_error', 'A documented CUA DOM tab is required');
  }
  let observed = new Map(), groups = new Map(), observedURL, lastInput;
  const counts = { observations: 0, clicks: 0, inputs: 0, keys: 0 };
  const wrapper = {
    id: domTab.id,
    observationMetrics: () => ({ mode: 'dom-locators', ...counts }),
    async getAXState() {
      let snapshot, after, title, stable = false;
      for (let attempt = 0; attempt < 3; attempt++) {
        const before = await domTab.url(), beforeTitle = await domTab.title();
        snapshot = await domTab.playwright.domSnapshot();
        after = await domTab.url(); title = await domTab.title();
        if (before === after && beforeTitle === title) { stable = true; break; }
      }
      if (!stable) throw new SidebarError('verification_stale', 'Page changed during DOM observation');
      const nodes = parseDOMSnapshot(snapshot), freshGroups = new Map();
      for (const node of nodes) { const group = freshGroups.get(key(node)) ?? []; group.push(node); freshGroups.set(key(node), group); }
      for (const node of nodes.filter(n => n.role === 'combobox' && n.name && !n.disabled && freshGroups.get(key(n)).length === 1)) {
        const locator = domTab.playwright.getByRole('combobox', { name: node.name, exact: true });
        node.nativeSelect = await locator.count() === 1 && typeof locator.evaluate === 'function' && await locator.evaluate(element => element.tagName === 'SELECT');
        node.textInput = await locator.count() === 1 && typeof locator.evaluate === 'function' && await locator.evaluate(element =>
          ['INPUT', 'TEXTAREA'].includes(element.tagName) || element.isContentEditable);
      }
      if (formMetadata) for (const node of nodes.filter(n => n.role === 'button' && n.name && !n.disabled && freshGroups.get(key(n)).length === 1)) {
        const locator = domTab.playwright.getByRole('button', { name: node.name, exact: true });
        node.formSubmit = await locator.count() === 1 && typeof locator.evaluate === 'function' &&
          await locator.evaluate(element => element.type === 'submit' && !!element.form);
      }
      if (await domTab.url() !== after || await domTab.title() !== title) throw new SidebarError('verification_stale', 'Page changed during control inspection');
      groups = freshGroups;
      observed = new Map(nodes.filter(node => supported.has(node.role) && node.name && !node.disabled &&
        !node.selected &&
        (node.role !== 'combobox' || node.textInput || node.nativeSelect && node.options.length > 0) &&
        (node.role === 'link' || duplicateInputs && ['textbox', 'searchbox'].includes(node.role) ||
          duplicateButtons && node.role === 'button' || duplicateToggles && ['checkbox', 'radio', 'switch'].includes(node.role) || groups.get(key(node)).length === 1)).map(node => [node.index, node]));
      observedURL = after; counts.observations++;
      return domObservation(snapshot, { id: domTab.id, url: after, title }, new Set(observed.keys()), new Set(nodes.filter(n => n.nativeSelect).map(n => n.index)), new Set(nodes.filter(n => n.formSubmit).map(n => n.index)));
    },
    async click(index) {
      lastInput = null;
      const { locator, node } = await target(index);
      if (!['link', 'button', 'tab', 'checkbox', 'radio', 'switch'].includes(node.role)) throw new SidebarError('contract_error', 'Unsupported DOM click role');
      await locator.click(); counts.clicks++; lastInput = null;
    },
    async setValue(index, value) {
      lastInput = null;
      const { locator, node, ordinal, group } = await target(index);
      if (!['textbox', 'searchbox', 'combobox', 'spinbutton'].includes(node.role) || node.role === 'combobox' &&
          !await locator.evaluate(element => ['INPUT', 'TEXTAREA'].includes(element.tagName) || element.isContentEditable))
        throw new SidebarError('contract_error', 'Unsupported DOM input role');
      await locator.fill(value); counts.inputs++; lastInput = { role: node.role, name: node.name, value, url: observedURL, ordinal,
        group: group.map((item, i) => identity(i === ordinal ? { ...item, value } : item)) };
    },
    async selectOption(index, option) {
      lastInput = null;
      const { locator, node } = await target(index);
      const matches = node.options?.filter(item => item.name === option) ?? [];
      if (!node.nativeSelect || matches.length !== 1 || matches[0].disabled ||
          !await locator.evaluate(element => element.tagName === 'SELECT'))
        throw new SidebarError('contract_error', 'DOM selection requires one observed enabled native option');
      await locator.selectOption({ label: option });
      counts.selections = (counts.selections ?? 0) + 1;
      const fresh = parseDOMSnapshot(await domTab.playwright.domSnapshot()).find(item => item.role === node.role && item.name === node.name);
      if (await domTab.url() !== observedURL || !fresh?.options.some(item => item.name === option && item.selected))
        throw new SidebarError('expected_effect_missing', 'DOM selection result was not observed');
    },
    async pressKey(value) {
      const input = lastInput; lastInput = null;
      if (!input || !['Return', 'Enter'].includes(value) || await domTab.url() !== input.url) {
        throw new SidebarError('contract_error', 'DOM keys require the last observed input and Enter');
      }
      const candidates = domTab.playwright.getByRole(input.role, { name: input.name, exact: true });
      const fields = parseDOMSnapshot(await domTab.playwright.domSnapshot()).filter(node =>
        node.role === input.role && node.name === input.name);
      const locator = input.group.length === 1 ? candidates : candidates.nth(input.ordinal);
      if (await candidates.count() !== input.group.length || !await locator.isEnabled() ||
          JSON.stringify(fields.map(identity)) !== JSON.stringify(input.group) ||
          fields[input.ordinal]?.disabled || fields[input.ordinal]?.value !== input.value || await domTab.url() !== input.url ||
          input.role === 'combobox' && !await locator.evaluate(element => ['INPUT', 'TEXTAREA'].includes(element.tagName) || element.isContentEditable)) {
        throw new SidebarError('stale_target', 'DOM input changed before key dispatch');
      }
      await locator.press('Enter'); counts.keys++;
    },
  };
  async function target(index) {
    const node = observed.get(index), sourceURL = observedURL, sourceGroups = groups;
    if (!node || await domTab.url() !== sourceURL) throw new SidebarError('stale_target', 'DOM target is not current');
    const fresh = parseDOMSnapshot(await domTab.playwright.domSnapshot()).filter(item => key(item) === key(node));
    const prior = sourceGroups.get(key(node)), ordinal = prior.findIndex(item => item.index === index);
    if (await domTab.url() !== sourceURL || JSON.stringify(fresh.map(identity)) !== JSON.stringify(prior.map(identity))) {
      throw new SidebarError('stale_target', 'DOM target changed');
    }
    const candidates = domTab.playwright.getByRole(node.role, { name: node.name, exact: true });
    if (await candidates.count() !== fresh.length) throw new SidebarError('stale_target', 'DOM target is ambiguous or disabled');
    // The model selected a specific observed adapter index. Map its ordinal
    // only after the COMPLETE same-role/name group and every href agree with
    // the current locator set. Never automatically choose its first member.
    if (node.role === 'link') for (let position = 0; position < fresh.length; position++) {
      const candidate = fresh.length === 1 ? candidates : candidates.nth(position);
      if (await candidate.getAttribute('href') !== fresh[position].url) throw new SidebarError('stale_target', 'DOM link order changed');
    }
    const locator = fresh.length === 1 ? candidates : candidates.nth(ordinal);
    if (!await locator.isEnabled()) throw new SidebarError('stale_target', 'DOM target is disabled');
    if (node.role === 'link' && await locator.getAttribute('href') !== node.url) throw new SidebarError('stale_target', 'DOM link changed');
    if (await domTab.url() !== sourceURL || observed.get(index) !== node)
      throw new SidebarError('stale_target', 'DOM observation changed before dispatch');
    return { locator, node, ordinal, group: prior };
  }
  for (const method of ['back', 'reload', 'goto', 'markDeliverable', 'markHandoff', 'close']) {
    if (typeof domTab[method] === 'function') wrapper[method] = (...args) => { lastInput = null; return domTab[method](...args); };
  }
  wrapper.getScreenshot = () => domTab.screenshot({ fullPage: false });
  return wrapper;
}
