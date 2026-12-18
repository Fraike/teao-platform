import { createHash } from 'node:crypto';
import { degrees, rgb } from 'pdf-lib';
import type { ProductCatalog } from './product-catalog.ts';
import type { ProductStandardReference } from '../../src/types/product.ts';
import { productError } from './product-catalog.ts';
import { parsePdf } from './product-drawings.ts';

export function temporaryDrawing(store: ProductCatalog, refs: ProductStandardReference[], bytes: Buffer) {
  const hash = createHash('sha256').update(bytes).digest('hex');
  const scopes = store.db.prepare(`SELECT a.number, f.standard_ids FROM product_files f
    JOIN product_archives a ON a.id=f.product_id WHERE f.sha256=? AND f.kind='pdf'`).all(hash) as
    { number: string; standard_ids: string }[];
  return scopes.some(scope => {
    const ids: string[] = JSON.parse(scope.standard_ids);
    return refs.some(ref => ref.serialNo === scope.number && ref.standardType === 'temporary'
      && (!ids.length || ids.includes(ref.id)));
  });
}

// Vector strokes for 临时 keep the stamp independent of server fonts.
const stamp = 'M5 10V36 M14 3V44 M26 2L19 15 M23 9H45 M30 12L36 18 ' +
  'M20 43V21H44V43 M20 41H44 M32 21V41 ' +
  'M53 40V8H67V38H53 M53 22H67 M71 15H97 M89 2V42L81 41 M74 22L80 31';

export async function stampTemporary(bytes: Buffer) {
  const doc = await parsePdf(bytes);
  for (const page of doc.getPages()) {
    const crop = page.getCropBox();
    const media = page.getMediaBox();
    const left = Math.max(crop.x, media.x), bottom = Math.max(crop.y, media.y);
    const width = Math.min(crop.x + crop.width, media.x + media.width) - left;
    const height = Math.min(crop.y + crop.height, media.y + media.height) - bottom;
    if (!(width > 0 && height > 0)) throw productError('水印区域无效，请核对图纸', 409);
    const scale = Math.min(width, height) / 330;
    const angle = page.getRotation().angle + 30;
    const radians = angle * Math.PI / 180;
    const columns = Math.max(2, Math.round(width / (scale * 160)));
    const rows = Math.max(2, Math.round(height / (scale * 140)));
    if (columns * rows > 300) throw productError('图纸比例异常，无法添加水印', 409);
    for (let col = 0; col < columns; col++) {
      for (let row = 0; row < rows; row++) {
        page.drawSvgPath(stamp, {
          x: left + width * (col + 0.5) / columns - scale * (50 * Math.cos(radians) + 22 * Math.sin(radians)),
          y: bottom + height * (row + 0.5) / rows - scale * (50 * Math.sin(radians) - 22 * Math.cos(radians)),
          scale, rotate: degrees(angle), borderColor: rgb(0.96, 0.08, 0.08), borderWidth: 3, borderOpacity: 0.22,
        });
      }
    }
  }
  return Buffer.from(await doc.save());
}

export async function drawingPreview(bytes: Buffer, pageNumber: number) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: new Uint8Array(bytes), useSystemFonts: true });
  try {
    const pdf = await task.promise;
    if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > pdf.numPages) throw productError('页码无效');
    const page = await pdf.getPage(pageNumber);
    const size = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: 2400 / Math.max(size.width, size.height) });
    const factory = pdf.canvasFactory as { create(w: number, h: number): {
      canvas: HTMLCanvasElement & { toDataURL(format: string): string }; context: CanvasRenderingContext2D;
    } };
    const { canvas, context } = factory.create(Math.ceil(viewport.width), Math.ceil(viewport.height));
    await page.render({ canvas, canvasContext: context, viewport }).promise;
    return { pages: pdf.numPages, image: canvas.toDataURL('image/png') };
  } finally {
    await task.destroy();
  }
}
