import { test } from 'node:test';
import assert from 'node:assert/strict';
import './standard-frontend-dom.ts';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from 'antd';
import { InventoryCountDetail } from '../src/components/inventoryCount/InventoryCountDetail.tsx';
import { canAccessNavigationItem, getNavigationItem, NAVIGATION_GROUPS } from '../src/lib/navigation.ts';
import { STOCK_PATH, STOCK_PERMISSION, INVENTORY_COUNT_PATH, INVENTORY_COUNT_PERMISSION } from '../server/shared/inventory-count-access.ts';
import type { InventoryCountTask } from '../src/types/inventoryCount.ts';

test('signed-in users see the inventory-count menu only with permission or as admin', () => {
  const query = getNavigationItem(STOCK_PATH)!;
  const item = getNavigationItem(INVENTORY_COUNT_PATH)!;
  assert.equal(NAVIGATION_GROUPS.find(group => group.key === item.group)?.title, '生管部');
  const user = { id: 'user', name: '胡锡兰', username: 'user', role: 'user' as const, status: 'active' as const, permissions: [] };
  assert.equal(query.group, item.group);
  assert.equal(canAccessNavigationItem(query, { ...user, permissions: [INVENTORY_COUNT_PERMISSION] }), false);
  assert.equal(canAccessNavigationItem(query, { ...user, permissions: [STOCK_PERMISSION] }), true);
  assert.equal(canAccessNavigationItem(query, { ...user, role: 'admin' }), true);
  assert.equal(canAccessNavigationItem(item, { ...user, permissions: [STOCK_PERMISSION] }), false);
  assert.equal(canAccessNavigationItem(item, user), false);
  assert.equal(canAccessNavigationItem(item, { ...user, permissions: [INVENTORY_COUNT_PERMISSION] }), true);
  assert.equal(canAccessNavigationItem(item, { ...user, role: 'admin' }), true);
});

test('draft stays blind, comparison shows stock without locations, and analysis uses the chosen defaults', async () => {
  const root = createRoot(document.getElementById('root')!);
  const task: InventoryCountTask = {
    month: '2026-12', dueOn: '2026-12-31', createdAt: '2026-12-24T01:00:00.000Z',
    assigneeName: '胡锡兰', assigneeId: 'owner', state: 'counting', version: 1, history: [],
    matched: 0, shortage: 0, surplus: 0, items: [{
      id: 'F0', materialId: 'F0', code: 'F0', name: '成品', group: 'finished', specification: '20 mm',
      unit: '个', warehouse: { id: 'F', name: '成品仓' }, locations: ['库位一'], counted: 0,
    }],
  };
  const render = (data: InventoryCountTask, userId: string) => createElement(App, null,
    createElement(InventoryCountDetail, { key: data.state, task: data, userId, onUpdate: () => {} }));
  try {
    await act(async () => root.render(render(task, 'owner')));
    assert.equal(document.querySelector<HTMLInputElement>('input[aria-label="F0 实盘数量"]')?.value, '0');
    assert.ok(![...document.querySelectorAll('th')].some(cell => cell.textContent === '金蝶实存'));
    assert.doesNotMatch(document.body.textContent ?? '', /库位一/);
    assert.ok([...document.querySelectorAll('button')].some(button => button.textContent === '提交并对账' && !button.disabled));
    const analyzed: InventoryCountTask = { ...task, state: 'analysis', shortage: 1, bookAt: task.createdAt,
      items: [{ ...task.items[0], book: 5, difference: -5, tolerance: 0 }],
    };
    await act(async () => root.render(render(analyzed, 'admin')));
    assert.ok([...document.querySelectorAll('th')].some(cell => cell.textContent === '金蝶实存'));
    assert.ok(![...document.querySelectorAll('th')].some(cell => cell.textContent === '库位'));
    assert.match(document.body.textContent ?? '', /超差盘亏 1/);
    assert.equal(document.querySelector('input[aria-label="F0 差异原因"]'), null);
    await act(async () => root.render(render(analyzed, 'owner')));
    const text = document.body.textContent ?? '';
    assert.match(text, /库位或批次记录不一致/);
    assert.match(text, /按公司库存调整流程处理/);
    const picker = document.querySelector<HTMLInputElement>('[aria-label="F0 差异原因"]')!;
    await act(async () => {
      picker.closest('.ant-select')!.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
      picker.focus();
    });
    const options = document.getElementById(picker.getAttribute('aria-controls') ?? '')?.closest('.ant-select-dropdown');
    const other = [...(options?.querySelectorAll<HTMLElement>('.ant-select-item-option') ?? [])].find(item => item.textContent === '其他');
    assert.ok(other);
    await act(async () => other.click());
    assert.ok(document.querySelector('input[aria-label="F0 自填差异原因"]'));
    const save = [...document.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '保存分析并结案');
    assert.equal(save?.disabled, true);
  } finally { await act(async () => root.unmount()); }
});

