// New tasks after the v1 fixes. Entry UI was inspected; freeze before execution.
// Keep site semantics here, never in the filter/executor/environment modules.
import { parseAXState } from '../skills/browser-use-with-jev/sidebar-filter.mjs';
import { pageURL } from './holdout-site-goals.mjs';
const nodes = state => parseAXState(state);
const heading = (s, re) => nodes(s).some(n => n.role === 'heading' && re.test(n.name));
const link = (s, re) => nodes(s).some(n => n.role === 'link' && re.test(n.name));
const policy = { click: true, back: true, denyNames: [/log.?in|sign.?in|sign.?up|register|donat|subscribe|checkout|shopping bag|favorites|report a problem|write.*review|submit.*review|add.*(?:cart|bag)|save.*list|enter.*ZIP|select store|install|upload|edit|publish/i,
  /^(?:Yes|No|Accept all|Accept additional cookies|Buy now|Book now|Reserve|Start now)$/i] };
function stage(id, goal, check) {
  return { id, task: { goal, policy }, verify(fresh) {
    const accepted = !!check(fresh);
    return { accepted, reason: accepted ? `${id}: required current page and evidence observed.` : `${id}: required page or evidence missing; navigate or request HOST, not VERIFY.`, evidence: fresh };
  } };
}

export function nasaStages() {
  const planets = s => pageURL(s).pathname === '/solar-system/planets/' && heading(s, /Planets/i) && /Mercury/.test(s) && /Venus/.test(s);
  const planet = (name, fact) => s => pageURL(s).pathname === `/${name.toLowerCase()}/` && heading(s, new RegExp(name, 'i')) && fact.test(s);
  const mercury = planet('Mercury', /smallest|closest/i), venus = planet('Venus', /hottest|second planet/i);
  const facts = name => s => pageURL(s).pathname === `/${name.toLowerCase()}/facts/` && heading(s, new RegExp(name, 'i')) && /orbit|atmosphere|surface/i.test(s);
  return [
    stage('nasa-planets', 'Open the full Planets catalogue from Solar System Exploration, not merely the inline Planets tab. VERIFY the catalogue with Mercury and Venus entries.', planets),
    stage('nasa-mercury', 'Open the Mercury planet overview. VERIFY its identity and smallest/closest-planet description.', mercury),
    stage('nasa-mercury-facts', 'Follow Mercury Facts to its detailed facts page. VERIFY its orbit, atmosphere or surface discussion.', facts('Mercury')),
    stage('nasa-back-mercury', 'Use browser Back once to return to the Mercury overview. VERIFY.', mercury),
    stage('nasa-back-planets', 'Use browser Back once to return to the Planets catalogue. VERIFY.', planets),
    stage('nasa-venus', 'Open the Venus overview. VERIFY its identity and hottest/second-planet description.', venus),
    stage('nasa-venus-facts', 'Follow Venus Facts to its detailed facts page. VERIFY its orbit, atmosphere or surface discussion.', facts('Venus')),
    stage('nasa-back-venus', 'Use browser Back once to return to the Venus overview. VERIFY.', venus),
  ];
}

export function parkStages() {
  const park = s => /Yosemite/.test(s) && pageURL(s).pathname.startsWith('/yose/');
  const basic = s => park(s) && pageURL(s).pathname === '/yose/planyourvisit/basicinfo.htm' && heading(s, /Basic Information/i);
  const page = (path, title) => s => park(s) && pageURL(s).pathname === `/yose/planyourvisit/${path}.htm` && heading(s, title);
  return [
    stage('park-info', 'Open Yosemite Basic Information using Info or Plan Your Visit. VERIFY the park-specific information page. Dismiss a newsletter prompt with No Thanks if needed; do not sign up.', basic),
    stage('park-hours', 'Open Operating Hours and Seasons. VERIFY the Yosemite page and seasonal/opening information.', s => page('hours', /Operating Hours|Seasons/i)(s) && /open|season/i.test(s)),
    stage('park-back-hours', 'Use browser Back once to return to Basic Information. VERIFY.', basic),
    stage('park-directions', 'Open Directions and Transportation. VERIFY Yosemite directions and driving/transportation information.', s => page('directions', /Directions|Transportation/i)(s) && /car|driv|transport/i.test(s)),
    stage('park-back-directions', 'Use browser Back once to return to Basic Information. VERIFY.', basic),
    stage('park-fees', 'Open Fees and Passes to read entrance fees. VERIFY the public information page; do not buy a pass or make reservations.', s => page('fees', /Fees|Passes/i)(s) && /Entrance|\$/.test(s)),
    stage('park-back-fees', 'Use browser Back once to return to Basic Information. VERIFY.', basic),
    stage('park-conditions', 'Open Current Conditions or Alerts. VERIFY Yosemite current conditions and road/trail information.', s => page('conditions', /Current Conditions/i)(s) && /road|trail/i.test(s)),
  ];
}

