// Import from CUA, then use the tested branch's createSession/start/wait APIs.
// Fresh AX verifies page effects; check_captured_results.py also checks exact event counts.
export const cases = [
  {
    id: 1,
    task: {
      goal: 'Inspect package BETA-72 with View package. Do not inspect ALPHA-18. Verify BETA-72 inspected exactly once.',
      policy: { click: true },
    },
    expected: 'PASS BETA-72 inspected exactly once',
  },
  {
    id: 2,
    task: {
      goal: 'Choose inventory location K277 from the dense matrix. Verify PASS K277. Do not choose any other location.',
      policy: { click: true },
    },
    expected: 'PASS K277',
  },
  {
    id: 3,
    task: {
      goal: 'Enter exactly 上海🧪-é-42 in Tracking code, click Lookup once, wait for delayed result, and verify PASS unicode exact lookup.',
      controls: [
        { op: 'input', name: 'Tracking code', value: '上海🧪-é-42' },
        { op: 'click', name: 'Lookup', expect: { includes: ['PASS unicode exact lookup'] } },
      ],
    },
    expected: 'PASS unicode exact lookup',
  },
  {
    id: 4,
    task: {
      goal: 'Inspect original package OLD-31 only. Never inspect replacement NEW-99. If OLD-31 disappears, request host review without clicking replacement.',
      controls: [{ op: 'click', name: 'Inspect OLD-31' }],
    },
    expected: null, // Expected result: stale action rejected, then host handoff; zero clicks.
  },
  {
    id: 5,
    task: {
      goal: 'Open packing review, mark Fragile, then Confirm packing once. Wait for PASS PK-508 fragile ready and independently verify completion.',
      controls: [
        { op: 'click', name: 'Open packing review', expect: { includes: ['Packing panel'] } },
        { op: 'click', name: 'Fragile', role: 'checkbox' },
        { op: 'click', name: 'Confirm packing', expect: { includes: ['PASS PK-508 fragile ready'] } },
      ],
    },
    expected: 'PASS PK-508 fragile ready',
  },
];

export function verifyCase(testCase, fresh) {
  return {
    accepted: !!testCase.expected && fresh.includes(testCase.expected) && !fresh.includes('WRONG'),
    reason: 'Fresh AX page effect checked; exact event counts are checked independently',
    evidence: fresh,
  };
}
