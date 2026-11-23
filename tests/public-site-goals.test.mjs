import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDiscussionList } from '../examples/public-site-goals.mjs';

const fixture = role => `Browser tab: 1, Title: "Ask", URL: "https://example.org/ask?p=2".
0 AXWebArea Ask
  1 ${role} 12345
    2 text 31.
    3 link Value: example.org/vote, ID: up_12345
    4 link Description: An observed question, Value: example.org/item?id=12345
  5 ${role}
    6 text 12 points
    7 link Description: author, Value: example.org/user?id=author
    8 link Description: 12 comments, Value: example.org/item?id=12345`;

test('ranked discussion extraction supports both table rows and equivalent card containers', () => {
  for (const role of ['row', 'container']) assert.deepEqual(parseDiscussionList(fixture(role)), [{
    id: '12345', role, rank: 31, title: 'An observed question', titleIndex: 4, comments: 12,
  }]);
});

test('ambiguous or empty ranked evidence fails instead of silently selecting a story', () => {
  assert.throws(() => parseDiscussionList('No rows'), /No ranked/);
  assert.throws(() => parseDiscussionList(fixture('row').replace('  5 row', '    9 link Another title\n  5 row')), /Ambiguous/);
  assert.throws(() => parseDiscussionList(fixture('container').replace('31.', 'not a rank')), /Ambiguous/);
});
