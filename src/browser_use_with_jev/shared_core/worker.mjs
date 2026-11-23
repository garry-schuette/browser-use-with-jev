// Private stdio data worker. No browser, provider, arbitrary imports or listener.
import { createInterface } from 'node:readline';
import { project, routePlan, renderQuestions, requestSize, validateFrame, prepare } from './index.mjs';
const maxBytes = 16 * 1024 * 1024;
for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  let id = null;
  try {
    if (Buffer.byteLength(line) > maxBytes) throw new Error();
    const request = JSON.parse(line); id = request.id;
    const { frame, cursor, maxChars, view, options, references } = request.args;
    let result;
    if (request.method === 'project') result = project(frame, cursor, maxChars);
    else if (request.method === 'prepare') result = prepare(frame, cursor, { maxChars, references, decisionId: request.id });
    else if (request.method === 'route') {
      const plan = routePlan(frame, view, { ...options, decisionId: request.id });
      result = { plan, questions: renderQuestions(plan, frame.candidateSet.candidates, references) };
    } else if (request.method === 'validate') result = !!validateFrame(frame);
    else if (request.method === 'size') result = requestSize(request.args.text, request.args.unit);
    else throw new Error();
    const response = JSON.stringify({ id, result });
    if (Buffer.byteLength(response) > maxBytes) throw new Error();
    process.stdout.write(response + '\n');
  } catch (error) {
    process.stdout.write(JSON.stringify({ id, error: ['context_limit', 'candidate_limit'].includes(error.code) ? error.code : 'contract_error' }) + '\n');
  }
}
