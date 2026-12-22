import { applyWinterPeriod, standardWinterPeriod, defaultWinterPeriod, isWinterDate, splitWinterPeriod } from '../src/lib/standardWinterPeriod.ts';
import { compactStandardTorque, standardTorqueError, inputTorque, storedTorque } from '../server/shared/standard-torque.ts';
import { withEmptyPendingOverview } from './standard-pending-fixture.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './standard-frontend-dom.ts';
import { act, createElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { api } from '../src/lib/api.ts';
import { clearStandardQueryCache } from '../src/lib/standardQueryCache.ts';
import { StandardFormModal } from '../src/components/standard/StandardFormModal.tsx';
import { StandardDetailDrawer } from '../src/components/standard/StandardDetailDrawer.tsx';
import { StandardHistoryDrawer } from '../src/components/standard/StandardHistoryDrawer.tsx';
import { SeasonalTestStandard } from '../src/components/standard/SeasonalTestStandard.tsx';
import { StandardTestHistory } from '../src/components/standard/StandardTestHistory.tsx';
import { ProductStandardPage } from '../src/pages/ProductStandardPage.tsx';
import type { StandardCategory, StandardDetail, StandardVersion } from '../src/types/standard.ts';
const { createRoot } = await import('react-dom/client');
Object.assign(globalThis, { HTMLBodyElement: window.HTMLBodyElement });
const categories: StandardCategory[] = [{ key: 'gear_damper', name: '齿轮阻尼器', fields: [
  { key: 'test_standard', label: '测试标准' },
] }];
const version: StandardVersion = {
  id: 'v2', revision: 2, versionNo: 2, serialNo: 'SP0006-C', categoryKey: 'gear_damper', categoryName: '齿轮阻尼器',
  customer: '客户', model: 'RD', customerPartNo: '2010.0431.0805', vehicleModel: '', standardType: 'formal', status: 'published',
  fields: { test_standard: '120-160', winter_test_standard: '100-140' },
  assignedReviewerId: '', assignedReviewerName: '', createdById: '', updatedById: '', submittedById: '', submittedBy: '',
  submittedAt: '', reviewedById: '', reviewComment: '', createdBy: 'Mike', createdAt: '', updatedAt: '', updatedBy: '', reviewedBy: '', reviewedAt: '', publishedAt: '',
};
const detail: StandardDetail = { id: 's1', serialNo: 'SP0006-C', categoryKey: 'gear_damper', categoryName: '齿轮阻尼器', standardType: 'formal', versions: [version], changes: [] };
const wait = (ms = 30) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
const click = (element: Element) => act(async () => { element.dispatchEvent(new window.MouseEvent('click', { bubbles: true })); });
const findText = (selector: string, text: string) => [...document.querySelectorAll(selector)].find(node => node.textContent?.includes(text));
const setText = (input: HTMLTextAreaElement, value: string) => act(() => {
  Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
});

test('main table keeps both seasons in one column and does not prefetch history', async () => {
  clearStandardQueryCache();
  const originalGet = api.get;
  const requests: string[] = [];
  api.get = withEmptyPendingOverview((async (url: string) => {
    requests.push(url);
    return url.endsWith('categories') ? { ok: true, data: categories } : {
      ok: true, data: [{ ...version, id: 's1', hasPending: false }], total: 1, version: 'r1', page: 1, pageSize: null,
    };
  }) as typeof api.get);
  const root = createRoot(document.getElementById('root')!);
  try {
    await act(async () => root.render(createElement(MemoryRouter, null, createElement(ProductStandardPage))));
    await wait(60);
    const row = document.querySelector('.ant-table-row')!;
    const cell = [...row.querySelectorAll('td')].find(node => node.textContent?.includes('120–160'))!;
    assert.match(cell.textContent!, /^120–160/);
    assert.match(cell.textContent!, /冬季.*100–140/);
    assert.equal(cell.querySelector('[aria-label="夏季"]'), null);
    assert.equal(cell.textContent?.includes('夏季'), false);
    assert.ok(cell.querySelector('[aria-label="冬季"] svg'));
    assert.equal([...document.querySelectorAll('th')].some(node => node.textContent?.includes('冬季')), false);
    assert.equal(requests.some(url => url.includes('/history')), false);
  } finally { await act(() => root.unmount()); api.get = originalGet; clearStandardQueryCache(); }
});

test('form defaults to summer and supports copying and clearing optional winter without changing summer', async () => {
  const originalPost = api.post;
  const saved: { fields: Record<string, string> }[] = [];
  api.post = (async (_url: string, payload: { fields: Record<string, string> }) => { saved.push(payload); return { ok: true, data: detail }; }) as typeof api.post;
  const root = createRoot(document.getElementById('root')!);
  try {
    await act(async () => root.render(createElement(StandardFormModal, { open: true, categories, initial: null, copySource: detail, onClose() {}, onSaved() {} })));
    const summerLabel = findText('label', '夏季／常规测试标准');
    const winterLabel = findText('label', '冬季测试标准（选填）');
    assert.ok(summerLabel, 'summer must remain the ordinary default input');
    assert.ok(winterLabel, 'winter is optional without a season selector');
    const winter = document.getElementById(winterLabel.getAttribute('for')!) as HTMLTextAreaElement;
    assert.equal(winter.value, '100-140');
    assert.equal(winter.closest('.ant-form-item')!.querySelector('.ant-select'), null);
    assert.ok(findText('.ant-form-item-extra', '下限在前'));
    await setText(winter, '');
    await click(findText('button', '保存')!); await wait(60);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].fields.test_standard, '120-160');
    assert.equal(saved[0].fields.winter_test_standard, '');
  } finally { await act(() => root.unmount()); api.post = originalPost; }
});

