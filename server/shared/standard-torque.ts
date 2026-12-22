export const torqueFields = ['torque_standard', 'test_standard', 'winter_test_standard'];
const torqueUnits = ['gf·cm', 'kgf·cm', 'N·cm', 'N·m', 'mN·m', 'N', 'g'] as const;

export function columnUnit(category: string) {
  if (['gear_damper', 'barrel_damper', 'rack_damper'].includes(category)) return 'gf·cm';
  if (['air_pull_handle', 'air_pull_cord'].includes(category)) return 'kgf·cm';
  return '';
}

const number = String.raw`(\d+(?:\.\d+)?)`;
const unit = String.raw`(k?gf\s*[.·⋅*]?\s*cm|N\s*[.·⋅*]\s*cm|m?N\s*[.·⋅*]\s*m|N|g)`;
const pattern = new RegExp(String.raw`^${number}\s*${unit}?(?:\s*(±|[-~～–—至])\s*${number}\s*([%％])?\s*${unit}?)?$`, 'i');

export function parseStandardTorque(value: string) {
  const match = pattern.exec(value.trim());
  if (!match) return;
  const [, first, left, operator, second, percent, right] = match;
  const normalize = (s: string) => s.toLowerCase().replace(/[.·⋅*\s]/g, '');
  if (left && right && (normalize(left) !== normalize(right) || percent)) return;
  if (percent && operator !== '±') return;
  const units = torqueUnits.find(u => normalize(u) === normalize(left || right || ''));
  const mode = !operator ? 'fixed' : operator !== '±' ? 'range' : percent ? 'percent' : 'absolute';
  return { first, second: second || '', mode, unit: units || '' };
}

const direction = /^(顺时针|逆时针|CCW|CW)\s*[:：]?\s*/i;

export type WinterPeriod = [string, string];

export function splitWinterPeriod(text = "") {
  const markers = text.match(/[（(]\s*时效/g);
  if (!markers) return { text };
  const match = /[（(]\s*时效\s*[:：]?\s*(\d{1,2})月(\d{1,2})日\s*[-～~至—–]\s*(\d{1,2})月(\d{1,2})日[）)]\s*$/.exec(text);
  if (markers.length !== 1 || !match || !text.slice(0, match.index).trim()) {
    return { text, error: "请只在末尾填写一次时效，例如（时效11月1日-3月15日），或使用日期选择器" };
  }
  const [, m, d, endM, endD] = match.map(value => value.padStart(2, "0"));
  const dates: WinterPeriod = [m + "-" + d, endM + "-" + endD];
  // Recurring month/day pairs allow February 29, but never normalize invalid dates.
  for (const date of dates) {
    const [month, day] = date.split("-").map(Number);
    if (month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(2000, month, 0)).getUTCDate()) {
      return { text, error: "时效日期不存在，请核对月份和日期" };
    }
  }
  return { text: text.slice(0, match.index).trimEnd(), dates, suffix: match[0] };
}

function parts(line: string) {
  const prefix = line.match(direction)?.[0] ?? '';
  const suffix = line.match(/[（(]\s*时效[^()（）\n]+[）)]$/)?.[0] ?? '';
  return { prefix, suffix, body: line.slice(prefix.length, line.length - suffix.length) };
}

function formatLines(value: string, header: string, target: 'input' | 'list' | 'save') {
  return value.split(/\r?\n/).flatMap(line => direction.test(line)
    ? line.split(/[，,；;、][ \t]*(?=顺时针|逆时针|CCW|CW)/i) : [line]).map(line => {
    const { prefix, suffix, body } = parts(line);
    const parsed = parseStandardTorque(body);
    if (!parsed || (parsed.unit && parsed.unit !== header)) return line;
    if (target === 'input' && !parsed.unit) return line;
    const { first, second, mode } = parsed;
    const separator = mode === 'range' ? (target === 'list' ? '–' : '-') : '±';
    const text = mode === 'fixed' ? first : first + separator + second + (mode === 'percent' ? '%' : '');
    // Keep units explicit in snapshots, printed sheets and notifications without unit headers.
    const unitText = target === 'save' && header ? ' ' + header : '';
    return prefix + text + unitText + suffix;
  }).join('\n');
}

export const inputTorque = (value: string, header: string) => formatLines(value, header, 'input');
export const storedTorque = (value: string, header: string) => formatLines(value, header, 'save');
export const compactStandardTorque = (value: string | undefined, header: string) => formatLines(value ?? '', header, 'list');

export function standardTorqueError(value?: string) {
  if (!value?.trim()) return;
  const period = splitWinterPeriod(value);
  if (period.error) return period.error;
  for (const line of period.text.trim().split(/\r?\n/)) {
    if (!line.trim()) continue;
    const { prefix, body } = parts(line.trim());
    if (prefix && /顺时针|逆时针|CCW|CW/i.test(body)) return '顺时针和逆时针请分行填写';
    const parsed = parseStandardTorque(body);
    if (parsed) {
      if (parsed.mode === 'range' && Number(parsed.first) > Number(parsed.second)) return '下限不能大于上限';
      continue;
    }
    // Allow non-numeric test descriptions and labelled exceptions such as upper/lower tolerances.
    if (!prefix && /^[\u4e00-\u9fff]/.test(body)) continue;
    if (!prefix && /^[a-z][a-z -]*$/i.test(body) && !new RegExp('^' + unit + '$', 'i').test(body)) continue;
    if (/^RD-[\w.-]+$/i.test(body)) continue;
    return '请填写数值、公差或完整范围，检查单位是否重复或不一致';
  }
}
