// WeCom markdown_v2 is limited by UTF-8 bytes, including the repeated headings.
const limit = 4096;
const budget = 3800;
const size = (text: string) => Buffer.byteLength(text, 'utf8');

function splitLongLine(line: string, capacity: number) {
  if (size(line) <= capacity) return [line];
  const pieces: string[] = [];
  let part = '', bytes = 0;
  for (const char of line) {
    const count = size(char);
    if (bytes + count > capacity) {
      pieces.push(part);
      part = '';
      bytes = 0;
    }
    part += char;
    bytes += count;
  }
  pieces.push(part);
  return pieces;
}

function sectionRows(section: string) {
  const rows = section.split('\n');
  const header = [];
  if (rows[0]?.startsWith('### ')) header.push(rows.shift());
  if (rows[0]?.startsWith('> ⚠️') && rows[1]?.startsWith('|')) header.push(rows.shift());
  if (rows[0]?.startsWith('|') && rows[1]?.startsWith('|--')) header.push(...rows.splice(0, 2));
  return { heading: header.join('\n'), rows };
}

export function productionReportPages(content: string): string[] {
  if (size(content) <= limit) return [content];
  const [title, ...lines] = content.split('\n');
  const pages: string[] = [];
  let page = '';
  for (const section of lines.join('\n').trim().split(/\n\n(?=### )/)) {
    if (size(section) <= budget) {
      if (page && size(page) + size(section) + 2 > budget) {
        pages.push(page);
        page = '';
      }
      page = page ? page + '\n\n' + section : section;
      continue;
    }
    const { heading, rows } = sectionRows(section);
    const capacity = budget - size(heading) - 1;
    if (capacity < 4) throw new Error('生产日报表头过长，请检查日报格式');
    let first = true;
    for (const row of rows) {
      for (const piece of splitLongLine(row, capacity)) {
        const prefix = first && heading ? heading + '\n' : '';
        const separator = page ? (first ? '\n\n' : '\n') : '';
        if (page && size(page) + size(separator + prefix + piece) > budget) {
          pages.push(page);
          page = heading ? heading + '\n' + piece : piece;
        } else page += separator + prefix + piece;
        first = false;
      }
    }
  }
  if (page) pages.push(page);
  return pages.map((body, i) => {
    const part = title + '（' + (i + 1) + '/' + pages.length + '）\n\n' + body;
    if (size(part) > limit) throw new Error('生产日报分段后仍超过 4096 字节，请检查标题');
    return part;
  });
}
