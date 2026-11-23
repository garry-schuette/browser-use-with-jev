// Live task specifications, not routing rules. Website names, document paths,
// queries and acceptance conditions belong here, never in sidebar-filter.mjs.
import { scopeAXState, parseAXState } from '../skills/browser-use-with-jev/sidebar-filter.mjs';

export const readOnlyPolicy = {
  click: true, input: true, back: true,
  denyNames: [/log.?in|sign.?in|sign.?up|donat|subscribe|\bbuy\b|settings|theme|report a problem|view.*github|external/i,
    /^Copy$|^Reset$|^Yes$|^No$/],
};

export function checkedStage(goal, check, reason, controls = []) {
  return { task: { goal, controls, policy: readOnlyPolicy },
    verify(fresh) { const accepted = check(fresh); return { accepted,
      reason: accepted ? reason : `Required condition not yet met: ${reason}`, evidence: fresh }; },
  };
}

export function consoleOutput(state) {
  const scoped = scopeAXState(state, { id: 'console' });
  if (scoped.error) return [];
  return scoped.state.split('\n').filter(line => /\btext >/.test(line))
    .map(line => line.replace(/^\s*\d+ text >\s*/, ''));
}

export function mdnReferenceStages() {
  const article = (method, state) => state.includes(`heading Array.prototype.${method}()`) &&
    state.includes(`/Array/${method}"`) && state.includes('heading Parameters') &&
    state.includes('heading Return value') && /sparse array/.test(state);
  const open = method => checkedStage(
    `Open the JavaScript Array.prototype.${method}() reference article using visible links, ` +
    'then VERIFY that the requested article is open. The host verifier extracts parameters, returns and sparse-array behavior from the full article. Stay on MDN.',
    state => article(method, state), `Fresh full ${method} reference and all required sections observed.`);
  const run = method => checkedStage(
    `On the current ${method} article execute the ORIGINAL built-in demo with Run exactly once, ` +
    'then VERIFY actual Console output. Do not edit, reset or copy code. Runs on other pages do not count.',
    state => article(method, state) && consoleOutput(state).length > 0,
    `Fresh ${method} article and actual console output observed.`);
  return [
    checkedStage('Use the visible MDN site Search with the host-provided query Array.prototype.map. ' +
      'Open the exact JavaScript Array.prototype.map() article, not TypedArray or flatMap, then VERIFY.',
    state => article('map', state), 'Exact map article and required sections observed.',
    [{ op: 'input', name: 'Search', value: 'Array.prototype.map' }]),
    run('map'), open('filter'), run('filter'), open('reduce'), run('reduce'),
    checkedStage('Follow the iterative method or iterative methods link to the Array overview and its ' +
      'Iterative methods section. Inspect callback rules, then VERIFY.',
    state => /heading Array, Value: 1/.test(state) && state.includes('heading Iterative methods') && state.includes('callbackFn'),
    'Array overview and iterative-method rules observed.'),
    checkedStage('Use browser Back exactly once to return from Array overview to the reduce() reference. Then VERIFY.',
      state => article('reduce', state), 'Returned to reduce reference.'),
    checkedStage('Use browser Back exactly once to return from reduce() to the filter() reference. Then VERIFY.',
      state => article('filter', state), 'Returned to filter reference.'),
    checkedStage('Follow the shallow copy glossary link in the filter article. Read the definition and ' +
      'the shared nested-reference caveat, then VERIFY.',
    state => state.includes('heading Shallow copy') && state.includes('/Glossary/Shallow_copy') && state.includes('nested'),
    'Shallow copy glossary and nested-reference caveat observed.'),
    checkedStage('Follow the Deep copy glossary link. Inspect its difference from shallow copying, then VERIFY.',
      state => state.includes('heading Deep copy') && state.includes('/Glossary/Deep_copy') && state.includes('references'),
      'Deep copy glossary and reference independence observed.'),
  ];
}

