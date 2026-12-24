import type { StockFilters, StockItem } from '../types/inventoryQuery.ts';

export const categoryKey = (row: StockItem) => row.group + ':' + row.category;

export function filterInventory(items: StockItem[], filters: StockFilters) {
  const { group, category, warehouse, balance } = filters;
  const keyword = filters.search.trim().toLowerCase();
  return items.filter(row => (group === 'all' || row.group === group) && (!category || categoryKey(row) === category)
    && (!keyword || [row.code, row.name, row.specification].some(value => value?.toLowerCase().includes(keyword))))
    .map(row => {
      if (!warehouse) return row;
      const details = row.details.filter(line => line.warehouse === warehouse);
      return { ...row, details, quantity: Number(details.reduce((sum, line) => sum + line.quantity, 0).toFixed(6)) };
    }).filter(row => (!warehouse || row.details.length || balance === 'zero') &&
      (!balance || (balance === 'zero' ? row.quantity === 0 : row.quantity !== 0)));
}

export function summarizeInventory(rows: StockItem[]) {
  const totals = new Map<string, { item: StockItem; codes: Set<string>; quantity: number }>();
  for (const item of rows) {
    const key = JSON.stringify([item.group, item.category, item.unit]);
    const total = totals.get(key) ?? { item, codes: new Set<string>(), quantity: 0 };
    total.codes.add(item.code);
    total.quantity += item.quantity;
    totals.set(key, total);
  }
  return Array.from(totals, ([key, { item, codes, quantity }]) => ({
    key, category: categoryKey(item), group: item.group, name: item.category,
    count: codes.size, quantity: Number(quantity.toFixed(6)), unit: item.unit,
  })).sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name, 'zh-CN') || a.unit.localeCompare(b.unit));
}
