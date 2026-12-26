import assert from 'node:assert/strict';
import { test } from 'node:test';
import './standard-frontend-dom.ts';
Object.assign(globalThis, { HTMLBodyElement: window.HTMLBodyElement, HTMLHtmlElement: window.HTMLHtmlElement });
import { createElement, act } from 'react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import type { StandardListItem } from '../src/types/standard.ts';
const { createRoot } = await import('react-dom/client');
const { ProductStandardPage } = await import('../src/pages/ProductStandardPage.tsx');
const { api } = await import('../src/lib/api.ts');
const { useAuthStore } = await import('../src/lib/authStore.ts');
const { message } = await import('antd');
const { clearStandardQueryCache } = await import('../src/lib/standardQueryCache.ts');
import { withEmptyPendingOverview as withOverview } from './standard-pending-fixture.ts';
const wait = (ms: number) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
const categories = [{ key: 'gear_damper', name: '齿轮阻尼器', fields: [{ key: 'torque', label: '扭矩' }] }];
const item = (id: string, customer: string): StandardListItem => ({
  id, serialNo: `SN-${id}`, categoryKey: 'gear_damper', categoryName: '齿轮阻尼器', standardType: 'formal',
  status: 'published', versionNo: 1, customer, model: 'M1', customerPartNo: 'CP1', vehicleModel: 'V1',
  fields: { torque: '2N' }, hasPending: false, updatedAt: '2026-10-13T00:00:00Z', updatedBy: 'Mike', reviewComment: '',
});
const setInput = async (input: HTMLInputElement, value: string) => act(() => {
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
});
const click = async (element: Element) => act(() => { element.dispatchEvent(new window.MouseEvent('click', { bubbles: true })); });
const rows = () => Array.from(document.querySelectorAll('.ant-table-row')).map(row => row.textContent);