test('detail keeps current specifications without change or source comment panels', async () => {
  const originalGet = api.get;
  const requests: string[] = [];
  api.get = withEmptyPendingOverview((async (url: string) => {
    requests.push(url);
    return url.endsWith('reviewers') || url.endsWith('retirement-requests') ? { ok: true, data: [] } : { ok: true, data: detail };
  }) as typeof api.get);
  const root = createRoot(document.getElementById('root')!);
  try {
    await act(async () => root.render(createElement(StandardDetailDrawer, { open: true, standardId: 's1', categories, canEdit: false, canReview: false, onClose() {}, onChanged() {}, onEdit() {} })));
    await wait();
    assert.match(document.body.textContent!, /冬季.*100-140/);
    assert.equal(Boolean(findText('.ant-collapse-header', '测试标准变更')), false);
    assert.equal(Boolean(findText('.ant-collapse-header', '测试标准原始批注')), false);
    assert.equal(requests.some(url => url.includes('/history')), false);
  } finally { await act(() => root.unmount()); api.get = originalGet; }
});

test('historical versions combine seasons once and never borrow winter from the current version', async () => {
  clearStandardQueryCache();
  const originalGet = api.get;
  api.get = withEmptyPendingOverview((async (url: string) => {
    if (url.endsWith('categories')) return { ok: true, data: categories };
    if (!url.includes('/history')) return { ok: true, data: detail };
    const params = new URL(url, 'http://localhost').searchParams;
    return { page: 1, pageSize: 20, total: params.get('section') === 'versions' ? 2 : 0, data: params.get('section') === 'versions'
      ? [version, { ...version, id: 'v1', versionNo: 1, fields: { test_standard: '110-150' } }] : [] };
  }) as typeof api.get);
  const root = createRoot(document.getElementById('root')!);
  try {
    await act(async () => root.render(createElement(StandardHistoryDrawer, { open: true, standardId: 's1', onClose() {} })));
    await wait();
    assert.equal(document.querySelector('.ant-drawer-title')?.textContent, '变更历史');
    await click(findText('.ant-collapse-header', '查看 V2 完整参数')!);
    await click(findText('.ant-collapse-header', '查看 V1 完整参数')!);
    const panels = [...document.querySelectorAll('.ant-collapse-panel')];
    const current = panels.find(node => node.textContent?.includes('120-160'))!;
    const historical = panels.find(node => node.textContent?.includes('110-150'))!;
    assert.match(current.textContent!, /120-160.*冬季.*100-140/);
    assert.equal(current.querySelectorAll('[aria-label="冬季"]').length, 1);
    assert.match(historical.textContent!, /110-150/);
    assert.equal(historical.textContent?.includes('夏季'), false);
    assert.equal(historical.textContent?.includes('冬季'), false);
  } finally { await act(() => root.unmount()); api.get = originalGet; clearStandardQueryCache(); }
});

