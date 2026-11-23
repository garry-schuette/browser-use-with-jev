// New execution holdout. Freeze this file and the implementation before Jev.
import { parseAXState } from '../skills/browser-use-with-jev/sidebar-filter.mjs';
import { pageURL } from './holdout-site-goals.mjs';
const nodes = s => parseAXState(s);
const h1 = (s, re) => nodes(s).some(n => n.role === 'heading' && /, Value: 1(?:,|$)/.test(n.raw) && re.test(n.name));
const policy = { click: true, input: true, back: true, denyNames: [/log.?in|sign.?in|sign.?up|register|donat|subscribe|borrow|buy|checkout|shopping.*(?:cart|bag)|add.*(?:cart|bag)|write.*review|report.*problem|feedback|upload|edit|publish|captcha|verify.*human|验证.*人类|确认.*人类/i] };
function stage(id, goal, check) {
  return { id, task: { goal, policy }, verify(fresh) { const accepted = !!check(fresh);
    return { accepted, reason: accepted ? `${id}: fresh destination and content satisfy all requirements.` : `${id}: requested content/destination absent; use an observed action or HOST.`, evidence: fresh }; } };
}
function href(node, state) {
  const value = node.raw.match(/, (?:URL|Value): ([^\n]+)/)?.[1];
  if (!value) return null;
  try { return new URL(value, pageURL(state)); } catch { return null; }
}
function follow(id, goal, label, identity, content = () => true) {
  let destinations = new Set();
  const check = s => content(s) && (h1(s, identity) || destinations.has(pageURL(s).origin + pageURL(s).pathname) && nodes(s).some(n => n.role === 'heading' && /, Value: 1(?:,|$)/.test(n.raw)));
  const result = stage(id, goal, check);
  result.task = fresh => {
    destinations = new Set(nodes(fresh).filter(n => n.role === 'link' && label.test(n.name)).map(n => href(n, fresh))
      .filter(url => url && url.origin === pageURL(fresh).origin).map(url => url.origin + url.pathname));
    return { goal, policy };
  };
  return { stage: result, check };
}
function search(id, query, check, field = /search/i) {
  const goal = `Search this site for the supplied query ${query}, submit the search, and VERIFY actual matching results. Read only.`;
  const result = stage(id, goal, check);
  result.task = fresh => ({ goal, policy, controls: nodes(fresh).filter(n => n.name && !n.disabled &&
    ['textfield', 'combobox'].includes(n.role) && field.test(n.name)).map(n => ({ op: 'input', name: n.name, value: query, target: { index: n.index, role: n.role } })) });
  return result;
}
const back = (id, goal, check) => stage(id, `Use browser Back once to return to ${goal}. VERIFY the destination.`, check);

export function voyageStages() {
  const article = name => s => h1(s, new RegExp(`^${name}$`, 'i')) && /Japan|travel/i.test(s);
  const kyoto = article('Kyoto');
  const first = search('voyage-kyoto', 'Kyoto', kyoto);
  if (typeof first.task === 'function') {
    const original = first.task; first.task = fresh => ({ ...original(fresh), goal: 'Search for Kyoto and open the Kyoto travel guide. VERIFY the actual article, not search results.' });
  }
  let trainAnchor;
  const train = stage('voyage-train', 'Use the By train contents link to reach the Kyoto rail-arrival section. VERIFY its exact observed anchor.', s => kyoto(s) && !!trainAnchor && pageURL(s).hash === trainAnchor);
  train.task = fresh => {
    const anchors = [...new Set(nodes(fresh).filter(n => n.role === 'link' && /^By train$/i.test(n.name)).map(n => href(n, fresh)?.hash).filter(Boolean))];
    if (anchors.length !== 1) throw new Error('Unambiguous rail-arrival anchor not observed');
    trainAnchor = anchors[0]; return { goal: 'Follow By train in the table of contents and VERIFY its observed anchor.', policy };
  };
  return [first,
    follow('voyage-nara', 'Follow Nara to its travel guide. VERIFY Nara.', /^Nara$/i, /^Nara$/i).stage,
    back('voyage-back-nara', 'Kyoto', kyoto),
    follow('voyage-osaka', 'Follow Osaka to its travel guide. VERIFY Osaka.', /^Osaka$/i, /^Osaka$/i).stage,
    back('voyage-back-osaka', 'Kyoto', kyoto),
    follow('voyage-japan', 'Follow Japan to its country guide. VERIFY Japan.', /^Japan$/i, /^Japan$/i).stage,
    back('voyage-back-japan', 'Kyoto', kyoto), train];
}