test('server filters preserve IME/focus, cancel old requests and skip fresh background downloads', async () => {
  clearStandardQueryCache();
  const originalGet = api.get, originalError = message.error, originalNow = Date.now;
  const errors: unknown[] = [];
  message.error = ((error: unknown) => { errors.push(error); }) as typeof message.error;
  const pending: { url: string; signal?: AbortSignal | null; resolve: (data: unknown) => void }[] = [];
  const drawingRequests: string[] = [];
  api.get = withOverview((<T>(url: string, options?: RequestInit) => {
    if (url.startsWith('/api/products/missing-standard-drawings?')) {
      drawingRequests.push(url);
      return Promise.resolve({ data: { total: 2, rows: [] } } as T);
    }
    return new Promise<T>(resolve => pending.push({ url, signal: options?.signal, resolve: resolve as (data: unknown) => void }));
  }) as typeof api.get);
  const resolveList = async (offset: number, data: StandardListItem[]) => act(async () => {
    pending[offset].resolve({ ok: true, data, total: data.length, page: 1, pageSize: 50, version: "v1", updatedAt: '2026-10-13T00:00:00Z' });
  });
  const root = createRoot(document.getElementById('root')!);
  try {
    await act(async () => root.render(createElement(MemoryRouter, null, createElement(ProductStandardPage))));
    await wait(10);
    assert.deepEqual(drawingRequests, [], 'the missing-drawing count waits for the first standard list');
    assert.equal(pending[0].url, '/api/standards/categories');
    const query = new URL(pending[1].url, 'http://local').searchParams;
    assert.equal(query.get('all'), 'true'); assert.equal(query.has('pageSize'), false); assert.equal(query.get('category'), 'gear_damper');
    await act(async () => pending[0].resolve({ ok: true, data: categories }));
    await resolveList(1, [item('1', 'Alpha'), item('2', 'Beta')]);
    assert.equal(drawingRequests.length, 1);
    assert.match(document.body.textContent ?? '', /缺图纸 2 份/);
    await click([...document.querySelectorAll('th')].find(th=>th.textContent?.includes('客户名'))!.querySelector('.ant-table-filter-trigger')!); await wait(30);
    const input = document.querySelector<HTMLInputElement>('input[placeholder="筛选客户名"]')!;
    assert.equal(document.activeElement === input, true, 'opening the column filter must focus its input'); await setInput(input, 'no match');
    assert.equal(rows().length, 2); await wait(220); await wait(10);
    assert.equal(new URL(pending[2].url, 'http://local').searchParams.get('customer'), 'no match');
    await resolveList(2, []);
    assert.equal(rows().length, 0); assert.equal(document.querySelector('input[placeholder="筛选客户名"]'), input);
    await act(() => input.dispatchEvent(new window.CompositionEvent('compositionstart', { bubbles: true })));
    await setInput(input, 'Alpha'); await wait(220); assert.equal(pending.length, 3);
    await act(() => input.dispatchEvent(new window.CompositionEvent('compositionend', { bubbles: true, data: 'Alpha' })));
    await wait(220); await wait(10); await resolveList(3, [item('alpha', 'Alpha')]); assert.equal(document.activeElement, input);
    assert.equal(drawingRequests.length, 1, 'list filters do not reload the global count');
    const refresh = Array.from(document.querySelectorAll('button')).find(button => button.textContent?.includes('刷新'))!;
    await click(refresh); await setInput(input, "Alpha latest"); await wait(220); await wait(10);
    assert.equal(drawingRequests.length, 2, 'explicit refresh also reloads the global count');
    assert.equal(pending.length, 7, 'concurrent category reloads must coalesce');
    assert.equal(pending[5].signal?.aborted, true, 'superseded list request must cancel');
    await act(async () => pending[4].resolve({ ok: true, data: [...categories] }));
    await resolveList(6, [item('new', 'Alpha latest')]); await resolveList(5, [item('old', 'Alpha old')]);
    assert.ok(rows()[0]?.includes('SN-new')); assert.equal(document.activeElement, input);
    await act(() => { window.dispatchEvent(new window.Event('focus')); document.dispatchEvent(new window.Event('visibilitychange')); });
    await wait(70); assert.equal(pending.length, 7, 'fresh list must not download on focus');
    Date.now = () => originalNow() + 31_000;
    await act(() => window.dispatchEvent(new window.Event('focus'))); await wait(70);
    assert.equal(pending[7].url, '/api/standards/version');
    await act(async () => pending[7].resolve({ ok: true, version: 'v1' }));
    assert.equal(pending.length, 8, 'unchanged collection must not reload full list');
    assert.deepEqual(errors, []);
    await act(() => root.unmount());
    await act(() => window.dispatchEvent(new window.Event('focus'))); await wait(70); assert.equal(pending.length, 8);
  } finally {
    await act(() => root.unmount()); api.get = originalGet; message.error = originalError; Date.now = originalNow; clearStandardQueryCache();
  }
});

test('import entry is removed and retirement is restricted to reviewers and admins', async () => {
  clearStandardQueryCache();
  const originalGet = api.get;
  api.get = withOverview((async (url: string) => ({ ok: true, data: url.endsWith('categories') ? categories : [item('retire', '客户')] })) as typeof api.get);
  const root = createRoot(document.getElementById('root')!);
  try {
    for (const [role, permissions, allowed] of [['user', ['engineering_submit'], false], ['user', ['engineering_review'], false], ['admin', [], true]] as const) {
      await act(() => useAuthStore.setState({ user: { id: role + permissions.join(''), name: '测试', role, permissions: [...permissions] } as NonNullable<ReturnType<typeof useAuthStore.getState>['user']> }));
      await act(async () => root.render(createElement(MemoryRouter, null, createElement(ProductStandardPage))));
      await wait(10);
      assert.equal(document.body.textContent?.includes('初始化导入'), false);
      assert.equal(Boolean(document.querySelector('button[aria-label="停用标准 SN-retire"]')), allowed);
    }
  } finally {
    await act(() => root.unmount()); api.get = originalGet; await act(() => useAuthStore.setState({ user: null }));
  }
});


