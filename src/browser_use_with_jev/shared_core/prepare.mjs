import { invariant, initialCursor } from './model.mjs';
import { project } from './projection.mjs';
import { routePlan, renderQuestions, terminalOptions } from './routing.mjs';

export const sidebarTerminals = () => {
  const options = terminalOptions({ WAIT: 'Page visibly loading; observe again without interacting',
    VERIFY: 'Requested result appears present; hand off to Codex for independent verification',
    HOST: 'Need planning, input, unsupported controls, or no permitted action can make progress' });
  return ['VERIFY', 'HOST', 'WAIT'].map(id => options.find(o => o.id === id));
};

// Both hosts call this composition. Profile differences are explicit data.
export function prepare(frame, cursor, { maxChars, references = {}, decisionId } = {}) {
  cursor ??= { ...initialCursor(), level: frame.policy.profile === 'python-v1' ? 'off' : 'focused' };
  const projection = project(frame, cursor, maxChars);
  const plan = routePlan(frame, projection.view, { decisionId });
  if (frame.policy.profile === 'sidebar-v1') {
    // The existing CUA transport supports one flat question, including view moves.
    plan.questions = [{ id: 'next', instructions: plan.questions[0].instructions,
      options: [...projection.options, ...sidebarTerminals()] }];
    plan.groups = [];
    plan.view = { ...projection.view, poolCandidateIds: frame.candidateSet.candidates.map(c => c.id) };
  } else if (frame.policy.profile === 'hybrid-v1') {
    plan.questions[0].options.push(...projection.options.filter(o => o.target.kind === 'view'));
  }
  // Presentation moves get independent, short provider IDs, never native action IDs.
  for (const question of plan.questions) {
    const used = new Set(question.options.filter(o => o.target.kind !== 'view').map(o => o.id));
    let ordinal = 0;
    question.options = question.options.map(option => {
      if (option.target.kind !== 'view') return option;
      while (used.has(`v${ordinal}`)) ordinal++;
      const id = `v${ordinal++}`; used.add(id);
      return { ...option, id };
    });
  }
  invariant(plan.questions.every(q => q.options.length <= frame.budget.request.maxChoicesPerQuestion), 'candidate_limit');
  return { plan, projection, questions: renderQuestions(plan, frame.candidateSet.candidates, references) };
}