// Bind the same authorized literal to every observed matching field. The model
// chooses an exact identity; the host never guesses the first duplicated field.
export function observedInputs(state, name, value) {
  return parseAXState(state).filter(entry => entry.name === name &&
    ['textfield', 'combobox', 'textarea', 'textentryarea'].includes(entry.role))
    .map(entry => ({ op: 'input', name, value, target: { index: entry.index, role: entry.role } }));
}

export function pythonReferenceStages() {
  const modulePage = state => state.split('\n')[0].includes('/library/functools.html') &&
    /heading functools/.test(state);
  const moduleEvidence = state => modulePage(state) &&
    ['ID: functools.reduce', 'iterable', 'initial', 'ID: functools.lru_cache', 'maxsize', 'typed',
      'ID: functools.cached_property', '__dict__'].every(value => state.includes(value));
  const search = checkedStage('Use Quick search to submit the host-provided query functools, then VERIFY actual search results containing the functools module reference.',
    state => state.split('\n')[0].includes('/search.html?') && state.split('\n')[0].includes('q=functools') && /link[^\n]*functools/.test(state),
    'Submitted functools search and actual module result link observed.');
  search.task = fresh => ({ goal: 'Use Quick search to submit the host-provided query functools, then VERIFY actual search results containing the functools module reference.',
    policy: readOnlyPolicy, controls: observedInputs(fresh, 'Quick search', 'functools') });
  return [search,
    checkedStage('Open the functools module reference from the search results, then VERIFY the exact module page. The host verifier extracts reduce, lru_cache and cached_property parameters from the full article.',
      moduleEvidence, 'functools overview, reduce initial value, lru_cache parameters and cached_property dictionary requirement observed.'),
    checkedStage('Follow the itertools.accumulate() cross-reference from reduce to the itertools module. Inspect accumulate and its initial value, then VERIFY.',
      state => state.split('\n')[0].includes('/library/itertools.html#itertools.accumulate') && state.includes('initial') && state.includes('accumulate'),
      'itertools.accumulate cross-reference and initial-value evidence observed.'),
    checkedStage('Use browser Back once to return from itertools.accumulate to the functools reference, then VERIFY.',
      modulePage, 'Returned to functools reference.'),
    checkedStage('Follow the visible How do I cache method calls? FAQ link. Inspect its explanation, then VERIFY the FAQ section.',
      state => state.split('\n')[0].includes('/faq/programming.html#faq-cache-method-calls') && state.includes('cache'),
      'Programming FAQ cache-method-calls section observed.'),
    checkedStage('Use browser Back exactly once to return from the caching FAQ to functools, then VERIFY.',
      modulePage, 'Returned from caching FAQ to functools.'),
    checkedStage('Follow the hashable glossary link from the functools article. Inspect the definition of hashability, then VERIFY the glossary section.',
      state => state.split('\n')[0].includes('/glossary.html#term-hashable') && state.includes('hash value'),
      'Hashable glossary definition observed.'),
  ];
}

export function encyclopediaStages() {
  const article = (title, state) => state.split('\n')[0].includes(`Title: "${title}`) &&
    state.includes(`heading ${title}, Value: 1`) && state.includes('ID: bodyContent');
  return [
    checkedStage('Use Search Wikipedia with the host-provided query Ada Lovelace and open the exact biography article. Then VERIFY that Ada Lovelace is the current article. Do not log in, edit, save, or open other domains.',
      state => article('Ada Lovelace', state) && state.includes('1815') && state.includes('1852'),
      'Ada Lovelace biography and dates observed.',
      [{ op: 'input', name: 'Search Wikipedia', value: 'Ada Lovelace' }]),
    checkedStage('Follow the Analytical Engine article link from Ada Lovelace, then VERIFY the destination article. The host extracts the inventor and machine description.',
      state => article('Analytical engine', state) && state.includes('Charles Babbage'),
      'Analytical engine article and Babbage association observed.'),
    checkedStage('Follow Charles Babbage to his biography article, then VERIFY the destination. The host extracts the dates and occupation.',
      state => article('Charles Babbage', state) && state.includes('1791') && state.includes('1871'),
      'Charles Babbage biography and dates observed.'),
    checkedStage('Use browser Back exactly once to return from Charles Babbage to the Analytical engine article, then VERIFY.',
      state => article('Analytical engine', state), 'Returned to Analytical engine.'),
    checkedStage('Use browser Back exactly once to return from Analytical engine to Ada Lovelace, then VERIFY.',
      state => article('Ada Lovelace', state), 'Returned to Ada Lovelace.'),
    checkedStage('Follow Lord Byron from the Ada Lovelace biography to his own biography article, then VERIFY the destination.',
      state => article('Lord Byron', state) && state.includes('1788') && state.includes('1824'),
      'Lord Byron biography and dates observed.'),
    checkedStage('Use browser Back exactly once to return from Lord Byron to Ada Lovelace, then VERIFY.',
      state => article('Ada Lovelace', state), 'Returned from Lord Byron to Ada Lovelace.'),
  ];
}

