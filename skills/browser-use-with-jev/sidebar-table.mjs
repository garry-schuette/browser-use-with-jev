// Strict, header-driven extraction of an observed AX table. No site-specific selectors.
import { SidebarError } from './sidebar-client.mjs';

const fail = () => { throw new SidebarError('contract_error', 'Invalid or incomplete AX table evidence'); };
const plain = value => typeof value === 'string' && value.length > 0 && value.trim() === value &&
  value.length <= 500 && !/[\r\n]/.test(value);

function tree(state) {
  if (typeof state !== 'string' || state.length > 100000) return fail();
  const roots = [], stack = [], nodes = [];
  for (const line of state.split('\n')) {
    const match = line.match(/^([ \t]*)(\d+) ([\s\S]+)$/);
    if (!match) {
      if (line.trim() && /^[ \t]+/.test(line) && stack.some(node => node.role === 'table')) return fail();
      continue;
    }
    const indent = match[1].replace(/\t/g, '    ').length;
    while (stack.length && stack.at(-1).indent >= indent) stack.pop();
    const content = match[3].match(/^(\w+)(?: ([\s\S]*))?$/);
    if (!content) return fail();
    const node = { index: Number(match[2]), indent, role: content[1], content: content[2] ?? '', children: [] };
    (stack.at(-1)?.children ?? roots).push(node);
    nodes.push(node); stack.push(node);
  }
  return nodes;
}

function cellText(cell, header = false) {
  if (cell.role !== 'cell' || cell.children.length !== 1 || cell.children[0].children.length ||
      !(header ? ['text'] : ['text', 'button']).includes(cell.children[0].role) ||
      !plain(cell.children[0].content)) return fail();
  return cell.children[0].content;
}

function time(value) {
  if (/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) return value;
  const parts = value.match(/^(\d{1,2}):([0-5]\d) (AM|PM)$/);
  if (!parts || Number(parts[1]) < 1 || Number(parts[1]) > 12) return fail();
  const hours = Number(parts[1]) % 12 + (parts[3] === 'PM' ? 12 : 0);
  return `${String(hours).padStart(2, '0')}:${parts[2]}`;
}

function valueOf(value, type) {
  if (type === 'text') return value;
  if (type === 'time') return time(value);
  const numeric = type === 'money' ? value.match(/^(?:[$£€]|[A-Z]{3} )(\d+(?:,\d{3})*\.\d{2})$/)?.[1] : value;
  if (!numeric || !(type === 'money' ? /^\d{1,3}(?:,\d{3})*\.\d{2}$|^\d+\.\d{2}$/ : /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/).test(numeric)) return fail();
  const number = Number(numeric.replaceAll(',', ''));
  if (!Number.isFinite(number) || Math.abs(number) > Number.MAX_SAFE_INTEGER) return fail();
  return number;
}

export function extractAXTable(state, { columns, tableName, includeMeta = false } = {}) {
  if (!Array.isArray(columns) || !columns.length || columns.length > 100 ||
      typeof includeMeta !== 'boolean' || tableName !== undefined && !plain(tableName)) return fail();
  const keys = new Set(), labels = new Set();
  for (const column of columns) {
    if (!column || !plain(column.key) || !/^[a-zA-Z][a-zA-Z0-9_]*$/.test(column.key) ||
        ['__proto__', 'constructor', 'prototype', '_ax'].includes(column.key) || keys.has(column.key) ||
        !plain(column.header) || labels.has(column.header) || !['text', 'number', 'money', 'time'].includes(column.type)) return fail();
    keys.add(column.key); labels.add(column.header);
  }
  const tables = tree(state).filter(node => node.role === 'table' &&
    (tableName === undefined || node.content === tableName));
  const matched = [];
  for (const table of tables) {
    if (!table.children.length || table.children[0].role !== 'row') continue;
    let headers;
    try { headers = table.children[0].children.map(cell => cellText(cell, true)); }
    catch { continue; }
    if (headers.length === columns.length && new Set(headers).size === headers.length &&
        columns.every(column => headers.includes(column.header))) matched.push({ table, headers });
  }
  if (matched.length !== 1) return fail();
  const { table, headers } = matched[0];
  if (table.children.length < 2 || table.children.length > 1001 ||
      table.children.some(row => row.role !== 'row' || row.children.length !== headers.length)) return fail();
  const indexes = new Set();
  function unique(node) {
    if (indexes.has(node.index)) return fail();
    indexes.add(node.index); node.children.forEach(unique);
  }
  unique(table);
  return table.children.slice(1).map(row => {
    const values = row.children.map(cell => cellText(cell));
    const result = Object.fromEntries(columns.map(column => [column.key,
      valueOf(values[headers.indexOf(column.header)], column.type)]));
    if (includeMeta) result._ax = { rowIndex: row.index,
      cellIndices: Object.fromEntries(columns.map(column => [column.key, row.children[headers.indexOf(column.header)].index])) };
    return result;
  });
}
