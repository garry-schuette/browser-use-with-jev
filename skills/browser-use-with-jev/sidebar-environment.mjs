// Website availability is distinct from model routing and task verification.
import { SidebarError } from './sidebar-client.mjs';
import { parseAXState } from './sidebar-filter.mjs';

export function classifyNavigationError(error) {
  const message = String(error?.message ?? error);
  if (/ERR_CERT_|ERR_SSL_|certificate|连接不是私密连接/i.test(message)) return { category: 'certificate', retryable: false };
  if (/ERR_CONNECTION_RESET|ERR_CONNECTION_TIMED_OUT|ERR_TIMED_OUT|ERR_NAME_NOT_RESOLVED/.test(message))
    return { category: 'transient', retryable: true };
  return null;
}

export function classifyEnvironment(state) {
  const nodes = parseAXState(state), headings = nodes.filter(n => n.role === 'heading');
  const compact = state.length < 18000 && nodes.filter(n => n.role === 'link' && n.name).length < 6;
  const header = state.split('\n')[0];
  let title = '';
  try { title = JSON.parse(header.match(/Title: ("(?:[^"\\]|\\.)*"), URL:/)?.[1]); } catch { /* Headings remain available. */ }
  if (compact && /ERR_CERT_|ERR_SSL_/i.test(state) &&
      /privacy|certificate|私密连接|隐私设置|连接不安全/i.test([header, ...headings.map(n => n.name)].join(' ')))
    return { category: 'certificate', retryable: false };
  if (compact && (/^(?:Vercel Security Checkpoint|Human Verification|Just a moment(?:\.{3}|…)?|Attention Required!?(?:\s*[-|]\s*Cloudflare)?)$/i.test(title) ||
      headings.some(n => /^(?:Verify you are human|Checking your browser|Security verification|验证您是人类|正在进行安全验证|我们正在验证您的浏览器|我们需要确认您是人类|安全检查点)$/i.test(n.name))))
    return { category: 'checkpoint', retryable: false };
  if (!compact) return null;
  // Match error-page labels, not headings such as "500 ways to ..." or an
  // explanatory subsection in an otherwise healthy reference article.
  const primary = headings.filter(n => /, Value: 1(?:,|$)/.test(n.raw));
  if (primary.some(n => /^(?:(?:HTTP(?: Error)?|Error)\s*)?429(?:\s*[-:]?\s*Too Many Requests)?$|^Too Many Requests$/i.test(n.name)))
    return { category: 'rate_limited', retryable: false, status: 429 };
  const statusLabel = /^(?:(?:HTTP(?: Error)?|Error)\s*)?(408(?:\s*[-:]?\s*Request Time[- ]?out)?|500(?:\s*[-:]?\s*Internal Server Error)?|502(?:\s*[-:]?\s*Bad Gateway)?|503(?:\s*[-:]?\s*Service (?:Temporarily )?Unavailable)?|504(?:\s*[-:]?\s*Gateway Time[- ]?out)?)$/i;
  const error = primary.find(n => statusLabel.test(n.name));
  if (error) return { category: 'transient', retryable: true, status: Number(error.name.match(/\b\d{3}\b/)[0]) };
  if (primary.some(n => /^(?:Bad Gateway|Service Unavailable|Gateway Time[- ]?out)$/i.test(n.name)))
    return { category: 'transient', retryable: true };
  if (headings.some(n => /^(?:(?:HTTP(?: Error)?|Error)\s*)?(?:401|403|404|410)\b|^(?:Page not found|Access denied|Forbidden)$/i.test(n.name)))
    return { category: 'permanent', retryable: false };
  if (/ERR_CONNECTION_RESET|ERR_CONNECTION_TIMED_OUT|ERR_TIMED_OUT|ERR_NAME_NOT_RESOLVED/.test(state) &&
      headings.some(n => /site.*(?:reached|available)|无法访问此网站/i.test(n.name)))
    return { category: 'transient', retryable: true };
  return null;
}

/** Opt-in reload recovery requires an explicit read-only navigation contract.
 * Never use on submissions, transactions or pages whose method is unknown.
 * All reload attempts are audited separately from Jev/host actions.
 */
export function createEnvironmentTab(tab, { allowedOrigins, readOnly = false, maxRetries = 2, maxTotalRetries = 4,
  retryDelaysMs = [500, 1500], maxRecoveryMs = 7500 } = {}) {
  if (!tab?.getAXState || !Array.isArray(allowedOrigins) || !allowedOrigins.length ||
      allowedOrigins.some(origin => { try { return new URL(origin).origin !== origin; } catch { return true; } }) ||
      typeof readOnly !== 'boolean' || !Number.isInteger(maxRetries) || maxRetries < 0 || maxRetries > 3 ||
      !Number.isInteger(maxTotalRetries) || maxTotalRetries < 0 || maxTotalRetries > 20 ||
      !Array.isArray(retryDelaysMs) || !retryDelaysMs.length || retryDelaysMs.some(ms => !Number.isFinite(ms) || ms < 0 || ms > 3000) ||
      !Number.isFinite(maxRecoveryMs) || maxRecoveryMs < 1 || maxRecoveryMs > 15000) {
    throw new SidebarError('contract_error', 'Invalid environment recovery policy');
  }
  const retries = new Map(), events = [], abort = new AbortController();
  let reads = Promise.resolve(), epoch = 0, lastState, reloadSafe = readOnly;
  const counts = { reloads: 0, recovered: 0, blocks: 0 };
  const checkCancel = () => { if (abort.signal.aborted) throw new SidebarError('cancelled', 'Recovery cancelled'); };
  const record = event => { if (events.length < 128) events.push(event); return event; };
  function blocked(issue, url, reason) {
    counts.blocks++;
    record({ ...issue, ...(url ? { url } : {}), action: 'blocked', reason });
    throw new SidebarError(`environment_${issue.category}`, 'Website availability blocked task execution');
  }
  function page(state) {
    const match = state.split('\n')[0].match(/URL: ("(?:[^"\\]|\\.)*")\.$/);
    let url;
    try { url = new URL(JSON.parse(match?.[1])); } catch { throw new SidebarError('unreadable_origin', 'Cannot establish recovery origin'); }
    if (!allowedOrigins.includes(url.origin)) throw new SidebarError('outside_origin', 'Recovery left the authorized origins');
    return url;
  }
  async function observe(options, generation) {
    checkCancel();
    let state;
    try { state = await tab.getAXState(options); }
    catch (error) {
      checkCancel();
      const issue = classifyNavigationError(error);
      if (issue) blocked(issue, undefined, 'observation_unavailable');
      throw error;
    }
    checkCancel();
    if (generation !== epoch) throw new SidebarError('verification_stale', 'Interaction changed during recovery observation');
    const url = page(state);
    lastState = state;
    return { state, url, issue: classifyEnvironment(state) };
  }
  async function readState(options) {
    const started = performance.now(), generation = epoch;
    let recovering = false;
    let current = await observe(options, generation);
    while (true) {
      const { state, url, issue } = current;
      if (recovering && performance.now() - started >= maxRecoveryMs)
        blocked(issue ?? { category: 'transient', retryable: true }, url.href, 'time_budget');
      if (!issue) { if (recovering) counts.recovered++; return state; }
      const keyURL = new URL(url); keyURL.hash = '';
      const used = retries.get(keyURL.href) ?? 0;
      const delay = retryDelaysMs[Math.min(used, retryDelaysMs.length - 1)];
      const reason = !issue.retryable ? 'non_retryable' : !readOnly || !reloadSafe ? 'unsafe_replay' :
        typeof tab.reload !== 'function' ? 'reload_unavailable' : used >= maxRetries ? 'url_budget' :
        counts.reloads >= maxTotalRetries ? 'total_budget' : retries.size >= 100 && !retries.has(keyURL.href) ? 'tracked_url_limit' :
        performance.now() - started + delay >= maxRecoveryMs ? 'time_budget' : null;
      if (reason) blocked(issue, url.href, reason);
      await new Promise(resolve => {
        const finish = () => { clearTimeout(timer); abort.signal.removeEventListener('abort', finish); resolve(); };
        const timer = setTimeout(finish, delay); abort.signal.addEventListener('abort', finish, { once: true });
        if (abort.signal.aborted) finish();
      });
      checkCancel();
      // A background navigation/recovery may have finished during backoff.
      // Re-observe before committing a reload, and never refresh another page.
      const fresh = await observe(options, generation);
      if (generation !== epoch) throw new SidebarError('verification_stale', 'Interaction changed during recovery backoff');
      if (fresh.url.href !== url.href) throw new SidebarError('verification_stale', 'Page changed during recovery backoff');
      if (performance.now() - started >= maxRecoveryMs)
        blocked(fresh.issue ?? { category: 'transient', retryable: true }, fresh.url.href, 'time_budget');
      if (!fresh.issue) {
        counts.recovered++;
        record({ ...issue, url: fresh.url.href, action: 'observe', outcome: 'recovered_without_reload' });
        return fresh.state;
      }
      if (!fresh.issue.retryable) blocked(fresh.issue, fresh.url.href, 'non_retryable');
      if (performance.now() - started >= maxRecoveryMs) blocked(fresh.issue, fresh.url.href, 'time_budget');
      checkCancel();
      retries.set(keyURL.href, used + 1); counts.reloads++; recovering = true;
      const event = record({ ...fresh.issue, url: fresh.url.href, attempt: used + 1, action: 'reload', outcome: 'pending' });
      try { await tab.reload(); event.outcome = 'returned'; }
      catch (error) {
        event.outcome = 'error'; checkCancel();
        const navigation = classifyNavigationError(error);
        if (navigation) blocked(navigation, fresh.url.href, 'reload_error');
        throw error; // Permission, disconnect and user-control errors stay errors.
      }
      current = await observe(options, generation);
    }
  }
  const wrapper = {
    id: tab.id,
    cancelRecovery() { abort.abort(); tab.cancelRecovery?.(); },
    environmentMetrics: () => ({ ...counts, events: events.map(e => ({ ...e })) }),
    getAXState(options) {
      const result = reads.then(() => readState(options));
      reads = result.catch(() => {});
      return result;
    },
  };
  for (const method of ['click', 'setValue', 'pressKey', 'scroll', 'back', 'reload', 'goto',
    'getScreenshot', 'markDeliverable', 'markHandoff', 'close', 'observationMetrics']) {
    if (typeof tab[method] === 'function') wrapper[method] = (...args) => {
      if (['click', 'setValue', 'pressKey', 'scroll', 'back', 'reload', 'goto', 'close'].includes(method)) {
        epoch++;
        // Only known hyperlink/explicit GET navigation can re-arm recovery.
        // Input, button clicks, Enter, history traversal or unknown methods may
        // represent a form submission and must never be replayed by reload.
        let destination;
        if (method === 'goto') destination = args[0];
        if (method === 'click' && lastState && Number.isInteger(args[0])) {
          const target = parseAXState(lastState).find(n => n.index === args[0] && n.role === 'link' && !n.disabled);
          destination = target?.raw.match(/, (?:URL|Value): ([^\n]+)/)?.[1]?.split(/, (?:ID|Help|Secondary Actions):/)[0];
        }
        reloadSafe = false;
        if (readOnly && destination && /^(?:https?:\/\/|\/|#)/.test(destination)) {
          try { reloadSafe = allowedOrigins.includes(new URL(destination, lastState ? page(lastState) : undefined).origin); } catch { /* Unknown navigation stays unsafe. */ }
        }
      }
      return tab[method](...args);
    };
  }
  return wrapper;
}