export function publicRepositoryStages() {
  const root = state => /URL: "https:\/\/github\.com\/python\/cpython\/?"\./.test(state.split('\n')[0]) && state.includes('table Folders and files');
  const lib = state => state.split('\n')[0].includes('/python/cpython/tree/main/Lib"') && state.includes('textwrap.py');
  const stages = [
    checkedStage('Open the README.rst FILE from the python/cpython repository file listing, not the README tab or a README anchor. Then VERIFY the file view. Do not edit, star, fork, watch or use account features.',
      state => state.split('\n')[0].includes('/python/cpython/blob/main/README.rst') && state.includes('Python Software Foundation'),
      'README.rst file view and project information observed.'),
    checkedStage('Use browser Back exactly once to return from README.rst to the repository root file listing, then VERIFY.',
      root, 'Returned to the public repository root.'),
    checkedStage('Open the Lib DIRECTORY from the repository file listing, then VERIFY the directory path and its textwrap.py file entry.',
      lib, 'Lib directory and textwrap.py entry observed.'),
    checkedStage('Open the textwrap.py FILE in the Lib directory, then VERIFY the file view. The host checks that TextWrapper source is present; do not edit or execute code.',
      state => state.split('\n')[0].includes('/python/cpython/blob/main/Lib/textwrap.py') && state.includes('TextWrapper'),
      'Lib/textwrap.py source and TextWrapper observed.'),
    checkedStage('Use browser Back exactly once to return from textwrap.py to the Lib directory, then VERIFY.',
      lib, 'Returned to Lib directory.'),
    checkedStage('Use browser Back exactly once to return from Lib to the repository root file listing, then VERIFY.',
      root, 'Returned from Lib to repository root.'),
    checkedStage('Open the LICENSE FILE from the root file listing, then VERIFY the file view. The host checks the Python Software Foundation text; do not change repository state.',
      state => state.split('\n')[0].includes('/python/cpython/blob/main/LICENSE') && /python software foundation/i.test(state),
      'LICENSE file and PSF text observed.'),
    checkedStage('Use browser Back exactly once to return from LICENSE to the repository root, then VERIFY.',
      root, 'Returned from LICENSE to repository root.'),
  ];
  for (const stage of stages) stage.task.policy = { ...readOnlyPolicy, denyNames: [...readOnlyPolicy.denyNames,
    /\bstar\b|\bfork\b|\bwatch\b|add file|edit file|delete|create new|copilot|notifications|user navigation|all repositories/i] };
  return stages;
}

