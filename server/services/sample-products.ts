import type { ProductArchive } from '../../src/types/product.ts';
import type { SampleProduct } from '../../src/types/samples.ts';
import { finishedProductModelNames } from '../shared/finished-product-models.ts';

export function sampleProduct(product?: ProductArchive): SampleProduct | undefined {
  if (!product?.productionAvailable) return undefined;
  return { id: product.id, name: product.name, model: product.model, number: product.internalNumber };
}

const key = (value: string) => value.normalize('NFKC').toUpperCase().replace(/[\s_–—-]/g, '');
const compare = new Intl.Collator('zh-CN', { numeric: true }).compare;

export function searchSampleProducts(products: ProductArchive[], search: string, page = 1) {
  const query = key(search);
  const matches = products.flatMap(product => {
    const item = sampleProduct(product);
    if (!item || product.group !== 'finished') return [];
    const exactKeys = query ? [item.number, item.model, ...product.standards.flatMap(row => [row.model, row.customerPartNo])].map(key) : [];
    return finishedProductModelNames(product).flatMap(catalogModel => {
      const modelKey = key(catalogModel);
      const shortKey = catalogModel.startsWith('RD-') ? modelKey.slice(2) : modelKey;
      const modelExact = Boolean(query && (modelKey === query || shortKey === query));
      const exact = modelExact || Boolean(query && exactKeys.includes(query));
      if (query && !exact && ![modelKey, ...exactKeys, key(item.name), key(product.category)].some(term => term.includes(query))) return [];
      return [{ item: { ...item, catalogModel, category: product.category }, rank: modelExact ? 2 : exact ? 1 : 0 }];
    });
  }).sort((a, b) => b.rank - a.rank || compare(a.item.category, b.item.category) ||
    compare(a.item.catalogModel, b.item.catalogModel) || compare(a.item.number, b.item.number));
  const exactIds = new Set(matches.filter(hit => hit.rank > 0).map(hit => hit.item.id));
  const offset = (page - 1) * 25;
  const items = matches.slice(offset, offset + 25).map(hit => hit.item);
  return { items, hasMore: matches.length > offset + 25, exactId: exactIds.size === 1 ? exactIds.values().next().value : undefined };
}