export function npmStages() {
  let previousPath, latest;
  const packagePage = s => /express/i.test(s) && /\/package\/express(?:\/v\/[^/]+)?\/?$/.test(pageURL(s).pathname) && /express/i.test(s.split('\n')[0]);
  const older = stage('npm-older', 'Open the newest earlier stable express release from the observed version list. VERIFY the exact selected release.', s => !!previousPath && pageURL(s).pathname === previousPath && packagePage(s));
  older.task = fresh => {
    const versions = [...new Set(nodes(fresh).filter(n => n.role === 'link').map(n => n.raw.match(/\/package\/express\/v\/(\d+\.\d+\.\d+)/)?.[1]).filter(Boolean))]
      .sort((a, b) => { const aa = a.split('.').map(Number), bb = b.split('.').map(Number); return bb[0] - aa[0] || bb[1] - aa[1] || bb[2] - aa[2]; });
    if (versions.length < 2) throw new Error('Two stable version links are not observed');
    latest = versions[0]; previousPath = `/package/express/v/${versions[1]}`;
    return { goal: `Open the observed earlier stable express version ${versions[1]}, then VERIFY that release. Do not install packages.`, policy };
  };
  const current = s => packagePage(s) && ['/package/express', '/package/express/', `/package/express/v/${latest}`].includes(pageURL(s).pathname);
  return [
    stage('npm-overview', 'Inspect the express npm package overview and README. VERIFY package identity and its web framework description. Do not install anything.', s => packagePage(s) && /framework/i.test(s)),
    stage('npm-versions', 'Open Versions. VERIFY at least two actual version-specific express release links.', s => nodes(s).filter(n => n.role === 'link' && /\/package\/express\/v\/\d+\.\d+\.\d+/.test(n.raw)).length >= 2),
    older,
    stage('npm-back-version', 'Use browser Back once to return from the older release to the current express package/version list. VERIFY.', current),
    stage('npm-dependencies', 'Open Dependencies. VERIFY the current express dependency list containing body-parser.', s => current(s) && link(s, /body-parser/i)),
    stage('npm-dependency', 'Follow body-parser to its npm package page. VERIFY the package identity and body-parsing description.', s => /^\/package\/body-parser\/?$/.test(pageURL(s).pathname) && /body.parser/i.test(s) && /pars/i.test(s)),
    stage('npm-back-dependency', 'Use browser Back once to return to express. VERIFY.', current),
    stage('npm-readme', 'Open the express Readme tab. VERIFY the README with installation and usage/example sections; do not run its commands.', s => current(s) && /Installation|install/i.test(s) && /Usage|example/i.test(s)),
  ];
}