export function rustReferenceStages() {
  const fields = state => parseAXState(state).filter(node =>
    node.name && !node.disabled && ['textfield', 'combobox', 'textarea', 'textentryarea'].includes(node.role));
  const page = (path, words) => state => state.split('\n')[0].includes(`/std/env/${path}`) &&
    words.every(word => state.includes(word));
  const env = page('index.html', ['heading', 'var', 'args', 'current_dir']);
  const variable = page('fn.var.html', ['VarError', 'environment']);
  const args = page('fn.args.html', ['Args', 'arguments']);
  const search = checkedStage('Enter the host-provided query std::env in the visible documentation search field. Submit if needed and VERIFY actual matching module results.',
    state => state.split('\n')[0].includes('search=std%3A%3Aenv') &&
      fields(state).some(node => node.raw.includes('std::env')) && parseAXState(state).some(node =>
        node.role === 'link' && /^module std::env\b/.test(node.name) && node.raw.includes('/std/env/index.html')),
    'Search query and actual env module result observed.');
  search.task = fresh => ({ goal: 'Enter the host-provided query std::env in the visible documentation search field. Submit if needed and VERIFY actual matching module results.',
    policy: readOnlyPolicy, controls: fields(fresh).map(node => ({ op: 'input', name: node.name,
      value: 'std::env', target: { index: node.index, role: node.role },
      expect: { includes: ['link Description: module std::env'] } })) });
  return [
    checkedStage('Click the visible Search link to open the search textbox. Then VERIFY that the textbox is available.',
      state => fields(state).length > 0, 'Documentation search input observed.'),
    search,
    checkedStage('Open the exact std::env MODULE from the search results, then VERIFY its module documentation, not an env macro or individual function.',
      env, 'Environment module and var, args, current_dir entries observed.'),
    checkedStage('Open the var FUNCTION from the std::env module. Inspect its environment-variable and error documentation, then VERIFY.',
      variable, 'var function and VarError documentation observed.'),
    checkedStage('Follow the VarError return-type link to its ENUM documentation. Inspect both error variants, then VERIFY.',
      page('enum.VarError.html', ['NotPresent', 'NotUnicode']), 'VarError enum and both variants observed.'),
    checkedStage('Use browser Back exactly once to return from VarError to the var function. Then VERIFY.', variable, 'Returned to var.'),
    checkedStage('Use browser Back exactly once to return from var to the env module. Then VERIFY.', env, 'Returned to env module.'),
    checkedStage('Open the args FUNCTION from the env module. Inspect the argument iterator documentation, then VERIFY.', args, 'args function and iterator documentation observed.'),
    checkedStage('Follow the Args return-type link to its STRUCT documentation. Inspect the Iterator implementation and String item type, then VERIFY.',
      page('struct.Args.html', ['Iterator', 'String']), 'Args struct, Iterator implementation and String item observed.'),
    checkedStage('Use browser Back exactly once to return from Args to the args function. Then VERIFY.', args, 'Returned to args function.'),
    checkedStage('Use browser Back exactly once to return from args to the env module. Then VERIFY.', env, 'Returned to env module from args.'),
    checkedStage('Open the current_dir FUNCTION. Inspect its current-working-directory description and PathBuf return type, then VERIFY.',
      page('fn.current_dir.html', ['PathBuf', 'working directory']), 'current_dir function, directory description and PathBuf return observed.'),
    checkedStage('Use browser Back exactly once to return from current_dir to the env module. Then VERIFY.', env, 'Returned to env module from current_dir.'),
  ];
}

export function parseDiscussionList(state) {
  const nodes = parseAXState(state);
  const rows = nodes.filter(node => ['row', 'container'].includes(node.role) && /^\d+$/.test(node.name));
  if (!rows.length) throw new Error('No ranked discussion rows observed');
  return rows.map((row, position) => {
    const inside = nodes.filter(node => node.ancestors.some(parent => parent.index === row.index));
    const ranks = inside.filter(node => node.role === 'text' && /^\d+\.$/.test(node.name));
    const titles = inside.filter(node => node.role === 'link' && node.name && !/^up_\d+$/.test(node.name));
    const metadata = nodes.filter(node => node.lineNumber > row.lineNumber &&
      node.lineNumber < (rows[position + 1]?.lineNumber ?? Infinity));
    const comments = metadata.filter(node => node.role === 'link' && /^\d+\s+comments?$/.test(node.name));
    if (ranks.length !== 1 || titles.length !== 1 || comments.length > 1) throw new Error('Ambiguous discussion evidence');
    return { id: row.name, role: row.role, rank: Number(ranks[0].name.slice(0, -1)), title: titles[0].name,
      titleIndex: titles[0].index, comments: comments.length ? Number(comments[0].name.match(/^\d+/)[0]) : 0 };
  });
}

