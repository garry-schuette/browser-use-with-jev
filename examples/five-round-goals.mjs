// Fixed real, public, unauthenticated workflows. Never routing rules.
import { parseAXState } from '../skills/browser-use-with-jev/sidebar-filter.mjs';
import { pageURL } from './holdout-site-goals.mjs';
const nodes = parseAXState;
const policy = { click: true, back: true, keys: ['Enter'], denyNames: [
  /log.?in|sign.?in|sign.?up|donat|subscribe|upvote|^reply$|^submit$|edit|publish|^download\b|theme|settings|^copy$|^reset$/i,
] };
const heading = (s, re) => nodes(s).some(n => n.role === 'heading' && re.test(n.name));
const path = (s, suffix) => pageURL(s).pathname.endsWith(suffix);
const href = (n, s) => { try { return new URL(n.raw.match(/, (?:URL|Value): ([^\n]+)/)?.[1], pageURL(s)); } catch { return null; } };
function termDefinition(s, name) {
  const entries = nodes(s), index = entries.findIndex(n => n.role === 'term' && n.name === name);
  if (index < 0) return '';
  const end = entries.slice(index + 1).find(n => n.role === 'term');
  return s.split('\n').slice(entries[index].lineNumber, end?.lineNumber).join('\n');
}
function stage(id, goal, check, controls = []) {
  return { id, task: { goal: `${goal} Read only; stay on this site and do not log in.`, policy, controls },
    verify: fresh => { const accepted = !!check(fresh); return { accepted,
      reason: accepted ? `${id}: fresh destination and required content confirmed.` : `${id}: destination/content requirements missing. Continue using observed controls, or HOST.`, evidence: fresh }; } };
}
const back = (id, destination, check) => stage(id, `Use browser Back once to return to ${destination}; VERIFY.`, check);