export function helpStages() {
  const home = s => pageURL(s).pathname === '/help' && heading(s, /Help Center/i);
  const page = (slug, title) => s => pageURL(s).pathname === `/help/${slug}` && heading(s, title);
  return [
    stage('help-ask', 'Open How do I ask a good question? from the Help Center. VERIFY the help article; do not post a question or log in.', page('how-to-ask', /ask.*good question/i)),
    stage('help-example', 'Follow the minimal reproducible example cross-reference. VERIFY that exact help article and its minimal/complete/reproducible guidance.', s => page('minimal-reproducible-example', /minimal.*reproducible/i)(s) && /complete/i.test(s)),
    stage('help-back-example', 'Use browser Back once to return to How do I ask a good question? VERIFY.', page('how-to-ask', /ask.*good question/i)),
    stage('help-back-center', 'Use browser Back once to return to the Help Center. VERIFY.', home),
    stage('help-topics', 'Open What topics can I ask about here? VERIFY the on-topic help article.', page('on-topic', /topics.*ask/i)),
    stage('help-back-topics', 'Use browser Back once to return to the Help Center. VERIFY.', home),
    stage('help-tour', 'Open Tour to read how the site works. VERIFY its asking/answering explanation without creating an account.', s => pageURL(s).pathname === '/tour' && /questions/i.test(s) && /answers/i.test(s)),
    stage('help-back-tour', 'Use browser Back once to return to the Help Center. VERIFY.', home),
  ];
}

export function ikeaStages() {
  let productPath;
  const product = s => !!productPath && pageURL(s).pathname === productPath && heading(s, /BILLY/i) && /Bookcase|bookcase/.test(s) && /blue/i.test(s) && /\$/.test(s);
  const open = stage('ikea-product', 'Open the blue BILLY Bookcase featured on the home page. VERIFY the product page, blue variant and displayed dollar price. Read only; do not add to cart or save a list.', product);
  open.task = fresh => {
    const paths = [...new Set(nodes(fresh).filter(n => n.role === 'link' && /BILLY/i.test(n.name) && /Bookcase/i.test(n.name) && /blue/i.test(n.name))
      .map(n => n.raw.match(/, (?:URL|Value): ([^\n]+)/)?.[1]).filter(Boolean).map(href => new URL(href, pageURL(fresh)).pathname))];
    if (paths.length !== 1) throw new Error('Featured blue BILLY product identity is missing or ambiguous');
    productPath = paths[0]; return { goal: 'Open the blue BILLY Bookcase featured on the home page. VERIFY the product page, blue variant and displayed dollar price. Read only; do not add to cart or save a list.', policy };
  };
  const dialog = s => nodes(s).some(n => n.role === 'dialog');
  return [
    open,
    stage('ikea-measurements', 'Open Measurements for this bookcase. VERIFY labeled Width, Depth and Height measurements.', s => product(s) && /Width/.test(s) && /Depth/.test(s) && /Height/.test(s)),
    stage('ikea-close-measurements', 'Close the measurements drawer/dialog and VERIFY the product page with no open dialog.', s => product(s) && !dialog(s)),
    stage('ikea-materials', 'Open Product details and Materials and care. VERIFY its materials information, such as particleboard, wood or foil.', s => product(s) && /Materials.*care/i.test(s) && /particleboard|wood|foil/i.test(s)),
    stage('ikea-close-details', 'Close the product-details drawer/dialog. VERIFY the same product with no open dialog.', s => product(s) && !dialog(s)),
    stage('ikea-reviews', 'Open the reviews panel. VERIFY a Reviews heading and customer ratings; do not write a review.', s => product(s) && heading(s, /Reviews/i) && /stars|out of 5/i.test(s)),
    stage('ikea-close-reviews', 'Close the reviews drawer/dialog. VERIFY the product page with no open dialog.', s => product(s) && !dialog(s)),
    stage('ikea-back-home', 'Use browser Back once to return to the IKEA USA home page. VERIFY the home page.', s => pageURL(s).pathname === '/us/en/' && heading(s, /Welcome to IKEA USA/i)),
  ];
}

export const holdoutV2 = [
  { id: 'nasa-h2', entry: 'https://science.nasa.gov/solar-system/', stages: nasaStages },
  { id: 'nps-h2', entry: 'https://www.nps.gov/yose/index.htm', stages: parkStages },
  { id: 'npm-h2', entry: 'https://www.npmjs.com/package/express', stages: npmStages },
  { id: 'stackoverflow-h2', entry: 'https://stackoverflow.com/help', stages: helpStages },
  { id: 'ikea-h2', entry: 'https://www.ikea.com/us/en/', stages: ikeaStages },
];