export function discussionSiteStages() {
  const policy = { ...readOnlyPolicy, denyNames: [...readOnlyPolicy.denyNames,
    /^up_\d+$/, /^submit$|^login$|^hide$|^reply$|^add comment$/i] };
  const listing = (page, state) => state.split('\n')[0].includes(page === 1 ? '/ask"' : '/ask?p=2"') &&
    parseDiscussionList(state).length > 0;
  const stage = (goal, check, reason) => {
    const result = checkedStage(goal, check, reason); result.task.policy = policy; return result;
  };
  const discussion = page => {
    let selected;
    return {
      task(fresh) {
        if (!listing(page, fresh)) throw new Error('Wrong discussion listing');
        const eligible = parseDiscussionList(fresh).filter(row => row.comments > 0).sort((a, b) => a.rank - b.rank);
        if (!eligible.length) throw new Error('No listed discussion with comments');
        selected = eligible[0]; // Explicit task rule: lowest observed rank with comments.
        return { goal: `Open the top-ranked listed Ask HN discussion that already has comments: "${selected.title}". ` +
          'Use its visible title link to open the discussion on this same site, then VERIFY. Do not vote, reply, submit, hide or log in.',
        policy, controls: [{ op: 'click', name: selected.title, target: { index: selected.titleIndex, role: 'link' },
          within: { name: selected.id, role: selected.role } }] };
      },
      verify(fresh) {
        const accepted = !!selected && fresh.split('\n')[0].includes(`/item?id=${selected.id}"`) &&
          fresh.includes(selected.title) && parseAXState(fresh).some(node => node.role === 'link' && node.name === 'reply');
        return { accepted, reason: accepted ? 'Exact ranked discussion and actual comment thread observed.' :
          'Required discussion title, item identity or comment thread is missing.', evidence: fresh };
      },
    };
  };
  return [
    stage('Open the ask section of Hacker News using its navigation link, then VERIFY the ranked Ask HN list. Stay on this site; do not log in, vote or submit.',
      state => listing(1, state), 'Ask HN first-page ranked list observed.'),
    discussion(1),
    stage('Use browser Back exactly once to return to the first Ask HN listing, then VERIFY.',
      state => listing(1, state), 'Returned to first Ask HN list.'),
    stage('Click More exactly once to open the second page of the Ask HN ranked list, then VERIFY that page.',
      state => listing(2, state) && parseDiscussionList(state).every(row => row.rank > 30), 'Ask HN second-page ranks observed.'),
    discussion(2),
    stage('Use browser Back exactly once to return to the second Ask HN listing, then VERIFY.',
      state => listing(2, state), 'Returned to second Ask HN list.'),
    stage('Open Guidelines from the footer and VERIFY the guidelines page. Read only; do not submit anything.',
      state => state.split('\n')[0].includes('/newsguidelines.html') && state.includes('Comments') && state.includes('Be kind'),
      'Guidelines page and comment-conduct text observed.'),
    stage('Use browser Back exactly once to return from Guidelines to the second Ask HN list, then VERIFY.',
      state => listing(2, state), 'Returned from Guidelines to second Ask HN list.'),
    stage('Open FAQ from the footer, then VERIFY the FAQ page and its karma explanation. Read only.',
      state => state.split('\n')[0].includes('/newsfaq.html') && /karma/i.test(state), 'FAQ page and karma explanation observed.'),
    stage('Use browser Back exactly once to return from FAQ to the second Ask HN listing, then VERIFY.',
      state => listing(2, state), 'Returned from FAQ to second Ask HN list.'),
  ];
}
