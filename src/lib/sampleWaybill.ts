import { normalizeSampleTrackingNo, SAMPLE_TRACKING_PATTERN } from '../../server/shared/sample-access.ts';

export function parseWaybill(text: string) {
  const lines = text.normalize('NFKC').split(/[\r\n]+/).map(line => line.replace(/\s/g, ''));
  const numbers = new Set<string>();
  for (const line of lines) {
    for (const match of line.matchAll(/SF\d{13}(?!\d)|(?<![a-z\d])\d{12}(?!\d)/gi)) {
      const number = normalizeSampleTrackingNo(match[0]);
      if (SAMPLE_TRACKING_PATTERN.test(number)) numbers.add(number);
    }
  }
  const names = lines.flatMap(line => line.match(/(?:收件人|收货人|收方)[:：]?([\p{Script=Han}*·×]{2,16})(?=$|[，,、\d])/u)?.[1] ?? []);
  return { number: numbers.size === 1 ? [...numbers][0] : undefined, multiple: numbers.size > 1,
    name: names.length === 1 ? names[0] : undefined };
}

export function compareRecipient(expected?: string, actual?: string) {
  const clean = (value?: string) => value?.normalize('NFKC').replace(/\s/g, '');
  const a = clean(expected), b = clean(actual);
  if (!a || !b || /[*×某]/.test(a + b)) return 'unknown';
  return a === b ? 'match' : 'mismatch';
}

// Blank rows between the text share the same two edges, even with uneven margins.
interface Span { left: number; top: number; width: number; last: number; count: number }

export function waybillPanel(pixels: Uint8ClampedArray, width: number, height: number) {
  const spans = new Map<number, Span>();
  const panels: { left: number; top: number; width: number; height: number }[] = [];
  function finish(span: Span) {
    const height = span.last - span.top + 1;
    if (height < span.width * .37 || height > span.width * .5 || span.count < height * .14) return;
    panels.push({ left: span.left, top: span.top, width: span.width, height });
  }
  for (let y = 0; y < height; y++) {
    let left = 0;
    for (let x = 0, i = y * width * 4; x <= width; x++, i += 4) {
      if (x < width && pixels[i] > 232 && pixels[i + 1] > 232 && pixels[i + 2] > 232) continue;
      const length = x - left;
      if (length >= 140) {
        const key = left * (width + 1) + x;
        // Resampling may shift either border by a pixel from one row to the next.
        const stride = width + 1;
        const span = spans.get(key) ?? spans.get(key - 1) ?? spans.get(key + 1)
          ?? spans.get(key - stride) ?? spans.get(key + stride);
        if (span && y - span.last < length * .16) {
          span.last = y;
          span.count++;
        } else {
          if (span && spans.get(key) === span) finish(span);
          spans.set(key, { left, top: y, width: length, last: y, count: 1 });
        }
      }
      left = x + 1;
    }
  }
  spans.forEach(finish);
  return panels.length === 1 ? panels[0] : undefined;
}