test('cord standards separate the winter period without changing other views', async () => {
  const host = document.getElementById('root')!;
  const root = createRoot(host);
  const data = { summer: '0.9–1.1', winter: '0.7–0.9(时效11月1日-3月15日）' };
  try {
    await act(() => root.render(createElement(SeasonalTestStandard, { ...data, separatePeriod: true })));
    assert.deepEqual(Array.from(host.firstElementChild!.children, el => el.textContent),
      ['0.9–1.1', '冬季 0.7–0.9', '11月1日—3月15日']);
    await act(() => root.render(createElement(SeasonalTestStandard, data)));
    assert.equal(host.firstElementChild?.lastElementChild?.textContent, '冬季 ' + data.winter);
  } finally { await act(() => root.unmount()); }
});

test('season display preserves missing summer, hides empty winter and never invents a winter requirement', async () => {
  const root = createRoot(document.getElementById('root')!);
  try {
    await act(() => root.render(createElement(SeasonalTestStandard, { summer: '', winter: '100-140' })));
    assert.match(document.getElementById('root')!.textContent!, /^—冬季 100-140/);
    await act(() => root.render(createElement(SeasonalTestStandard, { summer: '120-160', winter: '  ' })));
    assert.equal(document.getElementById('root')!.textContent, '120-160');
    assert.equal(document.querySelector('[aria-label="冬季"]'), null);
  } finally { await act(() => root.unmount()); }
});

test('switching a copied product to a category without seasonal tests drops the copied test fields', async () => {
  const originalPost = api.post;
  const saved: { fields: Record<string, string> }[] = [];
  api.post = (async (_url: string, payload: { fields: Record<string, string> }) => { saved.push(payload); return { ok: true, data: detail }; }) as typeof api.post;
  const root = createRoot(document.getElementById('root')!);
  try {
    await act(async () => root.render(createElement(StandardFormModal, { open: true, categories: [...categories,
      { key: 'dedicated', name: '专用测试', fields: [{ key: 'dedicated_test', label: '专用测试参数' }] }], initial: null, copySource: detail, onClose() {}, onSaved() {} })));
    await act(async () => document.querySelector('.ant-select [role="combobox"]')!.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true })));
    await click(findText('.ant-select-item-option', '专用测试')!);
    assert.equal(findText('label', '冬季'), undefined);
    await click(findText('button', '保存')!); await wait(60);
    assert.equal(saved.length, 1);
    assert.equal(Object.hasOwn(saved[0].fields, 'test_standard'), false);
    assert.equal(Object.hasOwn(saved[0].fields, 'winter_test_standard'), false);
  } finally { await act(() => root.unmount()); api.post = originalPost; }
});

test('test history retries visible errors, cancels old product requests and keeps source pagination independent', async () => {
  const originalGet = api.get;
  const pending: { url: string; signal?: AbortSignal | null; resolve: (value: unknown) => void; reject: (reason: Error) => void }[] = [];
  api.get = withEmptyPendingOverview((<T>(url: string, options?: RequestInit) => new Promise<T>((resolve, reject) => pending.push({ url, signal: options?.signal, resolve: resolve as (value: unknown) => void, reject }))) as typeof api.get);
  const root = createRoot(document.getElementById('root')!);
  const render = (standardId: string) => act(async () => root.render(createElement(StandardTestHistory, { standardId })));
  try {
    await render('s1');
    assert.equal(pending.length, 0);
    await click(findText('.ant-collapse-header', '测试标准变更')!);
    assert.equal(pending.length, 1);
    await act(async () => pending[0].reject(new Error('历史暂不可用')));
    assert.match(document.getElementById('root')!.querySelector('[role="alert"]')!.textContent!, /历史暂不可用/);
    await click(findText('.ant-collapse-header', '测试标准变更')!);
    await click(findText('.ant-collapse-header', '测试标准变更')!);
    assert.equal(pending.length, 2, 'reopening the section retries the failed request');
    await render('s2');
    assert.equal(pending[1].signal?.aborted, true);
    assert.equal(document.getElementById('root')!.querySelector('[role="alert"]')?.outerHTML ?? null, null);
    await click(findText('.ant-collapse-header', '测试标准原始批注')!);
    assert.match(pending[2].url, /\/s2\/history\?/);
    await act(async () => pending[2].resolve({ page: 1, pageSize: 10, total: 11, data: [{ id: 'c', sourceCell: 'F487', text: '原文第一页' }] }));
    await click(document.querySelector('.ant-pagination-next button')!);
    const query = new URL(pending[3].url, 'http://localhost').searchParams;
    assert.equal(query.get('section'), 'comments');
    assert.equal(query.get('fieldKey'), 'test_standard');
    assert.equal(query.get('page'), '2');
    assert.equal(query.get('pageSize'), '10');
    await act(async () => pending[3].resolve({ page: 2, pageSize: 10, total: 11, data: [{ id: 'd', sourceCell: 'F488', text: '原文第二页' }] }));
    await act(async () => pending[1].resolve({ page: 1, pageSize: 20, total: 1, data: [{ id: 'stale', description: '旧产品数据' }] }));
    assert.match(document.body.textContent!, /原文第二页/);
    assert.equal(document.body.textContent?.includes('旧产品数据'), false);
    await click(findText('.ant-collapse-header', '测试标准变更')!);
    assert.equal(new URL(pending[4].url, 'http://localhost').searchParams.get('page'), '1');
    await act(async () => pending[4].resolve({ page: 1, pageSize: 20, total: 0, data: [] }));
    assert.match(document.body.textContent!, /无测试标准变更/);
  } finally { await act(() => root.unmount()); api.get = originalGet; }
});