test('Ant Design month filter sends a month string and supports clearing it', async () => {
  const { MemoryRouter } = await import('react-router-dom');
  const { InventoryCountPage } = await import('../src/pages/InventoryCountPage.tsx');
  const { api } = await import('../src/lib/api.ts');
  const get = api.get;
  const queries: URLSearchParams[] = [];
  api.get = (async (url: string) => {
    queries.push(new URLSearchParams(url.split('?')[1]));
    return { data: { total: 0, rows: [] } };
  }) as typeof api.get;
  const root = createRoot(document.getElementById('root')!);
  try {
    await act(async () => root.render(createElement(MemoryRouter, null, createElement(InventoryCountPage))));
    assert.match(document.body.textContent ?? '', /超过 1,0005% 向下取整/);
    const tutorial = [...document.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '使用教程');
    assert.ok(tutorial);
    await act(async () => tutorial.click());
    const dialog = document.querySelector('[role="dialog"]');
    assert.match(dialog?.textContent ?? '', /保存草稿/);
    assert.match(dialog?.textContent ?? '', /超差并结案/);
    await act(async () => dialog?.querySelector<HTMLButtonElement>('.ant-modal-close')?.click());
    const input = document.querySelector<HTMLInputElement>('input[aria-label="盘点月份"]')!;
    assert.equal(input.type, 'text');
    await act(async () => input.click());
    const cell = document.querySelector<HTMLTableCellElement>('.ant-picker-month-panel td[title]');
    assert.ok(cell);
    await act(async () => cell.click());
    assert.match(input.value, /^\d{4}-\d{2}$/);
    assert.equal(queries.at(-1)?.get('month'), input.value);
    const clear = input.closest('.ant-picker')?.querySelector<HTMLElement>('.ant-picker-clear');
    assert.ok(clear);
    await act(async () => clear.click());
    assert.equal(queries.at(-1)?.get('month'), '');
  } finally {
    await act(async () => root.unmount());
    api.get = get;
  }
});

test('automation trend keeps Shanghai seconds and waits for Query', async () => {
  const { AutomationTrendView } = await import('../src/components/production/AutomationTrendView.tsx');
  const { api } = await import('../src/lib/api.ts');
  const get = api.get;
  const calls: URLSearchParams[] = [];
  api.get = ((url: string) => {
    calls.push(new URLSearchParams(url.split('?')[1]));
    return new Promise(() => {});
  }) as typeof api.get;
  const root = createRoot(document.getElementById('root')!);
  try {
    await act(async () => root.render(createElement(AutomationTrendView, { deviceId: 'fixture' })));
    const from = document.querySelector<HTMLInputElement>('#automation-trend-from')!;
    const to = document.querySelector<HTMLInputElement>('#automation-trend-to')!;
    function change(field: HTMLInputElement, value: string) {
      return act(async () => {
        field.focus();
        Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(field, value);
        field.dispatchEvent(new window.Event('input', { bubbles: true }));
        field.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        field.blur();
      });
    }
    const go = () => act(async () => document.querySelector<HTMLButtonElement>('button[type=submit]')!.click());
    await change(from, '2026-12-07 23:59:17');
    await change(to, '2026-12-08 00:10:29');
    assert.equal(calls.length, 1);
    await go();
    assert.equal(calls.at(-1)?.get('from'), String(Date.parse('2026-12-07T23:59:17+08:00')));
    assert.equal(calls.at(-1)?.get('to'), String(Date.parse('2026-12-08T00:10:29+08:00')));
    await change(to, '2026-12-15 23:59:18');
    const count = calls.length;
    await go();
    assert.equal(calls.length, count);
    assert.match(document.body.textContent ?? '', /跨度不超过 7 天/);
  } finally {
    await act(async () => root.unmount());
    api.get = get;
  }
});

