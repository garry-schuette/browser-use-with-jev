// Promotion happens after evaluation; original task files and run results stay
// immutable. Do not treat a future rerun of these cases as a new holdout.
import { regression } from './site-regression.mjs';
import { holdoutV2 } from './holdout-v2-goals.mjs';
import { holdoutV3 } from './holdout-v3-goals.mjs';
import { fiveRoundGoals } from './five-round-goals.mjs';
import { fiveRoundGoals as originalFiveRoundGoals } from './five-round-goals-v1.mjs';

// The evaluated current five-task subset can also be passed directly to the
// parallel runner. Keep its observed DOM capabilities with each definition.
export const fiveRoundRegression = fiveRoundGoals.map(task => ({ ...task,
  originSet: 'five-round-development', backend: 'dom-locators',
}));

const fiveRoundHistorical = originalFiveRoundGoals.filter(task =>
  ['python-paths-v1', 'hn-discussions-v1'].includes(task.id)).map(task => ({ ...task,
  originSet: 'five-round-development-original', backend: 'dom-locators', specification: 'review-required',
  supersededBy: task.id === 'python-paths-v1' ? 'python-paths-v2' : 'hn-discussions-v2',
  reviewReason: task.id === 'python-paths-v1' ?
    'The actual path-like glossary definition documents str, bytes, os.PathLike and os.fspath(), not the __fspath__ text required by v1.' :
    'The actual second ask page can contain ranked discussions without an Ask HN: title prefix; the original prefix requirement is retained.',
}));

export const regressionCatalog = [
  ...regression,
  ...holdoutV2.map(task => ({ ...task, originSet: 'holdout-v2',
    ...(['nasa-h2', 'ikea-h2'].includes(task.id) ? { specification: 'review-required',
      reviewReason: task.id === 'nasa-h2' ? 'Observed Mercury landing page is /mercury/facts/, while the frozen overview predicate requires /mercury/.' :
        'Measurements is an inline tab/region; frozen task assumes a closable drawer and rejects any dialog, including unrelated Privacy UI.' } : {}) })),
  ...holdoutV3.map(task => ({ ...task, originSet: 'holdout-v3',
    ...(task.id === 'smithsonian-h3' ? { specification: 'review-required',
      reviewReason: 'The collapsed-search stage builds input controls before a field is available; split reveal/input phases or review dynamic binding in a new contract version.' } : {}) })),
  ...fiveRoundHistorical,
  ...fiveRoundRegression,
];

export const regressionResultFiles = [
  'docs/holdout-v1-results.json',
  'docs/regression-v2-results.json',
  'docs/holdout-v2-results.json',
  'docs/automated-regression-smoke-results.json',
  'docs/holdout-v3-results.json',
  'docs/five-round-results.json',
];