test('change history retains all fields and lazily loads original Excel comments', async () => {
  clearStandardQueryCache();
  const originalGet = api.get;
  const requests: string[] = [];
  api.get = withEmptyPendingOverview((async (url: string) => {
    requests.push(url);
    if (url.endsWith('categories')) return { data: categories };
    if (!url.includes('/history')) return { data: detail };
    const query = new URL(url, 'http://localhost').searchParams;
    assert.equal(query.has('fieldKey'), false, 'history must include every field');
    const section = query.get('section');
    const data = section === 'versions' ? [version] : section === 'changes'
      ? [{ id: 'change', fieldKey: 'gear_spec', fieldLabel: '齿轮规格', description: '齿轮调整完整记录', changedAt: '', author: '工程' }]
      : [{ id: 'original', sourceCell: 'F487', fieldLabel: '测试标准', author: '原作者', text: '冬季原始批注完整保留' }];
    return { data, total: data.length, page: 1, pageSize: Number(query.get('pageSize')) };
  }) as typeof api.get);
  const root = createRoot(document.getElementById('root')!);
  try {
    await act(async () => root.render(createElement(StandardHistoryDrawer, { open: true, standardId: 's1', onClose() {} })));
    await wait();
    assert.equal(document.querySelector('.ant-drawer-title')?.textContent, '变更历史');
    assert.match(document.body.textContent!, /齿轮调整完整记录/);
    assert.equal(requests.some(url => url.includes('section=comments')), false);
    await click(findText('.ant-collapse-header', 'Excel 原始批注')!); await wait();
    assert.match(document.body.textContent!, /F487/);
    assert.match(document.body.textContent!, /冬季原始批注完整保留/);
  } finally { await act(() => root.unmount()); api.get = originalGet; clearStandardQueryCache(); }
});

test('compact torque strips only the matching unit and keeps special requirements', () => {
  assert.equal(inputTorque('15gf.cm±10%', 'gf·cm'), '15±10%');
  assert.equal(inputTorque('15kgf.cm±10%', 'gf·cm'), '15kgf.cm±10%');
  const directions = '顺时针：15±10%\n逆时针：20-25';
  assert.equal(inputTorque(storedTorque(directions, 'gf·cm'), 'gf·cm'), directions);
  assert.equal(compactStandardTorque('1.0kgf.cm-1.2kgf.cm（时效11月1日-3月15日）','kgf·cm'), '1.0–1.2（时效11月1日-3月15日）');
  assert.ok(standardTorqueError('顺时针：20-10'));
  assert.ok(standardTorqueError('顺时针：15±10% 逆时针：20-25'));
  assert.equal(compactStandardTorque('15gf.cm±10%', 'gf·cm'), '15±10%');
  assert.equal(compactStandardTorque('35gf.cm-45gf.cm', 'gf·cm'), '35–45');
  assert.equal(compactStandardTorque('1.5 kgf·cm', 'gf·cm'), '1.5 kgf·cm');
  assert.equal(compactStandardTorque('顺时针 2，逆时针 3', 'gf·cm'), '顺时针 2\n逆时针 3');
  for (const value of ['45-35', '1±', '10gf.cm gf.cm', '35gf.cm-45kgf.cm', '1.2.3']) assert.ok(standardTorqueError(value), value);
  for (const value of ['', '15±10% gf·cm', '1.2±0.03', '35–45 kgf·cm', '顺时针 2\n逆时针 3', '8N±1', '5-7N']) assert.equal(standardTorqueError(value), undefined);
});

