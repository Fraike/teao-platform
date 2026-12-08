import { randomInt } from 'node:crypto';
import { indexProductCategories } from '../shared/product-classification.ts';
import { inventoryCountTolerance } from '../shared/inventory-count-tolerance.ts';
import type { StockSnapshot } from './assembly-scheduling-sync.ts';
import type { InventoryCountConfig, InventoryCountItem } from '../../src/types/inventoryCount.ts';
import { fail } from './engineering-change-rules.ts';

const iso = (day: Date) => day.toISOString().slice(0, 10);

export function inventoryCountPeriod(month: string, restDay: (day: string) => boolean) {
  const [year, number] = month.split('-').map(Number);
  const first = new Date(Date.UTC(year, number - 1, 1));
  const last = new Date(Date.UTC(year, number, 0));
  const working = (day: Date, direction: 1 | -1) => {
    while (iso(day).startsWith(month) && restDay(iso(day))) day.setUTCDate(day.getUTCDate() + direction);
    return iso(day).startsWith(month) ? iso(day) : undefined;
  };
  return { startsOn: working(first, 1), dueOn: working(last, -1) };
}

export function quantityMicros(quantity: number) {
  if (!Number.isFinite(quantity) || Math.abs(quantity) > 9_000_000_000 || Number(quantity.toFixed(6)) !== quantity) {
    fail(422, '库存数量超出支持范围或超过六位小数，请核对基本单位');
  }
  return BigInt(quantity.toFixed(6).replace('.', ''));
}

const asNumber = (quantity: bigint) => Number(quantity) / 1_000_000;

function picked<T>(pool: T[], random: (max: number) => number): T[] {
  for (let i = 0; i < 10; i++) {
    const j = i + random(pool.length - i);
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, 10);
}

export function selectInventoryItems(snapshot: StockSnapshot, config: InventoryCountConfig, random = randomInt) {
  const categories = indexProductCategories(snapshot.categories);
  return (['finished', 'semi'] as const).flatMap(group => {
    const warehouseId = group === 'finished' ? config.finishedWarehouseId : config.semiWarehouseId;
    const warehouseLabel = group === 'finished' ? '成品仓' : '半成品仓';
    const pools = new Map<string, { item: InventoryCountItem; total: bigint; locations: Set<string> }>();
    for (const row of snapshot.stock) {
      if (row.warehouseId !== warehouseId || categories.get(row.categoryId ?? '')?.group !== group || !row.code || !row.unit) continue;
      if (row.onHand == null) fail(502, warehouseLabel + '的金蝶实存数量缺失，请重新取数');
      const entry = pools.get(row.materialId) ?? { total: 0n, locations: new Set<string>(), item: {
        id: row.materialId, materialId: row.materialId, code: row.code, name: row.product, group, unit: row.unit,
        warehouse: { id: warehouseId, name: row.warehouse || warehouseLabel }, specification: row.specification, locations: [],
      }};
      if (entry.item.unit !== row.unit) fail(502, '同一料号出现不同基本单位，请核对金蝶资料');
      entry.total += quantityMicros(row.onHand);
      if (row.location) entry.locations.add(row.location);
      pools.set(row.materialId, entry);
    }
    const pool = [...pools.values()].filter(entry => entry.total > 0n);
    if (pool.length < 10) fail(409, warehouseLabel + '只有 ' + pool.length + ' 个可抽料号，至少需要 10 个');
    return picked(pool, random).map(({ item, locations }) => ({ ...item, locations: [...locations].sort() }));
  });
}

export function reconcileInventory(items: InventoryCountItem[], snapshot: StockSnapshot) {
  const keys = new Map(items.map(item => [JSON.stringify([item.materialId, item.warehouse.id]), { item, stock: 0n }]));
  for (const row of snapshot.stock) {
    const record = keys.get(JSON.stringify([row.materialId, row.warehouseId]));
    if (!record) continue;
    if (row.unit !== record.item.unit || row.onHand == null) fail(502, '金蝶数量缺失或基本单位已变化，请核对后重试');
    record.stock += quantityMicros(row.onHand);
  }
  return [...keys.values()].map(({ item, stock }) => ({
    ...item, book: asNumber(stock), difference: asNumber(quantityMicros(item.counted!) - stock),
    tolerance: inventoryCountTolerance(asNumber(stock)),
  }));
}