test('URL status/category changes select the latest route without stale parameter writes', async () => {
  clearStandardQueryCache();
  const originalGet = api.get;
  const oilField = { key: 'grease_amount_g', label: '油量（阻尼脂）（g）' };
  const gearField = { key: 'gear_spec', label: '齿轮规格' };
  const routeCategories = [{ ...categories[0], fields: [...categories[0].fields, oilField, gearField] },
    { key: 'air_pull_cord', name: '拉绳阻尼器', fields: [oilField] }];
  const routeItems: StandardListItem[] = [item('gear-published', 'Alpha'),
    { ...item('gear-draft', 'Alpha'), status: 'draft' },
    { ...item('air-draft', 'Alpha'), categoryKey: 'air_pull_cord', categoryName: '拉绳阻尼器', status: 'draft' }];
  api.get = withOverview((async (url: string) => {
    if (url.endsWith('categories')) return { ok: true, data: routeCategories };
    const params = new URL(url, 'http://local').searchParams;
    const data = routeItems.filter(item => item.categoryKey === params.get('category') && (!params.has('status') || item.status === params.get('status')));
    return { ok: true, data, total: data.length, version: 'v1' };
  }) as typeof api.get);
  let navigate: ReturnType<typeof useNavigate>;
  function RouteControl() { navigate = useNavigate(); return null; }
  const root = createRoot(document.getElementById('root')!);
  const columnWidth = (label: string) => {
    const header = [...document.querySelectorAll('th')].find(cell => cell.textContent === label);
    assert.ok(header, label);
    return document.querySelectorAll('col')[header.cellIndex]?.style.width;
  };
  try {
    await act(async () => root.render(createElement(MemoryRouter, { initialEntries: ['/?status=draft&category=air_pull_cord'] },
      createElement(RouteControl), createElement(ProductStandardPage))));
    await wait(80);
    assert.equal(rows().length, 1);
    assert.ok(rows()[0]?.includes('SN-air-draft'));
    assert.ok([...document.querySelectorAll('th')].some(header => header.textContent === '油量（克）'));
    assert.equal(columnWidth('油量（克）'), '92px');
    await act(async () => { await navigate!('/?status=published&category=gear_damper'); });
    await wait(80);
    assert.equal(rows().length, 1);
    assert.ok(rows()[0]?.includes('SN-gear-published'));
    assert.ok([...document.querySelectorAll('th')].some(header => header.textContent === oilField.label));
    assert.equal(columnWidth('齿轮规格'), '190px');
    await act(async () => {
      void navigate!('/?status=draft&category=air_pull_cord');
      await navigate!('/?status=draft&category=gear_damper');
    });
    await wait(80);
    assert.equal(rows().length, 1);
    assert.ok(rows()[0]?.includes('SN-gear-draft'), 'rapid routing must retain the newest URL values');
  } finally {
    await act(() => root.unmount()); api.get = originalGet;
  }
});


test('page exposes notes, uses native scrolling and toggles a single highlighted row', async () => {
  clearStandardQueryCache();
  const originalGet = api.get;
  api.get = withOverview((async (url: string) => ({ ok: true, data: url.endsWith('categories') ? categories : url.startsWith('/api/standards?') ? [item('1', 'Alpha'), item('2', 'Beta')] : null })) as typeof api.get);
  const root = createRoot(document.getElementById('root')!);
  try {
    await act(async () => root.render(createElement(MemoryRouter, null, createElement(ProductStandardPage))));
    await wait(10);
    assert.ok(document.body.textContent?.includes('上次刷新：'));
    assert.ok(document.body.textContent?.includes('20转/分钟'));
    assert.equal(document.querySelector('[aria-label="表格横向滚动"]'), null);
    let [first, second] = Array.from(document.querySelectorAll('.ant-table-row'));
    const drawingLink = first.querySelector('a[href^="/materials/number"]');
    assert.ok(drawingLink);
    await act(() => drawingLink.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true })));
    await wait(180);
    const drawingHint = [...document.querySelectorAll('.ant-popover')].find(tip => tip.textContent?.includes('点击查看产品图纸'));
    assert.equal(drawingHint?.textContent, '点击查看产品图纸');
    await click(first);
    assert.equal(first.getAttribute('aria-selected'), 'true');
    await click(second);
    assert.equal(first.getAttribute('aria-selected'), 'false');
    assert.equal(second.getAttribute('aria-selected'), 'true');
    await act(() => second.dispatchEvent(new window.KeyboardEvent('keydown', { key: ' ', bubbles: true })));
    assert.equal(second.getAttribute('aria-selected'), 'false');
    await click(first);
    assert.equal(second.querySelectorAll('button').length, 2);
    await act(() => useAuthStore.setState({ user: { id: 'admin', name: 'Mike', role: 'admin', permissions: [] } as NonNullable<ReturnType<typeof useAuthStore.getState>['user']> }));
    await wait(30); [first, second] = Array.from(document.querySelectorAll('.ant-table-row'));
    assert.equal(second.querySelectorAll('button').length, 5, 'cached cells must respond to permissions');
    await act(() => useAuthStore.setState({ user: null }));
    await wait(30); [first, second] = Array.from(document.querySelectorAll('.ant-table-row'));
    assert.equal(second.querySelectorAll('button').length, 2, 'revoking edit rights must remove editing actions');
    const action = second.querySelectorAll('button')[1]!;
    await click(action);
    assert.equal(first.getAttribute('aria-selected'), 'true', 'row actions must not change highlight');
  } finally {
    await act(() => root.unmount()); api.get = originalGet;
  }
});

