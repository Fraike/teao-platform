import type { ProductArchive } from '../../src/types/product.ts';
import { PRODUCT_CATEGORY_IDS as ids } from './product-classification.ts';

const compare = (a: string, b: string) => a.localeCompare(b, 'zh-CN', { numeric: true });

export function productFullModels(product: ProductArchive): string[] {
  return [...new Set((product.kingdeeId ? [product.material?.name || product.name] : product.standards.map(s => s.model)).map(s => s.trim()).filter(Boolean))].sort(compare);
}

const torqueModelCategories: ReadonlySet<string> = new Set([ids.finished, ids.gear, ids.barrel, ids.rack, ids.cord, ids.handle]);

const forceModelCategories: ReadonlySet<string> = new Set([ids.sync, ids.lock]);

function finishedModelName(name: string, categoryId: string): string {
  const stripsTorque = torqueModelCategories.has(categoryId);
  if (!stripsTorque && !forceModelCategories.has(categoryId)) return name;

  const compact = name.replace(/\s*-\s*/g, '-');
  const withoutForce = compact.replace(/(?:-|\s+)\d+(?:\.\d+)?\s*(?:N(?:\s*[·⋅.]?\s*M)?|牛(?:顿)?(?:[·⋅. ]?米)?)(?=(?:-?(?:CW|CCW|左|右))?$)/i, '');
  const base = withoutForce !== compact && /\d/.test(withoutForce) ? withoutForce : compact;
  const compound = base.toUpperCase().match(/^(RD\d+[A-Z]*-(?:TR|T|V|R)\d+[A-Z]*)(?:-\d+(?:\.\d+)?(?:-\d+(?:\.\d+)?)?)?(?:-(CW|CCW)|-?(左|右))?$/);
  if (compound) {
    const [, model, rotation, side] = compound;
    const direction = rotation || side;
    return direction ? `${model}-${direction}` : model;
  }

  if (!stripsTorque) return base !== compact ? base : name;
  const match = base.toUpperCase().match(/^(RD-)?([A-Z]+\d+[A-Z]*)(?:-\d+(?:\.\d+)?(?:-\d+(?:\.\d+)?)?)?(?:-(CW|CCW)|-?(左|右))?$/);
  if (!match) return base !== compact ? base : name;
  const [, prefix, model, rotation, side] = match;
  // Unprefixed models may be customer codes; only expand known RD families.
  if (!prefix && !/^(?:T|V|R|TR)\d/.test(model)) return name;
  const direction = rotation || side;
  return `RD-${model}${direction ? `-${direction}` : ''}`;
}

export function finishedProductModelNames(product: ProductArchive): string[] {
  if (product.group !== 'finished' || !product.productionAvailable) return [];
  const fullModels = productFullModels(product);
  const names = fullModels.length ? fullModels : [product.name.trim()].filter(Boolean);
  return [...new Set(names.map(name => finishedModelName(name, product.categoryId)))];
}