test('cord winter switch restores both fields and removes only seasonal values when saved off', async () => {
  const category = { key: 'air_pull_cord', name: '空气拉绳阻尼器', fields: [
    { key: 'test_standard', label: '测试标准' }, { key: 'spring', label: '弹簧' },
    { key: 'winter_spring', label: '冬季弹簧' }, { key: 'pull_cord', label: '拉绳' },
  ] };
  const source = { ...detail, categoryKey: category.key, versions: [{ ...version, categoryKey: category.key,
    fields: { ...version.fields, spring: '23圈', winter_spring: '24圈', pull_cord: '183MM' } }] };
  const root = createRoot(document.getElementById('root')!);
  const originalPost = api.post;
  const saved: StandardVersion[] = [];
  api.post = (async (_url: string, payload: StandardVersion) => { saved.push(payload); return { ok: true, data: source }; }) as typeof api.post;
  try {
    await act(async () => root.render(createElement(StandardFormModal, { open: true, categories: [category], initial: null,
      copySource: source, onClose() {}, onSaved() {} })));
    const toggle = document.querySelector('[aria-label="有冬季标准"]')!;
    assert.equal(toggle.getAttribute('aria-checked'), 'true');
    assert.ok(findText('label', '冬季测试标准'));
    assert.ok(findText('label', '冬季弹簧'));
    await click(toggle);
    assert(!findText('label', '冬季测试标准'));
    assert(!findText('label', '冬季弹簧'));
    await click(toggle);
    assert.equal((document.querySelector('#fields_winter_spring') as HTMLTextAreaElement).value, '24圈');
    await click(toggle);
    await click(findText('button', '保存')!); await wait(60);
    assert.deepEqual(saved[0].fields, { test_standard: '120-160', spring: '23圈', pull_cord: '183MM' });
  } finally { await act(() => root.unmount()); api.post = originalPost; }
});

test('winter follows Shanghai midnight, inclusive boundaries and both kinds of annual ranges', () => {
  for (const [date, expected] of [
    ['2026-10-31T15:59:59Z', false], ['2026-10-31T16:00:00Z', true],
    ['2027-03-15T15:59:59Z', true], ['2027-03-15T16:00:00Z', false],
  ] as const) assert.equal(isWinterDate(defaultWinterPeriod, Date.parse(date)), expected);
  assert.ok(isWinterDate(['01-01', '03-15'], Date.parse('2027-02-01')));
  assert.equal(splitWinterPeriod('1（时效2月30日-3月15日）').dates, undefined);
  const fields = { winter_spring: '24圈' };
  applyWinterPeriod(fields, defaultWinterPeriod, {});
  assert.deepEqual(standardWinterPeriod(fields), defaultWinterPeriod);
});

test('cord winter picker defaults on enable, reads old dates and clears without losing the test', async () => {
  const category = { ...categories[0], key: 'air_pull_cord' };
  const source = { ...detail, categoryKey: category.key, versions: [{ ...version, categoryKey: category.key,
    fields: { test_standard: '1-2' } }] };
  const root = createRoot(document.getElementById('root')!);
  const originalPost = api.post;
  const saved: StandardVersion[] = [];
  api.post = (async (_url: string, payload: StandardVersion) => { saved.push(payload); return { ok: true, data: source }; }) as typeof api.post;
  const dateValues = () => Array.from(document.querySelectorAll<HTMLInputElement>('.ant-picker input'), input => input.value);
  try {
    await act(async () => root.render(createElement(StandardFormModal, { open: true, categories: [category], initial: null,
      copySource: source, onClose() {}, onSaved() {} })));
    await click(document.querySelector('[aria-label="有冬季标准"]')!);
    assert.deepEqual(dateValues(), ['11月01日', '03月15日']);
    const input = document.querySelector('#fields_winter_test_standard') as HTMLTextAreaElement;
    await setText(input, '0.7-0.9（时效12月1日-2月28日）');
    assert.equal(input.value, '0.7-0.9');
    assert.deepEqual(dateValues(), ['12月01日', '02月28日']);
    await click(findText('button', '清空')!);
    assert.deepEqual(dateValues(), ['', '']);
    await click(findText('button', '保存')!); await wait(60);
    assert.equal(saved[0].fields.winter_test_standard, '0.7-0.9 kgf·cm');
  } finally { await act(() => root.unmount()); api.post = originalPost; }
});