test('sanitary page hides unused identity columns and groups covers before seats with natural serial ordering', async () => {
 clearStandardQueryCache();
 const originalGet=api.get;
 const records=[['SP0010-G','座'],['SP0009-G','盖'],['SP0002-G','盖'],['SP0001-G','座']].map(([serialNo,part])=>({...item(serialNo,'客户'),serialNo,categoryKey:'sanitary_damper',fields:{part_type:part}}));
 const sanitary={key:'sanitary_damper',name:'智能卫浴',fields:[{key:'part_type',label:'产品部位'}]};
 api.get=withOverview((async(url:string)=>({ok:true,data:url.endsWith('categories')?[...categories,sanitary]:records,total:4,version:'test'})) as typeof api.get);
 const root=createRoot(document.getElementById('root')!);
 try{
  await act(async()=>root.render(createElement(MemoryRouter,{initialEntries:['/product-standards?category=sanitary_damper']},createElement(ProductStandardPage))));
  await wait(60);
  const headers=[...document.querySelectorAll('.ant-table-header th')].map(x=>x.textContent);
  assert(headers.includes('项目代号'));assert(!headers.includes('客户料号'));
  assert.deepEqual([...document.querySelectorAll('.ant-table-body .ant-table-row')].map(r=>r.querySelector('td')?.textContent),['SP0002-G','SP0009-G','SP0001-G','SP0010-G']);
 }finally{await act(()=>root.unmount());api.get=originalGet;clearStandardQueryCache();}
});

test('pending standards lead each category while preserving order within both sections', async () => {
  const originalGet = api.get;
  const sanitary = { key: 'sanitary_damper', name: '智能卫浴', fields: [{ key: 'part_type', label: '产品部位' }] };
  for (const categoryKey of ['gear_damper', 'sanitary_damper']) {
    clearStandardQueryCache();
    const records: StandardListItem[] = [
      { ...item('published-seat', '客户'), serialNo: 'SP0004-G', fields: { part_type: '座' } },
      { ...item('pending-seat', '客户'), serialNo: 'SP0003-G', fields: { part_type: '座' }, status: 'pending_review' },
      { ...item('published-cover', '客户'), serialNo: 'SP0002-G', fields: { part_type: '盖' } },
      { ...item('pending-cover', '客户'), serialNo: 'SP0001-G', fields: { part_type: '盖' }, status: 'pending_review' },
    ].map(record => ({ ...record, categoryKey }));
    api.get = withOverview((async (url: string) => ({ ok: true, data: url.endsWith('categories') ? [...categories, sanitary] : [...records], total: records.length, version: 'review-order' })) as typeof api.get);
    const root = createRoot(document.getElementById('root')!);
    try {
      await act(async () => root.render(createElement(MemoryRouter, { initialEntries: [`/product-standards?category=${categoryKey}`] }, createElement(ProductStandardPage))));
      await wait(60);
      const serials = () => [...document.querySelectorAll('.ant-table-body .ant-table-row')].map(row => row.querySelector('td')?.textContent);
      assert.deepEqual(serials(), categoryKey === 'sanitary_damper'
        ? ['SP0001-G', 'SP0003-G', 'SP0002-G', 'SP0004-G']
        : ['SP0003-G', 'SP0001-G', 'SP0004-G', 'SP0002-G']);
      assert.equal(records[0].serialNo, 'SP0004-G', 'display sorting must not mutate source data');
      records[1] = { ...records[1], status: 'published' };
      await click([...document.querySelectorAll('button')].find(button => button.textContent?.includes('刷新'))!);
      await wait(60);
      assert.equal(serials()[0], 'SP0001-G', 'a reviewed standard must leave the pending section');
    } finally {
      await act(() => root.unmount()); api.get = originalGet; clearStandardQueryCache();
    }
  }
});


