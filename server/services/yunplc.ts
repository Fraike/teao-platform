import type { AutomationDeviceSignals, AutomationRecord } from '../../src/types/automationData.ts';

export const YUNPLC_WEBSITE_URL = 'https://www.yunplc.com/';

const historyFields = ['实时测试值1', '测试1平均值', '测试1最大值', '实时测试值2', '测试2平均值', '测试2最大值'];
const deviceFields = [
  '启动', '急停', '测试中', '待机中', '运行OR暂停', '设备周期', '绿灯', '黄灯', '红灯',
  '测试1下限值', '测试1上限值', '测试2下限值', '测试2上限值',
];
const countFields = ['生产产量', '一号位OK品', '二号位OK品', '一号位NG品', '二号位NG品'];

export function shanghaiTimestamp(date = new Date()) {
  return new Date(date.getTime() + 8 * 3600000).toISOString().slice(0, 19).replace(/\D/g, '');
}

function sourceTime(value: string) {
  if (!/^\d{14}$/.test(value)) throw new Error('历史记录时间格式异常');
  return value;
}

function sample(value: string) {
  if (value === '#NAN#') return null;
  if (!value.trim() || !Number.isFinite(Number(value))) throw new Error('测试值格式异常');
  return Number(value);
}

async function post(fetcher: typeof fetch, url: URL, body: string, contentType: string) {
  const response = await fetcher(url, {
    method: 'POST', body, redirect: 'error',
    headers: { 'Content-Type': contentType },
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error('云 PLC 请求失败');
  return response.text();
}

export function createYunPlcClient(serial: string, password: string, fetcher = fetch) {
  return {
    async login() {
      const login = new URL('/nilog', YUNPLC_WEBSITE_URL);
      const form = new URLSearchParams({ U: serial, P: password, ISPC: '1', LANG: '' });
      const html = await post(fetcher, login, form.toString(), 'application/x-www-form-urlencoded');
      const location = html.match(/content=["']0;\s*url=([^"']+)["']/i)?.[1];
      if (!location) throw new Error('云 PLC 登录失败');
      const page = new URL(location.replaceAll('&amp;', '&'), login);
      const sid = page.searchParams.get('SID');
      if (page.protocol !== 'https:' || !/^ds\d+\.yunplc\.com$/.test(page.hostname)
        || !['', '7443'].includes(page.port) || page.username || page.password || !sid) {
        throw new Error('云 PLC 数据服务地址异常');
      }

      async function read(operation: 'HG' | 'H' | 'R', body = '') {
        const url = new URL('/exdata', page.origin);
        url.search = new URLSearchParams({ SID: sid!, OP: operation }).toString();
        const lines = (await post(fetcher, url, body, 'text/plain;charset=UTF-8')).trim().split(/\r?\n/);
        if (lines.shift() !== 'OK') throw new Error('云 PLC 数据读取失败');
        return lines;
      }

      async function variables(fields: string[]) {
        const [count, ...values] = await read('R', [fields.length, ...fields].join('\r\n'));
        if (count !== String(fields.length) || values.length !== fields.length) throw new Error('云 PLC 变量响应不完整');
        return values;
      }

      return {
        async historyRange() {
          const [metadata] = await read('HG');
          const [count, , , oldest, newest] = (metadata ?? '').split(',');
          if (count === '0') return null;
          if (!/^[1-9]\d*$/.test(count)) throw new Error('历史范围格式异常');
          return { oldest: sourceTime(oldest), newest: sourceTime(newest) };
        },
        async history(from: string, to: string) {
          const [metadata, ...data] = await read('H', [from, to, '+', historyFields.join(','), '1000'].join('\r\n'));
          const [, , count, clipped] = (metadata ?? '').split(',');
          if (count !== String(data.length) || !['Y', 'N'].includes(clipped)) throw new Error('历史记录响应不完整');
          const rows = data.map((line): AutomationRecord => {
            const [, time, ...values] = line.split(',');
            if (values.length !== historyFields.length || time < from || time > to) throw new Error('历史记录格式异常');
            return { time: sourceTime(time), values: values.map(sample) };
          });
          if (rows.some((row, index) => index > 0 && row.time <= rows[index - 1].time)) throw new Error('历史记录顺序异常');
          return { clipped: clipped === 'Y', rows };
        },
        async device(): Promise<AutomationDeviceSignals> {
          const values = await variables(deviceFields);
          const number = values.map(value => value.trim() && Number.isFinite(Number(value)) ? Number(value) : null);
          if (number.every(value => value === null)) throw new Error('设备变量不可用');
          const [started, emergency, testing, standby, runPause, cycle, green, yellow, red, lower1, upper1, lower2, upper2] = number;
          const bit = (value: number | null) => value === 1 ? true : value === 0 ? false : null;
          return {
            started: bit(started), emergency: bit(emergency), testing: bit(testing), standby: bit(standby),
            runPause, cycle, lights: [bit(green), bit(yellow), bit(red)],
            limits: [{ lower: lower1, upper: upper1 }, { lower: lower2, upper: upper2 }],
          };
        },
        async counts() {
          const values = await variables(countFields);
          if (values.some(value => !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)))) {
            throw new Error('云 PLC 计数不可用');
          }
          return values.map(Number);
        },
      };
    },
  };
}