function catalogueStages(prefix, queries, resultsCheck, itemCheck) {
  const item = query => {
    let paths = new Set();
    const check = s => paths.has(pageURL(s).origin + pageURL(s).pathname) && itemCheck(s, query);
    const result = stage(`${prefix}-${query === queries[0] ? 'first' : 'second'}-item`, `Open one actual result whose title contains ${query}. VERIFY the item/content page and its metadata, not search results.`, check);
    result.task = fresh => {
      paths = new Set(nodes(fresh).filter(n => n.role === 'link' && n.name.toLowerCase().includes(query.toLowerCase()))
        .map(n => href(n, fresh)).filter(url => url && url.origin === pageURL(fresh).origin && !/\/search\/?$/.test(url.pathname) && url.pathname !== pageURL(fresh).pathname)
        .map(url => url.origin + url.pathname));
      if (!paths.size) throw new Error('No matching same-site result identities observed');
      return { goal: `Open one listed result whose title contains ${query}. VERIFY its actual page and metadata.`, policy };
    };
    return { stage: result, check };
  };
  const first = item(queries[0]), second = item(queries[1]);
  return [search(`${prefix}-search-first`, queries[0], s => resultsCheck(s, queries[0])), first.stage,
    stage(`${prefix}-inspect-first`, 'Inspect the current item/content metadata and rights or attribution information. VERIFY that evidence on the same item page.', s => first.check(s) && /Rights|Access|Creator|Credit|Author|Title|About/i.test(s)),
    back(`${prefix}-back-first`, `the ${queries[0]} results`, s => resultsCheck(s, queries[0])),
    search(`${prefix}-search-second`, queries[1], s => resultsCheck(s, queries[1])), second.stage,
    stage(`${prefix}-inspect-second`, 'Inspect the current item/content title and date, creator or attribution metadata. VERIFY on the same page.', s => second.check(s) && /Date|Created|Published|Creator|Credit|Author|Title|About/i.test(s)),
    back(`${prefix}-back-second`, `the ${queries[1]} results`, s => resultsCheck(s, queries[1]))];
}
const queryResults = (s, query) => /search/i.test(pageURL(s).pathname) && [...pageURL(s).searchParams.values()].some(v => v.toLowerCase().includes(query.toLowerCase())) &&
  nodes(s).some(n => n.role === 'link' && n.name.toLowerCase().includes(query.toLowerCase()));
export function libraryStages() {
  return catalogueStages('loc', ['Brooklyn Bridge', 'Golden Gate Bridge'], queryResults,
    (s, query) => /\/item\//.test(pageURL(s).pathname) && h1(s, new RegExp(query, 'i')) && /About this Item|Title|Created/i.test(s));
}
export function smithsonianStages() {
  const stages = catalogueStages('si', ['Apollo', 'ocean'], queryResults,
    (s, query) => h1(s, new RegExp(query, 'i')) && /Smithsonian/i.test(s));
  const old = stages[0].task;
  stages[0].task = fresh => ({ ...old(fresh), goal: 'Expand Search if necessary, enter the supplied query Apollo, submit, and VERIFY matching site results. Read only.' });
  return stages;
}
export function waterStages() {
  const water = follow('water-cycle', 'Open the Water Cycle article from Water Science School. VERIFY the article.', /Water Cycle/i, /^(?:The )?Water Cycle(?:\s*\(.*\))?$/i, s => /water/i.test(s));
  return [water.stage,
    follow('water-evaporation', 'Follow the Evaporation topic and VERIFY its article.', /Evaporation/i, /^Evaporation/i).stage,
    back('water-back-evaporation', 'Water Cycle', water.check),
    follow('water-condensation', 'Follow the Condensation topic and VERIFY its article.', /Condensation/i, /^Condensation/i).stage,
    back('water-back-condensation', 'Water Cycle', water.check),
    follow('water-precipitation', 'Follow Precipitation and VERIFY its article.', /Precipitation/i, /^Precipitation/i).stage,
    back('water-back-precipitation', 'Water Cycle', water.check),
    follow('water-transpiration', 'Follow Transpiration and VERIFY its article.', /Transpiration/i, /^Transpiration/i).stage];
}
export function waiStages() {
  const forms = follow('wai-forms', 'Open the Forms Tutorial. VERIFY the tutorial overview.', /Forms/i, /^Forms(?: Tutorial)?$/i, s => /control|input|label/i.test(s));
  return [forms.stage,
    follow('wai-labels', 'Follow Labeling Controls and VERIFY its form-control labeling guidance.', /Label(?:ing|ling) Controls|Labels/i, /^Label(?:ing|ling) Controls|^Labels/i, s => /label/i.test(s)).stage,
    back('wai-back-labels', 'Forms Tutorial', forms.check),
    follow('wai-instructions', 'Follow Form Instructions and VERIFY the instructions guidance.', /Instructions/i, /Instructions/i, s => /form|input/i.test(s)).stage,
    back('wai-back-instructions', 'Forms Tutorial', forms.check),
    follow('wai-validation', 'Follow Validating Input and VERIFY validation guidance.', /Validat/i, /Validat/i, s => /input|error/i.test(s)).stage,
    back('wai-back-validation', 'Forms Tutorial', forms.check),
    follow('wai-notifications', 'Follow User Notifications and VERIFY feedback/error-message guidance.', /Notifications/i, /Notifications/i, s => /error|feedback|message/i.test(s)).stage];
}
export const holdoutV3 = [
  { id: 'voyage-h3', entry: 'https://en.wikivoyage.org/wiki/Main_Page', stages: voyageStages },
  { id: 'loc-h3', entry: 'https://www.loc.gov/', stages: libraryStages },
  { id: 'smithsonian-h3', entry: 'https://www.si.edu/', stages: smithsonianStages },
  { id: 'usgs-h3', entry: 'https://www.usgs.gov/special-topics/water-science-school', stages: waterStages },
  { id: 'wai-h3', entry: 'https://www.w3.org/WAI/tutorials/', stages: waiStages },
];