test('cord copy keeps the old date suffix and highlights the same season for spring and test', async () => {
  const category = { ...categories[0], key: 'air_pull_cord', fields: [
    ...categories[0].fields, { key: 'winter_spring', label: '冬季弹簧' }] };
  const fields = { test_standard: '1-2', winter_test_standard: '0.7-0.9 kgf·cm(时效12月1日-2月28日）', winter_spring: '24圈' };
  const source = { ...detail, categoryKey: category.key, versions: [{ ...version, categoryKey: category.key, fields }] };
  const root = createRoot(document.getElementById('root')!);
  const originalPost = api.post;
  const saved: StandardVersion[] = [];
  api.post = (async (_url: string, payload: StandardVersion) => { saved.push(payload); return { ok: true, data: source }; }) as typeof api.post;
  try {
    await act(async () => root.render(createElement(StandardFormModal, { open: true, categories: [category], initial: null,
      copySource: source, onClose() {}, onSaved() {} })));
    assert.equal((document.querySelector('#fields_winter_test_standard') as HTMLTextAreaElement).value, '0.7-0.9');
    assert.deepEqual(Array.from(document.querySelectorAll<HTMLInputElement>('.ant-picker input'), el => el.value), ['12月01日', '02月28日']);
    await click(findText('button', '保存')!); await wait(60);
    assert.deepEqual(saved[0].fields, fields);
    const dates = standardWinterPeriod(fields)!;
    await act(() => root.render(createElement('div', null,
      createElement(SeasonalTestStandard, { separatePeriod: true, summer: fields.test_standard, winter: fields.winter_test_standard }),
      createElement(SeasonalTestStandard, { separatePeriod: true, summer: '23圈', winter: fields.winter_spring, dates }))));
    const highlighted = Array.from(document.querySelectorAll('[data-active="true"]'), el => el.textContent);
    assert.deepEqual(highlighted, isWinterDate(dates) ? ['冬季 0.7-0.9 kgf·cm', '冬季 24圈'] : ['1-2', '23圈']);
  } finally { await act(() => root.unmount()); api.post = originalPost; }
});

test('rack SP0006-C restores winter dates and saves a changed period without rewriting the range', async () => {
  const category = { ...categories[0], key: 'rack_damper', name: '齿条阻尼器' };
  const fields = { test_standard: '120gf.cm-160gf.cm', winter_test_standard: '100-140（时效11月1日-3月15日）' };
  const source = { ...detail, categoryKey: category.key, versions: [{ ...version, categoryKey: category.key, fields }] };
  const root = createRoot(document.getElementById('root')!);
  const originalPost = api.post;
  const saved: StandardVersion[] = [];
  api.post = (async (_url: string, payload: StandardVersion) => { saved.push(payload); return { ok: true, data: source }; }) as typeof api.post;
  try {
    await act(async () => root.render(createElement(StandardFormModal, { open: true, categories: [category], initial: null,
      copySource: source, onClose() {}, onSaved() {} })));
    const winter = document.querySelector('#fields_winter_test_standard') as HTMLTextAreaElement;
    assert.equal(winter.value, '100-140');
    assert.equal(document.querySelector('#fields_winter_spring'), null);
    assert.deepEqual(Array.from(document.querySelectorAll<HTMLInputElement>('.ant-picker input'), el => el.value), ['11月01日', '03月15日']);
    await setText(winter, '100-140（时效12月1日-2月28日）');
    await click(findText('button', '保存')!); await wait(60);
    assert.deepEqual(saved[0].fields, { ...fields, winter_test_standard: '100-140（时效12月1日-2月28日）' });
  } finally { await act(() => root.unmount()); api.post = originalPost; }
});

test('invalid or repeated seasonal text cannot acquire an extra default period', () => {
  const suffix = '（时效11月1日-3月15日）';
  for (const bad of ['（时效2月30日-3月15日）','（时效11.1-3.15）', suffix + suffix]) {
    const value = '100-140' + bad;
    const fields = { winter_test_standard: value };
    assert.match(standardTorqueError(value) ?? '', /时效/);
    applyWinterPeriod(fields, defaultWinterPeriod, {});
    assert.equal(fields.winter_test_standard, value);
  }
  const valid = { winter_test_standard: '100-140' + suffix };
  applyWinterPeriod(valid, defaultWinterPeriod, {});
  assert.equal(valid.winter_test_standard, '100-140' + suffix);
  assert.equal(standardTorqueError('100-140（时效2月29日-3月15日）'), undefined);
});
