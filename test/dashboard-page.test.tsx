import assert from 'node:assert/strict';
import { test } from 'node:test';
import './standard-frontend-dom.ts';
import { act, StrictMode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { Dashboard } from '../src/pages/Dashboard.tsx';
import { useAuthStore } from '../src/lib/authStore.ts';
import type { User } from '../src/types/auth.ts';

const { createRoot } = await import('react-dom/client');

const admin: User = { id: 'admin', username: 'admin', name: 'Admin', role: 'admin', status: 'active', permissions: [] };
const limited: User = { ...admin, id: 'employee', username: 'employee', role: 'user' };

test('loads once, shows shortcuts and engineering details, and clears statistics on account switch', async t => {
  const rootElement = document.getElementById('root')!;
  const root = createRoot(rootElement);
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.equal(url, '/api/dashboard/summary');
    requests++;
    const isAdmin = useAuthStore.getState().user?.role === 'admin';
    return Response.json({
      period: { from: '2026-11-01', to: '2026-11-12' },
      cards: {
        ...(isAdmin ? { hr: { active: 4321, joined: 0, resigned: 0 }, assembly: null, injection: 'unavailable', engineeringChanges: { pending: 8, recent: [{ id: 'change 1', number: 'EC-01', title: '工程变更测试单据', status: 'review' }] } } : {}),
        standards: { firstPublished: 1, active: 5, recent: [{ id: 'one', serialNo: 'S01', model: 'M1', customer: '客户甲公司', firstPublishedOn: '2026-11-01' }, { id: 'two', serialNo: 'SP0306', model: 'RD-T015C', customer: '武汉中生', firstPublishedOn: '2026-11-02' },
          { id: 'three', serialNo: 'SP0306', model: 'RD-T015C', customer: '三环', firstPublishedOn: '2026-11-03' },
          { id: 'four', serialNo: 'S04', model: 'M4', customer: '', firstPublishedOn: '2026-11-04' }] },
      },
    });
  });
  try {
    useAuthStore.setState({ user: admin });
    await act(async () => root.render(<StrictMode><MemoryRouter><Dashboard /></MemoryRouter></StrictMode>));
    assert.equal(requests, 1);
    assert.match(rootElement.textContent!, /4,321/);
    assert.match(rootElement.textContent!, /暂无日报/);
    assert.match(rootElement.textContent!, /暂不可用/);
    assert.ok(rootElement.querySelector('a[href="/product-standards?standardId=one"]'));
    const records = rootElement.querySelector('[aria-label="最近首次发布的标准"]')!;
    assert.equal(records.querySelectorAll('li').length, 3);
    assert.match(records.querySelector('a[href="/product-standards?standardId=two"]')!.textContent!, /武汉中生/);
    assert.match(records.querySelector('a[href="/product-standards?standardId=three"]')!.textContent!, /三环/);
    assert.equal(records.querySelector('a[href="/product-standards?standardId=four"]'), null);
    assert.ok(rootElement.querySelector('a[href="/engineering-changes?changeId=change+1"]'));
    const shortcuts = rootElement.querySelector('nav[aria-label="快捷操作"]')!;
    assert.deepEqual([...shortcuts.querySelectorAll('a')].map(link => link.getAttribute('href')),
      ['/materials', '/engineering-changes', '/production-entry', '/production-entry-injection', '/quotation']);
    assert.equal(rootElement.querySelector('details'), null);
    const refresh = [...rootElement.querySelectorAll('button')].find(button => button.textContent?.includes('刷新'))!;
    await act(async () => refresh.click());
    assert.equal(requests, 2);
    await act(async () => useAuthStore.setState({ user: limited }));
    assert.equal(requests, 3);
    assert.doesNotMatch(rootElement.textContent!, /4,321|暂无日报|暂不可用|工程变更测试单据/);
    assert.deepEqual([...rootElement.querySelectorAll('nav[aria-label="快捷操作"] a')].map(link => link.getAttribute('href')),
      ['/materials', '/product-standards']);
  } finally {
    await act(async () => root.unmount());
    useAuthStore.setState({ user: null });
  }
});

test('keeps shortcuts usable if a successful HTTP response lacks the dashboard summary', async t => {
  const rootElement = document.getElementById('root')!;
  const root = createRoot(rootElement);
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data: [] }));
  try {
    useAuthStore.setState({ user: admin });
    await act(async () => root.render(<MemoryRouter><Dashboard /></MemoryRouter>));
    assert.match(rootElement.textContent!, /暂时无法加载概况/);
    assert.ok(rootElement.querySelector('nav[aria-label="快捷操作"] a[href="/materials"]'));
  } finally {
    await act(async () => root.unmount());
    useAuthStore.setState({ user: null });
  }
});
