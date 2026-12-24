import assert from 'node:assert/strict';
import { test } from 'node:test';
import { categoryKey, filterInventory, summarizeInventory } from '../src/lib/inventoryQuery.ts';
import type { StockItem } from '../src/types/inventoryQuery.ts';

const cord: StockItem = {
  id: '1', code: 'L1', name: '拉绳', specification: '200mm', category: '绳子', group: 'semi', unit: '条',
  quantity: 100, details: [
    { warehouse: '一仓', batch: 'A', location: '01', quantity: 50 },
    { warehouse: '一仓', batch: 'B', location: '02', quantity: 30 },
    { warehouse: '二仓', batch: 'A', location: '03', quantity: 20 },
  ],
};

test('category totals follow warehouse, search and balance across every matching page', () => {
  const rows = Array.from({ length: 55 }, (_, i) => ({ ...cord, id: String(i), code: 'L' + i }));
  const filtered = filterInventory(rows, { search: '200MM', group: 'semi', warehouse: '一仓', balance: 'stock' });
  assert.equal(filtered[0].details.length, 2);
  const [summary] = summarizeInventory(filtered);
  assert.equal(summary.count, 55);
  assert.equal(summary.quantity, 4400);
  assert.equal(summarizeInventory(rows)[0].quantity, 5500);
  assert.equal(filterInventory(rows, { search: 'L1', group: 'all', balance: 'zero' }).length, 0);
});

test('same category name in different groups and different units remain separate', () => {
  const rows: StockItem[] = [cord, { ...cord, id: '2', unit: '公斤', quantity: 0.125 },
    { ...cord, id: '3', group: 'finished', code: 'F1' }];
  assert.equal(summarizeInventory(rows).length, 3);
  const selected = filterInventory(rows, { search: '', group: 'all', category: categoryKey(cord) });
  assert.equal(selected.length, 2);
  const totals = summarizeInventory(selected);
  assert.equal(totals.find(row => row.unit === '公斤')?.quantity, 0.125);
  assert.equal(totals.find(row => row.unit === '条')?.quantity, 100);
});

test('zero inventory includes missing warehouse lines only with explicit zero filter', () => {
  const filters = { search: '', group: 'all', warehouse: '三仓' } as const;
  assert.deepEqual(filterInventory([cord], filters), []);
  const zero = filterInventory([cord], { ...filters, balance: 'zero' });
  assert.equal(summarizeInventory(zero)[0].quantity, 0);
  assert.equal(zero[0].details.length, 0);
});