test('assembly Ant Design controls round-trip clock time and both order calendar dates without UTC drift', async () => {
  const { MemoryRouter } = await import('react-router-dom');
  const { AssemblySchedulingPage } = await import('../src/pages/AssemblySchedulingPage.tsx');
  const { api } = await import('../src/lib/api.ts');
  const get = api.get, put = api.put;
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const order = { id: 'fixture', customer: '测试客户', code: 'TEST', product: '测试产品', qty: 20, unit: '个' };
  const status = { canEdit: true, canConfigure: true, revision: 1, lines: [], warehouses: [], sync: { running: false },
    settings: { draftTime: '08:35', prepDays: 0, capacities: [], warehouseIds: [], overrides: {
      fixture: { ready: true, urgent: false, batches: [{ date: '2026-12-31', qty: 10 }],
        expected: [{ date: '2027-01-01', qty: 10, reportId: 1 }] },
    } },
  };
  const saved: Record<string, unknown> = {};
  api.get = (async (url: string) => {
    if (url === '/api/assembly-scheduling') return status;
    if (url.endsWith('/products')) return [];
    if (url.includes('/scheduled?')) return null;
    return { rows: [{ key: 'test', order, demand: 20, due: date, planned: 0, stock: 20 }], versions: [], progress: [] };
  }) as typeof api.get;
  api.put = (async (url: string, body: unknown) => { saved[url] = body; }) as typeof api.put;
  const root = createRoot(document.getElementById('root')!);
  const click = (text: string) => act(async () =>
    [...document.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.trim() === text)!.click());
  try {
    await act(async () => root.render(createElement(MemoryRouter, null, createElement(AssemblySchedulingPage))));
    await click('产能设置');
    const time = document.querySelector<HTMLInputElement>('input#draftTime')!;
    assert.equal(time.type, 'text');
    assert.equal(time.value, '08:35');
    await click('保存设置');
    assert.equal((saved['/api/assembly-scheduling/settings'] as { settings?: { draftTime: string } })?.settings?.draftTime, '08:35');
    await click('排单设置');
    const batch = document.querySelector<HTMLInputElement>('#batches_0_date')!;
    const expected = document.querySelector<HTMLInputElement>('#expected_0_date')!;
    assert.equal(batch.value, '2026-12-31');
    assert.equal(expected.value, '2027-01-01');
    await click('添加分批出货');
    assert.ok(document.querySelector('#batches_1_date'));
    const remove = document.querySelector('#batches_1_date')?.closest('.configRow')?.querySelector<HTMLButtonElement>('button');
    assert.ok(remove);
    await act(async () => remove.click());
    assert.equal(document.querySelector('#batches_1_date'), null);
    await click('保存需求');
    const payload = (saved['/api/assembly-scheduling/override'] as { value: { batches: { date: string }[]; expected: { date: string }[] } }).value;
    assert.equal(payload.batches[0].date, '2026-12-31');
    assert.equal(payload.expected[0].date, '2027-01-01');
  } finally {
    await act(async () => root.unmount());
    api.get = get;
    api.put = put;
  }
});