test('every column filter focuses on opening and reopening; categories and summary remain visible', async () => {
  clearStandardQueryCache();
  const originalGet = api.get;
  const sevenCategories = ['齿形阻尼器','筒型阻尼器','齿条阻尼器','锁类·同步器','空气拉绳阻尼器','空气拉柄阻尼器','智能卫浴'].map((name,index)=>({key:index===0?'gear_damper':`category-${index}`,name,fields:[{key:'test_standard',label:'测试标准'}]}));
  const requests:string[]=[];
  api.get = withOverview((async (url:string) => { requests.push(url); return {data:url.endsWith('/categories') ? sevenCategories : [item('focus','客户')],total:344,overallTotal:808,version:'focus'}; }) as typeof api.get);
  const root=createRoot(document.getElementById('root')!);
  try {
    await act(async()=>root.render(createElement(MemoryRouter,null,createElement(ProductStandardPage))));await wait(70);
    assert(document.body.textContent?.includes('审核后发布'));
    assert(!document.body.textContent?.includes('管理员保存即生效'));
    const categoryGroup=document.querySelector('[aria-label="产品分类"]');
    assert(categoryGroup,'category navigation must expose every category');
    assert.equal(categoryGroup!.querySelectorAll('input[type="radio"]').length,7);
    assert(document.body.textContent?.includes('共 7 类'));
    const toolbar=[...document.querySelectorAll('div')].find(node=>node.querySelector('input[placeholder^="搜索内部料号"]') && node.textContent?.includes('重置筛选') && node.textContent?.includes('标准总数：808 条') && !node.querySelector('table'));
    assert(toolbar,'totals belong in the filter toolbar instead of a separate row');
    const triggers=[...document.querySelectorAll('.ant-table-header .ant-table-filter-trigger')];
    assert.equal(triggers.length,8);
    for(let index=0;index<triggers.length;index++) {
      const placeholders=['筛选内部料号','筛选客户名','筛选项目代号','筛选型号','筛选客户料号','筛选测试标准','筛选性质/状态','筛选更新时间'];
      for(let attempt=0;attempt<2;attempt++) {
        await click(triggers[index]);await wait(50);
        const input=document.querySelector<HTMLInputElement>(`input[placeholder="${placeholders[index]}"]`);
        assert(input,`missing popup for column ${index}, attempt ${attempt}; header ${triggers[index].closest('th')?.textContent}; inputs ${[...document.querySelectorAll('input')].map(element=>element.placeholder).filter(Boolean).join(',')}`);assert.equal(document.activeElement===input,true,`column ${index}, attempt ${attempt}: expected ${placeholders[index]}, focused ${(document.activeElement as HTMLInputElement)?.placeholder}`);
        await click(triggers[index]);await wait(30);
        await act(()=>document.querySelector<HTMLInputElement>('input[placeholder^="搜索内部料号"]')?.focus());
      }
    }
    const sanitary=categoryGroup!.querySelector<HTMLInputElement>('input[value="category-6"]')!;
    await click(sanitary);await wait(40);
    assert.equal(sanitary.checked,true);
    const spec = () => [...document.querySelectorAll('th')].find(th => th.textContent?.includes('测试标准'))!
      .querySelector('.ant-table-filter-trigger')!;
    const specInput = () => document.querySelector<HTMLInputElement>('input[placeholder="筛选测试标准"]')!;
    await click(spec()); await wait(40);
    await setInput(specInput(), '3N'); await wait(240);
    await click(spec());
    await click(categoryGroup!.querySelector('input[value="gear_damper"]')!); await wait(80);
    await click(spec()); await wait(40);
    assert.equal(specInput().value, '');
    assert(requests.some(url=>new URL(url,'http://local').searchParams.get('category')==='category-6'));
  } finally {await act(()=>root.unmount());api.get=originalGet;clearStandardQueryCache();}
});

