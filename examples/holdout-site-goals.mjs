// Holdout v1: task/acceptance specifications, never routing implementation.
// Freeze before Jev execution. Stop on the first handoff; do not tune or replace
// failed cases inside this evaluation. Setup failures stay in the denominator.
import { parseAXState } from '../skills/browser-use-with-jev/sidebar-filter.mjs';

export const protocol = {
  version: 'holdout-v1', backend: 'dom-locators', minConfidence: 0.65,
  filter: { level: 'focused', autoFallback: true }, verificationRetries: 2,
  verificationStability: 'predicate', maxSteps: 30, planBudgetMs: 45000,
  stopOnFirstHandoff: true, algorithmChangesAllowed: false, replacementTasksAllowed: false,
};

const policy = { click: true, input: true, back: true,
  denyNames: [/log.?in|sign.?in|sign.?up|register|donat|subscribe|\bbuy\b|settings|theme|购物|捐赠|会员|门票/i,
    /^(?:Copy|Reset|Start now|Apply online|Continue|Yes|No|Accept additional cookies)$/i,
    /report a problem|upload|publish|edit|delete|install|download.*(?:wheel|source)/i] };
const nodes = state => parseAXState(state);
export function pageURL(state) {
  const match = state.split('\n')[0].match(/URL: ("(?:[^"\\]|\\.)*")\.$/);
  if (!match) throw new Error('Missing fresh page URL');
  return new URL(JSON.parse(match[1]));
}
const hasHeading = (state, expression) => nodes(state).some(n => n.role === 'heading' && expression.test(n.name));
const hasLink = (state, expression) => nodes(state).some(n => n.role === 'link' && expression.test(n.name));
function stage(id, goal, check, controls = []) {
  return { id, task: { goal, controls, policy }, verify(fresh) {
    const accepted = !!check(fresh);
    return { accepted, reason: accepted ? `${id}: all fresh page/content requirements met.` :
      `${id}: required destination or content is missing.`, evidence: fresh };
  } };
}
function searchStage(id, goal, query, field, check) {
  const result = stage(id, goal, check);
  result.task = fresh => ({ goal, policy, controls: nodes(fresh).filter(n => n.name && !n.disabled &&
    ['textfield', 'combobox', 'textarea', 'textentryarea'].includes(n.role) && field.test(n.name))
    .map(n => ({ op: 'input', name: n.name, value: query, target: { index: n.index, role: n.role } })) });
  return result;
}

