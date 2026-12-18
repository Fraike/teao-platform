import { indexProductCategories } from '../shared/product-classification.ts';
import { quantityMicros } from './inventory-count-rules.ts';
import type { StockSnapshot } from './assembly-scheduling-sync.ts';
import type { InventoryResult, StockItem } from '../../src/types/inventoryQuery.ts';

export function inventoryResult(snapshot: StockSnapshot): InventoryResult {
  if (!snapshot.stock.length) throw new Error('金蝶未返回任何仓库实存明细');
  const categories = indexProductCategories(snapshot.categories);
  const rows = new Map<string, StockItem>();
  const totals = new Map<string, bigint>();
  const catalog = new Map(snapshot.catalog?.map(item => [item.id, item]));
  if (!catalog.size || !categories.size) throw new Error('金蝶商品目录或分类缺失');
  for (const item of catalog.values()) {
    const category = categories.get(item.categoryId);
    if (!category || category.group === 'unclassified') continue;
    if (!item.code || !item.unit) throw new Error('金蝶料号或基本单位缺失');
    const id = JSON.stringify([item.code, item.unit]);
    if (rows.has(id)) continue;
    rows.set(id, { ...item, id, group: category.group, category: category.name, quantity: 0, details: [] });
  }
  if (!rows.size) throw new Error('未识别成品或半成品');
  for (const line of snapshot.stock) {
    const item = catalog.get(String(line.materialId));
    if (!item) throw new Error('库存中存在未知料号');
    const primary = rows.get(JSON.stringify([item.code, item.unit]));
    if (!primary) continue;
    if (!line.unit || line.onHand == null) throw new Error('实存数量或基本单位缺失');
    const id = JSON.stringify([item.code, line.unit]);
    const row = rows.get(id) ?? { ...primary, id, unit: line.unit, details: [] };
    totals.set(id, (totals.get(id) ?? 0n) + quantityMicros(line.onHand));
    row.details.push({ warehouse: line.warehouse || String(line.warehouseId), batch: line.batch,
      location: line.location ?? '', quantity: line.onHand });
    rows.set(id, row);
  }
  for (const [id, row] of rows) row.quantity = Number(totals.get(id) ?? 0n) / 1e6;
  return { at: snapshot.at, rows: [...rows.values()].sort((a, b) => a.code.localeCompare(b.code)) };
}

export function createInventoryQuery(read: (refreshCatalog: boolean) => Promise<StockSnapshot>) {
  let cache: InventoryResult | undefined;
  let pending: Promise<InventoryResult> | undefined;
  let refreshing = false;
  return async function query(refresh = false): Promise<InventoryResult> {
    // A manual refresh must not silently reuse an in-flight read of yesterday's catalogue.
    if (pending && refresh && !refreshing) {
      await pending.catch(() => undefined);
      return query(true);
    }
    if (pending) return pending;
    if (!refresh && cache && Date.now() - Date.parse(cache.at) < 300000) return cache;
    refreshing = refresh;
    pending = read(refresh).then(inventoryResult).then(result => {
      cache = result;
      return result;
    }).catch(() => {
      const message = '金蝶库存读取失败，请检查商品资料及连接后重试';
      if (!cache) throw Object.assign(new Error(message), { status: 502 });
      cache = { ...cache, warning: message + '。当前显示上次成功读取的数据。' };
      return cache;
    }).finally(() => { pending = undefined; });
    return pending;
  };
}