export function pythonStages() {
  const module = s => path(s, '/library/pathlib.html') && heading(s, /^pathlib/) && /PurePath/.test(s) && /PathLike/.test(s);
  const glossary = s => path(s, '/glossary.html') && pageURL(s).hash === '#term-path-like-object' &&
    ['str', 'bytes', 'os.PathLike', 'os.fspath()'].every(word => termDefinition(s, 'path-like object').includes(word));
  const search = stage('py-search', 'Use Quick search to submit the supplied query pathlib. VERIFY matching search results, not the homepage.',
      s => path(s, '/search.html') && pageURL(s).searchParams.get('q') === 'pathlib' && nodes(s).some(n => n.role === 'link' && /pathlib/.test(n.name)),
      [{ op: 'input', name: 'Quick search', value: 'pathlib' }]);
  const original = search.task;
  search.task = fresh => ({ ...original, controls: nodes(fresh).filter(n => n.role === 'textfield' && n.name === 'Quick search' && !n.disabled)
    .map(n => ({ op: 'input', name: n.name, value: 'pathlib', target: { index: n.index, role: n.role } })) });
  return [search,
    stage('py-module', 'Open the pathlib module reference from results. VERIFY concrete and pure path documentation.', module),
    stage('py-pathlike', 'Follow the os.PathLike cross-reference to its protocol documentation. VERIFY __fspath__ in the os module.',
      s => path(s, '/library/os.html') && pageURL(s).hash === '#os.PathLike' && /__fspath__/.test(s)),
    back('py-back-os', 'pathlib', module),
    stage('py-glossary', 'Follow the path-like object glossary link. VERIFY its definition, str/bytes representations, os.PathLike protocol and os.fspath() conversion.', glossary),
    back('py-back-glossary', 'pathlib', module),
  ];
}
export function mdnStages() {
  const article = name => s => path(s, `/Promise/${name}`) && heading(s, new RegExp(`^Promise\\.${name}\\(\\)$`)) && /Return value/.test(s);
  const all = article('all'), settled = article('allSettled'), any = article('any');
  return [
    stage('mdn-search', 'Expand site Search if needed, enter the supplied query Promise.all, and open the exact Promise.all() reference. VERIFY the actual article.', all,
      [{ op: 'input', name: 'Search', value: 'Promise.all' }]),
    stage('mdn-settled', 'Follow Promise.allSettled() to compare its fulfilled/rejected outcome behavior. VERIFY the reference and status/value/reason evidence.', s => settled(s) && /status/.test(s) && /reason/.test(s)),
    back('mdn-back-settled', 'Promise.all()', all),
    stage('mdn-any', 'Follow Promise.any() and inspect its first-fulfillment behavior. VERIFY the article and AggregateError evidence.', s => any(s) && /AggregateError/.test(s)),
    stage('mdn-aggregate', 'Follow AggregateError to its reference. VERIFY the aggregate-error definition and errors property.',
      s => path(s, '/AggregateError') && heading(s, /^AggregateError$/) && /errors/.test(s)),
    back('mdn-back-error', 'Promise.any()', any),
  ];
}
export function gutenbergStages() {
  const book = s => /^\/ebooks\/\d+$/.test(pageURL(s).pathname) && heading(s, /Pride and Prejudice.*Austen/i) && /English/.test(s);
  const reading = s => /\/ebooks\/\d+\.html\.images$|\/files\/\d+\/.*\.html$|\/cache\/epub\/\d+\/.*\.html$/.test(pageURL(s).pathname) && /Pride and Prejudice/i.test(s) && /Chapter I|CHAPTER I|Chapter 1/i.test(s);
  let anchor;
  const chapter = stage('pg-chapter', 'Open the first chapter using the reading text contents link. VERIFY its exact observed anchor.', s => reading(s) && !!anchor && pageURL(s).hash === anchor);
  chapter.task = fresh => {
    const links = nodes(fresh).filter(n => n.role === 'link' && /^(?:Chapter[:\s]+(?:I|1)[.,]*|I[.,]*)$/i.test(n.name));
    const hashes = [...new Set(links.map(n => href(n, fresh)?.hash).filter(Boolean))];
    if (hashes.length !== 1) throw new Error('First chapter link missing or ambiguous');
    anchor = hashes[0]; return { goal: 'Follow the first chapter contents link and VERIFY its observed anchor.', policy };
  };
  return [
    stage('pg-search', 'Search books for the supplied query Pride and Prejudice and submit with Go!. VERIFY actual matching results.',
      s => pageURL(s).pathname.includes('/ebooks/search') && nodes(s).some(n => n.role === 'link' && /Pride and Prejudice.*Austen/i.test(n.name)),
      [{ op: 'input', name: 'Search books', value: 'Pride and Prejudice' }]),
    stage('pg-book', 'Open the English Pride and Prejudice by Jane Austen. VERIFY title, author and English language in the bibliography.', book),
    stage('pg-author', 'Follow Jane Austen to her author catalogue. VERIFY Pride and Prejudice and Sense and Sensibility are listed.',
      s => /\/ebooks\/author\//.test(pageURL(s).pathname) && /Austen/.test(s) && /Pride and Prejudice/.test(s) && /Sense and Sensibility/.test(s)),
    back('pg-back-author', 'Pride and Prejudice bibliography', book),
    stage('pg-read', 'Open Read online in HTML. VERIFY the full reading text with chapter contents, not the bibliography.', reading), chapter,
  ];
}
export function waiStages() {
  const images = s => path(s, '/WAI/tutorials/images/') && heading(s, /^Images(?: Tutorial)?$/i) && /alt/.test(s);
  const page = (slug, re) => s => path(s, `/WAI/tutorials/images/${slug}/`) && heading(s, re) && /alt/.test(s);
  return [
    stage('wai-images', 'Open the Images Tutorial. VERIFY its alternative-text guidance.', images),
    stage('wai-decorative', 'Open Decorative Images. VERIFY the empty alt attribute guidance.', s => page('decorative', /Decorative Images/i)(s) && /empty|null/i.test(s)),
    back('wai-back-decorative', 'Images Tutorial', images),
    stage('wai-functional', 'Open Functional Images. VERIFY accessible names for linked/button images.', s => page('functional', /Functional Images/i)(s) && /button|link/i.test(s)),
    back('wai-back-functional', 'Images Tutorial', images),
    stage('wai-tree', 'Open the alt Decision Tree. VERIFY its decisions about text, function and decorative use.',
      s => path(s, '/WAI/tutorials/images/decision-tree/') && heading(s, /Decision Tree/i) && /decorative/i.test(s) && /function/i.test(s)),
  ];
}
export function hnStages() {
  const listing = page => s => pageURL(s).pathname === '/ask' && (page === 1 ? !pageURL(s).search : pageURL(s).searchParams.get('p') === '2') &&
    /Title: "Ask \| Hacker News"/.test(s.split('\n')[0]) && nodes(s).some(n => n.role === 'link' && href(n, s)?.pathname === '/item');
  const discussion = page => {
    let selected;
    const result = stage(`hn-discussion-${page}`, 'Open the highest-ranked Ask HN discussion with existing comments. VERIFY the exact thread; do not reply or vote.',
      s => !!selected && pageURL(s).pathname === '/item' && pageURL(s).searchParams.get('id') === selected.id && s.includes(selected.title) && nodes(s).some(n => n.role === 'link' && n.name === 'reply'));
    result.task = fresh => {
      if (!listing(page)(fresh)) throw new Error('Wrong ranked listing');
      const links = nodes(fresh).filter(n => n.role === 'link');
      const eligible = links.filter(n => n.name && !/^\d+\s+(?:comments?|hours?|minutes?|days?)\b|^hide$|^discuss$/i.test(n.name) && href(n, fresh)?.pathname === '/item').map(n => ({ title: n.name, id: href(n, fresh)?.searchParams.get('id') }))
        .filter(n => n.id && links.some(l => /^\d+\s+comments?$/.test(l.name) && href(l, fresh)?.searchParams.get('id') === n.id));
      selected = eligible[0]; if (!selected) throw new Error('No ranked discussion with comments observed');
      return { goal: `Open the highest-ranked discussion with comments: ${selected.title}. VERIFY the exact comment thread. Do not vote, reply, submit or log in.`, policy };
    }; return result;
  };
  return [stage('hn-ask', 'Open ask from the navigation. VERIFY the Ask HN ranked listing.', listing(1)), discussion(1),
    back('hn-back-first', 'first Ask HN listing', listing(1)),
    stage('hn-more', 'Click More once. VERIFY the second Ask HN listing.', listing(2)), discussion(2),
    back('hn-back-second', 'second Ask HN listing', listing(2))];
}
export const fiveRoundGoals = [
  { id: 'python-paths-v2', entry: 'https://docs.python.org/3/', stages: pythonStages, domOptions: { duplicateInputs: true, duplicateButtons: true } },
  { id: 'mdn-promises-v1', entry: 'https://developer.mozilla.org/en-US/', stages: mdnStages },
  { id: 'gutenberg-austen-v1', entry: 'https://www.gutenberg.org/', stages: gutenbergStages },
  { id: 'wai-images-v1', entry: 'https://www.w3.org/WAI/tutorials/', stages: waiStages },
  { id: 'hn-discussions-v2', entry: 'https://news.ycombinator.com/', stages: hnStages },
];
