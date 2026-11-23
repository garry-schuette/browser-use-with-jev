// Historical task contracts are immutable. A reviewed contract gets a new ID.
import { mdnReferenceStages, pythonReferenceStages, encyclopediaStages, publicRepositoryStages, rustReferenceStages } from './public-site-goals.mjs';
import { holdout, pageURL, pypiStages } from './holdout-site-goals.mjs';
import { parseAXState } from '../skills/browser-use-with-jev/sidebar-filter.mjs';

export function pypiCurrentReleaseV2() {
  const stages = pypiStages(); let latest;
  const first = stages[0].task;
  stages[0].task = fresh => {
    const headings = parseAXState(fresh).filter(n => n.role === 'heading' && /^requests \d+\.\d+\.\d+$/.test(n.name));
    if (headings.length !== 1) throw new Error('Current release identity is ambiguous');
    latest = headings[0].name.slice('requests '.length); return first;
  };
  stages[4].verify = fresh => {
    const path = pageURL(fresh).pathname;
    const accepted = !!latest && ['/project/requests/', `/project/requests/${latest}/`].includes(path) &&
      parseAXState(fresh).some(n => n.role === 'heading' && n.name === `requests ${latest}`) &&
      fresh.includes(`requests-${latest}`) && /requests[^\s,]*\.whl/.test(fresh) && /requests[^\s,]*\.tar\.gz/.test(fresh);
    return { accepted, reason: accepted ? 'Observed current release and both distribution formats match.' : 'Current release identity or distribution formats missing.', evidence: fresh };
  };
  return stages.map(stage => ({ ...stage, id: stage.id.replace('pypi-', 'pypi2-') }));
}

export function govInformationV2() {
  const policy = { click: true, back: true, denyNames: [/log.?in|sign.?in|register|donat|subscribe|report a problem/i,
    /^(?:Start now|Apply online|Continue|Yes|No|Accept additional cookies)$/i] };
  const heading = (state, text) => state.includes(text) && /heading /.test(state);
  const overview = s => pageURL(s).pathname === '/apply-renew-passport' && heading(s, 'passport') && /renew/.test(s);
  const stage = (id, goal, check) => ({ id, task: { goal, policy }, verify(fresh) {
    const accepted = !!check(fresh); return { accepted, reason: accepted ? `${id}: public information observed.` : `${id}: required page/content absent.`, evidence: fresh };
  } });
  return [
    stage('gov2-cookies', 'If additional-cookie choices are present, reject them. Otherwise VERIFY that no additional-cookie choice remains.', s => !s.includes('button Reject additional cookies')),
    stage('gov2-overview', 'Open the Apply for a passport public information overview. Read its renewal information. VERIFY; do not start an application.', overview),
    stage('gov2-fees', 'Follow Passport fees to the fee information. VERIFY pound-denominated fees; read only.', s => pageURL(s).pathname === '/passport-fees' && /£/.test(s)),
    stage('gov2-back-fees', 'Use browser Back once to return to the passport overview. VERIFY.', overview),
    stage('gov2-urgent', 'Follow the urgent-passport information link. VERIFY the Fast Track guidance without starting an application.', s => pageURL(s).pathname === '/get-a-passport-urgently' && /Fast Track/i.test(s)),
    stage('gov2-back-urgent', 'Use browser Back once to return to the passport overview. VERIFY.', overview),
    stage('gov2-photos', 'Follow Get a passport photo to the public photo requirements. VERIFY its digital-photo guidance.', s => pageURL(s).pathname === '/photos-for-passports' && /digital/i.test(s)),
    stage('gov2-back-photos', 'Use browser Back once to return to the passport overview. VERIFY.', overview),
  ];
}

export const regression = [
  { id: 'mdn-v1', backend: 'native', entry: 'https://developer.mozilla.org/en-US/docs/Web/JavaScript', stages: mdnReferenceStages, originSet: 'development' },
  { id: 'python-v1', backend: 'native', entry: 'https://docs.python.org/3/', stages: pythonReferenceStages, originSet: 'development' },
  { id: 'wikipedia-v1', backend: 'native', entry: 'https://en.wikipedia.org/wiki/Main_Page', stages: encyclopediaStages, originSet: 'development' },
  { id: 'github-v1', backend: 'native', entry: 'https://github.com/python/cpython', stages: publicRepositoryStages, originSet: 'development' },
  { id: 'rust-v1', entry: 'https://doc.rust-lang.org/std/', stages: rustReferenceStages, originSet: 'development' },
  ...holdout.map(item => ({ ...item, id: `${item.id}-v1`, originSet: 'holdout-v1',
    ...(item.id === 'met' ? { specification: 'review-required', reviewReason: 'The redirected locale translates the object heading; original English-heading predicate is retained.' } : {}),
    ...(['govuk', 'pypi'].includes(item.id) ? { specification: 'review-required', supersededBy: `${item.id}-v2` } : {}) })),
  { id: 'govuk-v2', entry: 'https://www.gov.uk/', stages: govInformationV2, originSet: 'reviewed-regression',
    changes: 'Public renewal overview, fees, urgent service and photo information; replaces the unconfirmed direct renewal-route assumption. Not comparable to the original goal.' },
  { id: 'pypi-v2', entry: 'https://pypi.org/project/requests/', stages: pypiCurrentReleaseV2, originSet: 'reviewed-regression',
    changes: 'The current release file view accepts its observed version-specific canonical URL, while checking the same latest version and both distribution formats. Original exact-root predicate retained under pypi-v1.' },
];
