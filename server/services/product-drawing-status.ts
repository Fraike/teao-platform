import {drawingAppliesToStandards} from '../shared/product-drawing-applicability.ts';
import type {MissingDrawingPage, ProductArchive, ProductStandardReference} from '../../src/types/product.ts';
import type {ProductCatalog} from './product-catalog.ts';
import {productError} from './product-catalog.ts';
import type {ProductDrawingStatusRequest} from '../../src/types/product.ts';
export function productDrawingStatuses(store:ProductCatalog,products:ProductArchive[],items:ProductDrawingStatusRequest[]) {
 if(!Array.isArray(items)||items.length>150||items.some(i=>!i||typeof i.number!=='string'||typeof i.standardId!=='string'||i.number.length>200||i.standardId.length>100))throw productError('图纸状态查询格式无效');
 const hasDrawing = drawingAvailability(store, products);
 return items.map(item => ({ ...item, hasDrawing: hasDrawing(item) }));
}

function drawingAvailability(store: ProductCatalog, products: ProductArchive[]) {
 const byNumber=new Map(products.map(p=>[p.internalNumber,p]));
 const files=store.db.prepare("SELECT product_id,standard_ids FROM product_files WHERE kind='pdf' AND status='published'").all() as {product_id:string;standard_ids:string}[];
 const scopes=new Map<string,string[][]>();for(const file of files)scopes.set(file.product_id,[...(scopes.get(file.product_id)||[]),JSON.parse(file.standard_ids)]);
 return ({ number, standardId }: ProductDrawingStatusRequest) => {
   const product = byNumber.get(number);
   return Boolean(product?.productionAvailable && scopes.get(product.id)?.some(ids =>
     drawingAppliesToStandards(ids, product.standards, standardId)));
 };
}

export function missingDrawingRefs(store: ProductCatalog, products: ProductArchive[], refs: ProductStandardReference[]) {
  const hasDrawing = drawingAvailability(store, products);
  const standards = [...new Map(refs.map(ref => [ref.id, ref])).values()]
    .filter(ref => !hasDrawing({ number: ref.serialNo, standardId: ref.id }))
    .sort((a, b) => a.categoryName.localeCompare(b.categoryName, 'zh-CN')
      || a.serialNo.localeCompare(b.serialNo, 'zh-CN', { numeric: true }) || a.id.localeCompare(b.id));
  return standards;
}

export function missingStandardDrawings(store: ProductCatalog, products: ProductArchive[], refs: ProductStandardReference[], page: number): MissingDrawingPage {
  const standards = missingDrawingRefs(store, products, refs);
  return { total: standards.length, rows: standards.slice((page - 1) * 20, page * 20)
    .map(({ id, serialNo, model, categoryName }) => ({ id, serialNo, model, categoryName })) };
}