test('pending overview is independent of table filters and clears them when opening another category', async () => {
  clearStandardQueryCache();
  const originalGet = api.get;
  const requests: string[] = [];
  const rack = { key: 'rack_damper', name: '齿条阻尼器', fields: [] };
  let revised = false, switched = false;
  api.get = (async (url: string) => {
    requests.push(url);
    if (url.endsWith('/categories')) return { ok: true, data: [...categories, rack] };
    if (url.startsWith('/api/standards/pending-reviews')) {
      if (switched) return new Promise(() => {});
      return { ok: true, overallTotal: revised ? 0 : 2, total: revised ? 0 : 2, version: revised ? 'v2' : 'v1',
        categories: revised ? [] : [{ categoryKey: 'rack_damper', categoryName: '齿条阻尼器', total: 2 }],
        data: revised ? [] : [{ taskId: 'review:cross', kind: 'standard', id: 'cross', serialNo: 'CROSS-CATEGORY', categoryKey: 'rack_damper', categoryName: '齿条阻尼器', customer: '客户', model: 'RD-CROSS', reviewerName: '乙' }] };
    }
    if (url.startsWith('/api/standards?')) return { data: [], total: 0, version: revised ? 'v2' : 'v1' };
    return new Promise(() => {});
  }) as typeof api.get;
  const root = createRoot(document.getElementById('root')!);
  try {
    await act(() => useAuthStore.setState({ user: { id: 'admin', username: 'admin', name: '管理员', role: 'admin', permissions: [] } }));
    await act(() => root.render(createElement(MemoryRouter, null, createElement(ProductStandardPage)))); await wait(70);
    assert(document.querySelector('[aria-label="全部待审2项"]'));
    assert(document.querySelector('section[aria-label="产品分类"] [aria-label="全部待审2项"]'));
    assert(document.querySelector('[aria-label="齿条阻尼器待审2项"]'));
    const overviewReads = () => requests.filter(url => url.startsWith('/api/standards/pending-reviews')).length;
    assert.equal(overviewReads(), 1);
    await setInput(document.querySelector<HTMLInputElement>('input[placeholder^="搜索内部料号"]')!, 'unrelated'); await wait(260);
    assert.equal(overviewReads(), 1, 'table filters must not redownload the global pending list');
    const trigger = document.querySelector('[aria-label="全部待审2项"]')!;
    await act(() => trigger.dispatchEvent(new window.FocusEvent('focusin', { bubbles: true }))); await wait(60);
    await click([...document.querySelectorAll('button')].find(button => button.textContent?.includes('CROSS-CATEGORY'))!); await wait(60);
    const query = new URL(requests.filter(url => url.startsWith('/api/standards?')).at(-1)!, 'http://local').searchParams;
    assert.equal(query.get('category'), 'rack_damper'); assert.equal(query.has('search'), false);
    assert(requests.some(url => url.startsWith('/api/standards/cross')));
    revised = true;
    await click([...document.querySelectorAll('button')].find(button => button.textContent?.includes('刷新'))!); await wait(60);
    assert(!document.querySelector('[aria-label="全部待审2项"]'));
    assert(!document.body.textContent?.includes('CROSS-CATEGORY'));
    switched = true;
    await act(() => useAuthStore.setState({ user: { id: 'other', username: 'other', name: '其他人', role: 'user', permissions: ['engineering'] } }));
    assert(!document.body.textContent?.includes('CROSS-CATEGORY'));
    assert(!document.querySelector('[aria-label="齿条阻尼器待审2项"]'));
  } finally { await act(() => root.unmount()); api.get = originalGet; await act(() => useAuthStore.setState({ user: null })); clearStandardQueryCache(); }
});