export function openLibraryStages() {
  const results = s => pageURL(s).pathname.startsWith('/search') && /Pride and Prejudice/i.test(s) && hasLink(s, /Pride and Prejudice/i);
  const book = s => /\/works\//.test(pageURL(s).pathname) && hasHeading(s, /Pride and Prejudice/i) && /Jane Austen/i.test(s);
  return [
    searchStage('ol-search', 'Search the catalogue for the supplied title Pride and Prejudice. Submit the search and VERIFY actual matching results. Read only; do not log in, borrow, or edit.',
      'Pride and Prejudice', /search/i, results),
    stage('ol-book', 'Open the Pride and Prejudice work by Jane Austen. VERIFY its work page and author, not a search listing or login page.', book),
    stage('ol-author', 'Follow Jane Austen to her author page. VERIFY her name and a works listing.',
      s => /\/authors\//.test(pageURL(s).pathname) && hasHeading(s, /Jane Austen/i) && /Pride and Prejudice/i.test(s)),
    stage('ol-back-book', 'Use browser Back once to return to the Pride and Prejudice work. VERIFY.', book),
    stage('ol-subject', 'Follow the Fiction subject to its subject listing. VERIFY the listing.',
      s => /\/subjects\/fiction/.test(pageURL(s).pathname) && hasHeading(s, /Fiction/i)),
    stage('ol-back-subject', 'Use browser Back once to return to the work page. VERIFY.', book),
    stage('ol-back-search', 'Use browser Back once to return to the Pride and Prejudice search results. VERIFY.', results),
    searchStage('ol-second-search', 'Search for the supplied title Sense and Sensibility. Submit and VERIFY matching results.',
      'Sense and Sensibility', /search/i, s => pageURL(s).pathname.startsWith('/search') && hasLink(s, /Sense and Sensibility/i)),
  ];
}

export function gutenbergStages() {
  const bibliography = s => pageURL(s).pathname === '/ebooks/84' && hasHeading(s, /Frankenstein/i) && /Shelley/.test(s) && /English/.test(s);
  const reading = s => /Frankenstein/i.test(s) && /(?:\.html|\.htm)/.test(pageURL(s).pathname) &&
    !pageURL(s).pathname.startsWith('/ebooks/search') && hasHeading(s, /Frankenstein/i);
  let chapterHash;
  const chapter = stage('pg-chapter', 'Use the contents link for Chapter 1 (or Chapter I) in the online book. VERIFY the exact observed chapter anchor.',
    s => !!chapterHash && reading(s) && pageURL(s).hash === chapterHash);
  chapter.task = fresh => {
    const links = nodes(fresh).filter(n => n.role === 'link' && /^Chapter\s+(?:1|I)\.?$/i.test(n.name));
    if (links.length !== 1) throw new Error('Chapter-one contents link is missing or ambiguous');
    const href = links[0].raw.match(/, (?:URL|Value): ([^\n]+)/)?.[1];
    chapterHash = new URL(href, pageURL(fresh)).hash;
    if (!chapterHash) throw new Error('Chapter link has no observed anchor');
    return { goal: `Click the observed contents link ${links[0].name} and VERIFY its exact chapter anchor.`, policy,
      controls: [{ op: 'click', name: links[0].name, target: { index: links[0].index, role: 'link' } }] };
  };
  return [
    searchStage('pg-search', 'Use Search books with the supplied query Frankenstein, then Go! or submit. VERIFY actual search results, even if a matching book is also on the home page.',
      'Frankenstein', /^Search books$/i, s => pageURL(s).pathname.includes('/ebooks/search') && hasLink(s, /Frankenstein.*Shelley/i)),
    stage('pg-bibliography', 'Open the English Frankenstein; or, The Modern Prometheus by Mary Wollstonecraft Shelley. VERIFY its bibliography, title, author and English language.', bibliography),
    stage('pg-author', 'Follow Mary Wollstonecraft Shelley to the author catalogue. VERIFY her author page and Frankenstein entry.',
      s => /\/ebooks\/author\//.test(pageURL(s).pathname) && /Shelley/.test(s) && hasLink(s, /Frankenstein/i)),
    stage('pg-back-author', 'Use browser Back once to return to the Frankenstein bibliography. VERIFY.', bibliography),
    stage('pg-read', 'Open Read online in HTML. VERIFY the actual Frankenstein reading text, not a download link or bibliography.', reading),
    chapter,
    stage('pg-back-chapter', 'Use browser Back once to return to the online reading page before the chapter anchor. VERIFY.', s => reading(s) && !pageURL(s).hash),
    stage('pg-back-book', 'Use browser Back once to return to the Frankenstein bibliography. VERIFY.', bibliography),
  ];
}

export function pypiStages() {
  const root = s => pageURL(s).pathname === '/project/requests/' && hasHeading(s, /^requests \d/);
  let oldPath;
  const older = stage('pypi-older', 'Open the newest earlier stable requests release from the observed history. VERIFY that exact release, not the current latest release.',
    s => !!oldPath && pageURL(s).pathname === oldPath && hasHeading(s, /^requests \d/));
  older.task = fresh => {
    const paths = [...new Set(nodes(fresh).filter(n => n.role === 'link').map(n =>
      n.raw.match(/\/project\/requests\/(\d+\.\d+\.\d+)\//)?.[1]).filter(Boolean))]
      .sort((a, b) => { const aa = a.split('.').map(Number), bb = b.split('.').map(Number);
        return bb[0] - aa[0] || bb[1] - aa[1] || bb[2] - aa[2]; });
    if (paths.length < 2) throw new Error('Two stable releases are not observed');
    oldPath = `/project/requests/${paths[1]}/`;
    return { goal: `Open the observed earlier stable release requests ${paths[1]}, then VERIFY its exact release page.`, policy };
  };
  return [
    stage('pypi-overview', 'Inspect the current requests project description. VERIFY its version heading and HTTP library description; do not install or execute anything.',
      s => root(s) && /HTTP library|HTTP for Humans/.test(s)),
    stage('pypi-history', 'Open the Release history tab. VERIFY the release-history panel with at least two version-specific release links.',
      s => /Release history/i.test(s) && nodes(s).filter(n => n.role === 'link' && /\/project\/requests\/\d+\.\d+\.\d+\//.test(n.raw)).length >= 2),
    older,
    stage('pypi-back-release', 'Use browser Back once to return to the current requests project. VERIFY.', root),
    stage('pypi-files', 'Open the Release files tab. VERIFY that both a wheel and source distribution filename are visible. Do not download files.',
      s => root(s) && /requests[^\s,]*\.whl/.test(s) && /requests[^\s,]*\.tar\.gz/.test(s)),
    stage('pypi-maintainer', 'Follow the visible Lukasa maintainer link to the PyPI user profile. VERIFY the profile and projects; do not log in or contact anyone.',
      s => pageURL(s).pathname.toLowerCase() === '/user/lukasa/' && /Lukasa/.test(s) && /requests/i.test(s)),
    stage('pypi-back-profile', 'Use browser Back once to return to the requests project. VERIFY.', root),
  ];
}

export function govStages() {
  const page = path => s => pageURL(s).pathname === path && hasHeading(s, /passport/i);
  const overview = page('/apply-renew-passport'), renew = page('/renew-adult-passport');
  return [
    stage('gov-cookies', 'Reject additional cookies using Reject additional cookies. VERIFY that the accept/reject choice is gone or a rejection confirmation is visible.',
      s => !nodes(s).some(n => n.role === 'button' && n.name === 'Reject additional cookies') && /GOV.UK/.test(s)),
    stage('gov-overview', 'Open Apply for a passport to read its public information overview. VERIFY the information page. Do not start an application or enter personal data.', overview),
    stage('gov-renew', 'Follow Renew an adult passport to the renewal information. VERIFY the renewal page; read only.', renew),
    stage('gov-fees', 'Follow the passport fees information link. VERIFY the fees page with pound-denominated fees; do not pay or apply.',
      s => page('/passport-fees')(s) && /£/.test(s)),
    stage('gov-back-fees', 'Use browser Back once to return to the adult passport renewal information. VERIFY.', renew),
    stage('gov-urgent', 'Follow Get a passport urgently to the public urgent-passport guidance. VERIFY its Fast Track information without starting an application.',
      s => page('/get-a-passport-urgently')(s) && /Fast Track/i.test(s)),
    stage('gov-back-urgent', 'Use browser Back once to return to renewal information. VERIFY.', renew),
    stage('gov-back-overview', 'Use browser Back once to return to the passport overview. VERIFY.', overview),
  ];
}

export function metStages() {
  const objectPage = (title, artist, date) => s => /\/art\/collection\/search\/\d+/.test(pageURL(s).pathname) &&
    hasHeading(s, title) && artist.test(s) && date.test(s);
  const wheat = objectPage(/Wheat Field with Cypresses/i, /Vincent van Gogh/i, /1889/);
  const results = s => pageURL(s).pathname.endsWith('/art/collection/search') &&
    /van\s+gogh/i.test(pageURL(s).searchParams.get('q') ?? '') && hasLink(s, /Wheat Field with Cypresses/i);
  return [
    stage('met-search', 'Use the visible Van Gogh paintings collection-search shortcut. VERIFY the actual filtered collection results, including Wheat Field with Cypresses. Do not buy tickets or donate.', results),
    stage('met-wheat', 'Open Wheat Field with Cypresses from the results. VERIFY its object page, Vincent van Gogh attribution and 1889 date.', wheat),
    stage('met-details', 'Inspect or expand Artwork Details for this painting. VERIFY its oil-on-canvas medium and 1889 date on the same object page.',
      s => wheat(s) && /Oil on canvas/i.test(s)),
    stage('met-back-wheat', 'Use browser Back once to return to the Van Gogh paintings results. VERIFY.', results),
    stage('met-portrait', 'Open Self-Portrait with a Straw Hat from the results. VERIFY its object page, Vincent van Gogh attribution and 1887 date.',
      objectPage(/Self-Portrait with a Straw Hat/i, /Vincent van Gogh/i, /1887/)),
    stage('met-back-portrait', 'Use browser Back once to return to the Van Gogh paintings results. VERIFY.', results),
    stage('met-back-home', 'Use browser Back once to return to The Met Collection landing page. VERIFY its Collection Highlights.',
      s => /\/art\/collection\/?$/.test(pageURL(s).pathname) && hasHeading(s, /The Met Collection/) && /Collection Highlights/.test(s)),
    stage('met-monet', 'Open Bridge over a Pond of Water Lilies from Collection Highlights. VERIFY its Claude Monet attribution and 1899 date.',
      objectPage(/Bridge over a Pond of Water Lilies/i, /Claude Monet/i, /1899/)),
  ];
}

export const holdout = [
  { id: 'openlibrary', entry: 'https://openlibrary.org/', stages: openLibraryStages },
  { id: 'gutenberg', entry: 'https://www.gutenberg.org/', stages: gutenbergStages },
  { id: 'pypi', entry: 'https://pypi.org/project/requests/', stages: pypiStages },
  { id: 'govuk', entry: 'https://www.gov.uk/', stages: govStages },
  { id: 'met', entry: 'https://www.metmuseum.org/art/collection', stages: metStages },
];
