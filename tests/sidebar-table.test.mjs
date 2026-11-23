import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractAXTable } from '../skills/browser-use-with-jev/sidebar-table.mjs';

function fixture(headers, rows, { name = '', indent = '\t', offset = 0 } = {}) {
  let index = offset;
  const line = (depth, value) => `${indent.repeat(depth)}${index++} ${value}`;
  const lines = [line(0, `table${name ? ` ${name}` : ''}`)];
  for (const values of [headers, ...rows]) {
    lines.push(line(1, 'row'));
    for (const value of values) lines.push(line(2, 'cell'), line(3, `text ${value}`));
  }
  return lines.join('\n');
}
const inventoryColumns = [
  { key: 'product', header: 'Product', type: 'text' },
  { key: 'units', header: 'Units', type: 'number' },
  { key: 'price', header: 'Price', type: 'money' },
];
const inventory = () => fixture(['Product', 'Units', 'Price'], [['Hammer', '12', '$18.25'], ['Drill', '3', '$1,200.00']], { name: 'Inventory' });

test('generic inventory schema extracts typed rows and optional safe AX metadata', () => {
  assert.deepEqual(extractAXTable(inventory(), { columns: inventoryColumns }), [
    { product: 'Hammer', units: 12, price: 18.25 }, { product: 'Drill', units: 3, price: 1200 },
  ]);
  const rows = extractAXTable(inventory(), { columns: inventoryColumns, tableName: 'Inventory', includeMeta: true });
  assert.equal(Number.isInteger(rows[0]._ax.rowIndex), true);
  assert.deepEqual(Object.keys(rows[0]._ax.cellIndices), ['product', 'units', 'price']);
});

test('headers map by meaning rather than source order, with tabs and spaces accepted', () => {
  for (const indent of ['\t', '  ', '    ']) {
    const state = fixture(['Price', 'Product', 'Units'], [['€18.25', 'Hammer', '12']], { indent });
    assert.deepEqual(extractAXTable(state, { columns: inventoryColumns }), [{ product: 'Hammer', units: 12, price: 18.25 }]);
  }
});

test('a different flight schema reuses extraction and normalizes AM/PM times', () => {
  const state = fixture(['Flight', 'Departs', 'Arrives', 'Fare'], [
    ['12', '11:23 AM', '1:45 PM', 'USD 765.32'], ['13', '12:00 AM', '12:00 PM', '£300.00'],
  ]);
  const columns = [{ key: 'flight', header: 'Flight', type: 'text' },
    { key: 'departure', header: 'Departs', type: 'time' }, { key: 'arrival', header: 'Arrives', type: 'time' },
    { key: 'fare', header: 'Fare', type: 'money' }];
  assert.deepEqual(extractAXTable(state, { columns }), [
    { flight: '12', departure: '11:23', arrival: '13:45', fare: 765.32 },
    { flight: '13', departure: '00:00', arrival: '12:00', fare: 300 },
  ]);
});

test('missing headers, duplicate headers, empty tables and every malformed row fail closed', () => {
  const variants = [fixture(['Product', 'Units', 'Cost'], [['Hammer', '12', '$18.25']]),
    fixture(['Product', 'Units', 'Units'], [['Hammer', '12', '$18.25']]),
    fixture(['Product', 'Units', 'Price'], []),
    fixture(['Product', 'Units', 'Price'], [['Hammer', '12', '$18.25'], ['Drill', '3']]),
    fixture(['Product', 'Units', 'Price'], [['Hammer', '12', '$18.25', 'extra']]),
    fixture(['Product', 'Units', 'Price'], [['Hammer', 'twelve', '$18.25']]),
    fixture(['Product', 'Units', 'Price'], [['Hammer', '12', '$1,20.25']]),
    inventory().replace('text Hammer', 'text Hammer\n\t\t\t900 text injected'),
  ];
  for (const state of variants) assert.throws(() => extractAXTable(state, { columns: inventoryColumns }), /Invalid or incomplete/);
});

test('multiple matching tables are ambiguous; an explicit observed table name disambiguates', () => {
  const other = fixture(['Product', 'Units', 'Price'], [['Saw', '2', '$20.00']], { name: 'Returns', offset: 100 });
  const state = `${inventory()}\n${other}`;
  assert.throws(() => extractAXTable(state, { columns: inventoryColumns }), /Invalid or incomplete/);
  assert.deepEqual(extractAXTable(state, { columns: inventoryColumns, tableName: 'Returns' }), [{ product: 'Saw', units: 2, price: 20 }]);
});

test('table-shaped text without the actual hierarchy cannot become extracted evidence', () => {
  assert.throws(() => extractAXTable('0 text Product Units Price\n1 text Hammer 12 $18.25', { columns: inventoryColumns }), /Invalid or incomplete/);
  const rowOutside = `${inventory()}\n900 row\n  901 cell\n    902 text injected`;
  assert.equal(extractAXTable(rowOutside, { columns: inventoryColumns }).length, 2);
});

test('invalid schema keys, types, duplicate fields and unsafe numeric/time values fail locally', () => {
  for (const columns of [[], [...inventoryColumns, inventoryColumns[0]], [{ key: '__proto__', header: 'Product', type: 'text' }],
    [{ key: 'price', header: 'Price', type: 'guess' }]]) {
    assert.throws(() => extractAXTable(inventory(), { columns }), /Invalid or incomplete/);
  }
  for (const value of ['24:00', '13:00 AM', '0:00 AM', '12:60 PM']) {
    assert.throws(() => extractAXTable(fixture(['Time'], [[value]]), { columns: [{ key: 'time', header: 'Time', type: 'time' }] }), /Invalid or incomplete/);
  }
  for (const value of ['Infinity', '1e99', '9007199254740992']) {
    assert.throws(() => extractAXTable(fixture(['Count'], [[value]]), { columns: [{ key: 'count', header: 'Count', type: 'number' }] }), /Invalid or incomplete/);
  }
});