test('internal number column submits its own filter and reset clears it', async () => {
  clearStandardQueryCache();
  const originalGet = api.get;
  const requests: URLSearchParams[] = [];
  const source = [item('0001', '客户甲'), item('0002', '客户乙')];
  api.get = withOverview((async (url: string) => {
    if (url.endsWith('categories')) return { ok: true, data: categories };
    const params = new URL(url, 'http://local').searchParams;
    requests.push(params);
    const search = (params.get('serialNo') ?? '').toLowerCase();
    const data = source.filter(record => record.serialNo.toLowerCase().includes(search));
    return { ok: true, data, total: data.length, version: 'serial-filter-v1' };
  }) as typeof api.get);
  const root = createRoot(document.getElementById('root')!);
  try {
    await act(async () => root.render(createElement(MemoryRouter, null, createElement(ProductStandardPage))));
    await wait(20);
    const header = [...document.querySelectorAll('th')].find(th => th.textContent?.includes('内部料号'))!;
    await click(header.querySelector('.ant-table-filter-trigger')!);
    await wait(30);
    await setInput(document.querySelector<HTMLInputElement>('input[placeholder="筛选内部料号"]')!, 'sn-0001');
    await wait(240);
    await wait(20);
    assert.equal(requests.at(-1)?.get('serialNo'), 'sn-0001');
    assert.equal(rows().length, 1);
    assert.ok(rows()[0]?.includes('SN-0001'));
    await click([...document.querySelectorAll('button')].find(button => button.textContent?.includes('重置筛选'))!);
    await wait(30);
    assert.equal(requests.at(-1)?.has('serialNo'), false);
    assert.equal(rows().length, 2);
  } finally {
    await act(() => root.unmount());
    api.get = originalGet;
    clearStandardQueryCache();
  }
});

test('specifications match winter and summer values together across the category and reset without another request', async () => {
  clearStandardQueryCache();
  const originalGet = api.get;
  const fields = [{ key: 'test_standard', label: '测试标准' }, { key: 'spring', label: '弹簧' }];
  const data = Array.from({length: 55}, (_, i) => ({ ...item(String(i), '客户'), categoryKey: 'air_pull_cord',
    fields: { test_standard: '1.0-1.2', winter_test_standard: i > 50 ? '0.7-0.9' : '0.6-0.8',
      spring: '常规', winter_spring: i === 54 ? 'ABC' : 'DEF' } }));
  let reads = 0;
  api.get = withOverview((async (url: string) => {
    if (url.endsWith('categories')) return {data:[{ key: 'air_pull_cord', name: '空气拉绳', fields }, ...categories]};
    reads++;
    return { ok:true, data, total:data.length, version:'spec-test' };
  }) as typeof api.get);
  const root = createRoot(document.getElementById('root')!);
  try {
    await act(async () => root.render(createElement(MemoryRouter, null, createElement(ProductStandardPage))));
    await wait(60);
    await click(document.querySelector('input[value="air_pull_cord"]')!);
    await wait(60);
    const before = reads;
    for (const [label, term, count] of [['测试标准', '0.7–0.9', 4], ['弹簧', 'abc', 1]] as const) {
      const header = [...document.querySelectorAll('th')].find(th => th.textContent?.includes(label))!;
      const trigger = header.querySelector('.ant-table-filter-trigger')!;
      await click(trigger); await wait(40);
      await setInput(document.querySelector<HTMLInputElement>(`input[placeholder="筛选${label}"]`)!, term);
      await wait(250);
      assert.equal(rows().length, count);
      await click(trigger);
    }
    assert.ok(rows()[0].includes('SN-54'));
    await click([...document.querySelectorAll('button')].find(button => button.textContent?.includes('重置筛选'))!);
    await wait(40);
    assert.equal(rows().length, 55);
    assert.equal(reads, before);
  } finally {
    await act(() => root.unmount());
    api.get = originalGet;
    clearStandardQueryCache();
  }
});

test('missing drawings link opens the actionable list immediately',async()=>{
  const { StandardMissingDrawings }=await import('../src/components/standard/StandardMissingDrawings.tsx');
  const original=api.get;
  const div=document.createElement('div');
  document.body.appendChild(div);
  const root=createRoot(div);
  try {
    api.get=(async()=>({data:{total:1,rows:[{serialNo:'SP-DRAW-01',id:'draw1',model:'M',categoryName:'测试'}]}})) as typeof api.get;
    await act(async()=>root.render(createElement(MemoryRouter,{initialEntries:['/product-standards?missingDrawings=1']},
      createElement(StandardMissingDrawings,{ready:true,refreshKey:0}))));
    assert.match(document.body.textContent!,/SP-DRAW-01/);
  } finally {
    api.get=original;
    await act(async()=>root.unmount());
    div.remove();
  }
});
