import assert from 'node:assert/strict';
import { test } from 'node:test';
import './standard-frontend-dom.ts';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { App, Form } from 'antd';
import { MemoryRouter } from 'react-router-dom';
import { ShipmentItems } from '../src/components/samples/ShipmentItems.tsx';
import { SampleItemFields } from '../src/components/samples/SampleItemFields.tsx';
import { SampleActionDialog } from '../src/components/samples/SampleActionDialog.tsx';
import { SampleRequestForm } from '../src/components/samples/SampleRequestForm.tsx';
import { SampleDetailView } from '../src/components/samples/SampleDetailView.tsx';
import { SampleManagementPage } from '../src/pages/SampleManagementPage.tsx';
import { useAuthStore } from '../src/lib/authStore.ts';
import { samplesApi } from '../src/lib/samples.ts';
import { api, ApiError } from '../src/lib/api.ts';
import { SAMPLE_ENGINEERING, SAMPLE_SALES } from '../server/shared/sample-access.ts';
import { PRODUCT_CATEGORY_IDS } from '../server/shared/product-classification.ts';
import type { SampleDetail, SampleDraftInput, SampleRequest } from '../src/types/samples.ts';
import type { ProductListResponse } from '../src/types/product.ts';

test('sample list shows each specification and offers direct shipment registration to engineering', async () => {
  const root = createRoot(document.getElementById('root')!);
  const previousUser = useAuthStore.getState().user;
  const { list, options, draft, get, act: originalAct } = samplesApi;
  const engineer = { id: 'engineer', name: '工程员', username: 'engineer', role: 'user' as const, status: 'active' as const,
    permissions: [SAMPLE_ENGINEERING] };
  const customer = '广东省东莞市测试精密汽车零部件制造有限公司';
  samplesApi.options = async () => ({ data: { sales: [], engineers: [] } });
  samplesApi.draft = async () => ({ data: null });
  let requestedSize: string | null = null;
  samplesApi.list = async query => {
    assert.equal(new URLSearchParams(query).get('date'), 'shipped');
    requestedSize = new URLSearchParams(query).get('pageSize');
    return { data: { total: 4, rows: [{
      id: 'sample-1', number: 'SAMPLE-1', project: '960D抽屉杂物箱阻尼器项目', models: ['T013B', 'T013B'], createdAt: '2026-12-01T00:00:00Z',
      status: 'completed', engineeringRegistration: true, actions: ['editRegistration'], trackingNo: 'SF1234567890123', customer, contact: { address: '测试地址', name: '张三', phone: '13800138000' }, shippedOn: '2026-12-03', overdue: false, itemSummaries: [
        { model: 'T013B', requestedTorque: '选品阶段扭力随机 gf·cm', actualTorque: '650 gf·cm', quantity: 10 },
        { model: 'T013B', requestedTorque: '750 gf·cm', spec: '反向', quantity: 20 },
      ],
    }, { id: 'sample-2', number: 'SAMPLE-2', models: ['T013B'], createdAt: '2026-12-01T00:00:00Z',
      status: 'pending_production', contact: { phone: '13800138001' }, dueOn: '2026-12-09', myTask: true, overdue: false, itemSummaries: [],
      actions: ['finishProduction', 'editRequest'],
    }, { id: 'sample-3', number: 'SAMPLE-3', models: ['T013B'], createdAt: '2026-12-01T00:00:00Z',
      status: review.status, shippedOn: review.shippedOn, actions: review.actions, overdue: false, itemSummaries: [],
    }, { id: 'sample-4', number: 'SAMPLE-4', models: ['T013B'], createdAt: '2026-12-01T00:00:00Z',
      status: 'pending_shipment', actions: [], overdue: false,
      itemSummaries: ['RD-T010', 'RD-T009', 'RD-T022C'].flatMap(model =>
        [55, 75, 95].map(value => ({ model, requestedTorque: value + ' gf·cm', quantity: 15 }))),
    }] } };
  };
  const baseDetail: SampleDetail = {
    id: 'sample-2', number: 'SAMPLE-2', status: 'pending_production', createdAt: '2026-12-01T00:00:00Z', overdue: false,
    creatorId: 'sales', version: 1, round: 1, recipient: {},
    items: [{ model: 'T013B', requestedTorque: '650 gf·cm', spec: '旧规格', torqueSource: '旧原词', productName: '旧商品', productNumber: '旧料号' }],
    people: [], reviewCandidates: [], attachments: [], history: [], actions: ['finishProduction', 'editTechnical', 'scrap'],
  };
  let review: SampleDetail = { ...baseDetail, customer: '示例公司', recipient: { name: '李工', phone: '13800138000' }, id: 'sample-3', number: 'SAMPLE-3', status: 'pending_review',
    items: [{ ...baseDetail.items[0], actualTorque: '655 gf·cm' }],
    actions: ['approve', 'returnReview', 'reassignReview', 'scrap', 'cancel'] };
  const submitted: unknown[] = [];
  samplesApi.get = async id => ({ data: id === review.id ? review : baseDetail });
  samplesApi.act = async (id, version, action, values) => {
    submitted.push({ id, version, action, values });
    if (version !== review.version) throw new ApiError('样品单已更新', 409);
    review = action === 'ship'
      ? { ...review, version: version + 1, status: 'shipped', actions: ['editShipment', 'followUp', 'complete'], shippedOn: '2026-12-04' }
      : { ...review, version: version + 1, status: 'pending_shipment', actions: ['ship'] };
    return { data: review };
  };
  const button = (label: string) => [...document.querySelectorAll('button')].find(node => node.textContent?.replace(/\s/g, '') === label);
  try {
    useAuthStore.setState({ user: engineer });
    await act(async () => root.render(createElement(MemoryRouter, null, createElement(App, null, createElement(SampleManagementPage)))));
    const title = document.querySelector('th')?.parentElement?.textContent ?? '';
    assert.ok(document.querySelector('[data-table-scroll-root] .ant-table-content'));
    assert.equal(document.querySelector('[aria-label="左右拖动表格"]'), null);
    assert.equal(requestedSize, '50');
    assert.match(title, /型号扭矩（gf·cm）数量/);
    assert.ok(document.querySelector('[placeholder="搜索项目代号"]'));
    assert.doesNotMatch(title, /客户项目号/);
    const grouped = button('SAMPLE-4')!.closest('tr')!;
    assert.deepEqual([...grouped.querySelectorAll('td li')].map(el => el.textContent),
      ['RD-T01055、75、95各 15', 'RD-T00955、75、95各 15', 'RD-T022C55、75、95各 15']);
    assert.doesNotMatch(grouped.textContent!, /合计/);
    assert.match(title, /实际送样日期/);
    assert.doesNotMatch(title, /记录时间/);
    const customerCell = [...document.querySelectorAll('td')].find(cell => cell.textContent?.startsWith(customer));
    assert.ok(customerCell && !customerCell.classList.contains('ant-table-cell-ellipsis'));
    assert.match(customerCell.textContent ?? '', /项目：960D抽屉杂物箱阻尼器项目/);
    assert.match(customerCell.textContent ?? '', /测试地址张三 13800138000/);
    assert.equal(document.querySelector('a[href^="tel:"]'), null);
    assert.match(button('SAMPLE-1')!.closest('td')!.textContent!, /工程寄样登记/);
    assert.match(button('SAMPLE-2')!.closest('td')!.textContent!, /新建样品单/);
    const clipboardBefore = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const width = window.innerWidth;
    const resize = async (value: number) => act(async () => {
      window.innerWidth = value;
      window.dispatchEvent(new window.Event('resize'));
    });
    const copies: string[] = [];
    const originalGet = api.get;
    try {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true, value: { writeText: async (value: string) => { copies.push(value); } },
      });
      const copyTracking = () => document.querySelector<HTMLButtonElement>('[aria-label="复制顺丰单号"]')!.click();
      await act(async () => copyTracking());
      assert.equal(copies.pop(), 'SF1234567890123');
      await act(async () => customerCell.querySelector<HTMLButtonElement>('[aria-label="复制收件信息"]')!.click());
      await resize(390);
      assert.equal(requestedSize, '20');
      await act(async () => copyTracking());
      assert.equal(copies.pop(), 'SF1234567890123');
      assert.doesNotMatch(document.querySelector('header')!.textContent!, /符立超/);
      api.get = (async (url: string) => {
        assert.equal(url, '/api/samples/guide-contact');
        return { data: { name: '符立超', department: '工程部', phone: '13800138003' } };
      }) as typeof api.get;
      await act(async () => button('使用指南')!.click());
      const phone = document.querySelector<HTMLButtonElement>('[aria-label="业务咨询"] button')!;
      assert.match(phone.parentElement!.textContent!, /工程部 · 符立超/);
      await act(async () => phone.click());
      assert.equal(copies.pop(), '13800138003');
      await act(async () => document.querySelector<HTMLButtonElement>('.ant-modal-close')!.click());
      const mobile = document.querySelectorAll<HTMLButtonElement>('.ant-card [aria-label="复制收件信息"]');
      assert.equal(mobile.length, 2);
      await act(async () => mobile[0].click());
      await act(async () => mobile[1].click());
      const expected = '张三 13800138000\n测试地址\n' + customer;
      assert.deepEqual(copies, [expected, expected, '13800138001']);
    } finally {
      api.get = originalGet;
      await resize(width);
      if (clipboardBefore) Object.defineProperty(navigator, 'clipboard', clipboardBefore);
      else Reflect.deleteProperty(navigator, 'clipboard');
    }
    assert.match(document.body.textContent ?? '', /2026-12-03/);
    assert.doesNotMatch(document.body.textContent ?? '', /2026-12-09/);
    assert.equal(button('SAMPLE-2')?.closest('tr')?.querySelector('li')?.textContent, 'T013B');
    assert.equal(button('SAMPLE-1')?.closest('tr')?.cells[0].textContent, '1');
    assert.equal(button('SAMPLE-2')?.closest('tr')?.cells[0].textContent, '2');
    const rows = [...button('SAMPLE-1')!.closest('tr')!.querySelectorAll('td li')].map(node => node.textContent);
    assert.deepEqual(rows, ['T013B随机扭矩 · 实测 650 gf·cm10', '75020']);
    assert.equal(button('复寄'), undefined);
    assert.equal(button('修改需求'), undefined);
    assert.equal(button('修改寄样信息'), undefined);
    assert.equal(button('SAMPLE-1')!.closest('tr')!.querySelector('td:last-child')!.querySelectorAll('button').length, 1);
    assert.equal(button('SAMPLE-1')?.closest('tr')?.querySelectorAll('[aria-label="复制顺丰单号"]').length, 1);
    await act(async () => button('制作签字')!.click());
    assert.equal(document.querySelector('.ant-drawer'), null);
    assert.equal((document.querySelector('.ant-modal #items_0_model') as HTMLInputElement).value, 'T013B');
    await act(async () => button('取消')!.click());
    await act(async () => button('SAMPLE-2')!.click());
    assert.ok(button('制作完成并签字'));
    assert.equal(button('更新制作要求'), undefined);
    assert.equal(button('登记报废'), undefined);
    assert.doesNotMatch(document.querySelector('.ant-drawer-body')?.textContent ?? '', /商品名称|商品料号|扭矩原词|需求规格/);
    await act(async () => button('返回清单')!.click());
    const row = (number: string) => button(number)?.closest('tr');
    const more = row('SAMPLE-3')!.querySelector<HTMLButtonElement>('[aria-label="更多操作 SAMPLE-3"]')!;
    await act(async () => more.click());
    const menu = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    assert.doesNotMatch(row('SAMPLE-3')!.textContent!, /审核退回/);
    assert.ok(menu.some(item => item.textContent === '审核退回'));
    assert.ok(menu.some(item => item.textContent === '取消样品单'));
    assert.ok(!menu.some(item => item.textContent === '登记报废'));
    await act(async () => menu.find(item => item.textContent === '改派审核人')!.click());
    assert.match(document.querySelector('.ant-modal-title')?.textContent ?? '', /改派审核人/);
    await act(async () => button('取消')!.click());
    await act(async () => button('审核签字')!.click());
    assert.match(document.querySelector('.ant-popconfirm')?.textContent ?? '', /确认由本人审核签字/);
    assert.equal(document.querySelector('.ant-modal'), null);
    const popButton = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('.ant-popconfirm button')]
      .find(node => node.textContent?.replace(/\s/g, '') === text);
    await act(async () => popButton('取消')!.click());
    assert.deepEqual(submitted, []);
    await act(async () => button('审核签字')!.click());
    assert.match(document.querySelector('.ant-popconfirm')?.textContent ?? '', /实际扭矩 655 gf·cm/);
    review = { ...review, version: 2, round: 2, items: [{ ...review.items[0], actualTorque: '750 gf·cm' }] };
    await act(async () => popButton('确认签字')!.click());
    assert.deepEqual(submitted, [{ id: 'sample-3', version: 1, action: 'approve', values: { confirm: true } }]);
    assert.match(row('SAMPLE-3')?.textContent ?? '', /待审核/);
    await act(async () => button('审核签字')!.click());
    assert.match(document.querySelector('.ant-popconfirm')?.textContent ?? '', /实际扭矩 750 gf·cm/);
    await act(async () => popButton('确认签字')!.click());
    assert.deepEqual(submitted[1], { id: 'sample-3', version: 2, action: 'approve', values: { confirm: true } });
    assert.doesNotMatch(row('SAMPLE-4')?.textContent ?? '', /登记寄出/);
    await act(async () => button('登记寄出')!.click());
    assert.equal(document.querySelector('.ant-drawer'), null);
    const shipment = document.querySelector('.ant-modal')!;
    assert.match(shipment.querySelector('.ant-modal-title')?.textContent ?? '', /登记寄出.*SAMPLE-3/);
    const submitShipment = shipment.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    await act(async () => submitShipment.click());
    assert.equal(submitted.length, 2);
    assert.match(shipment.textContent ?? '', /快递单号/);
    const group = shipment.querySelector('#trackingNo')!.closest('.ant-space-compact')!;
    assert.ok(group.contains(shipment.querySelector('#carrier')));
    assert.match(group.textContent ?? '', /顺丰/);
    assert.match(shipment.textContent ?? '', /截图识别请换用 Chrome 或 Edge/);
    assert.equal(shipment.querySelector('input[type=file]'), null);
    const chooseCarrier = async (name: string) => {
      const field = shipment.querySelector<HTMLInputElement>('#carrier')!;
      await act(async () => field.closest('.ant-select')!.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true })));
      const option = [...document.querySelectorAll<HTMLElement>('.ant-select-item-option')].find(node => node.textContent === name);
      assert.ok(option);
      await act(async () => option.click());
    };
    await chooseCarrier('跨越速运');
    assert.match(group.textContent ?? '', /跨越/);
    assert.doesNotMatch(shipment.textContent ?? '', /截图识别/);
    await chooseCarrier('其他');
    assert.ok(group.contains(shipment.querySelector('#customCarrier')));
    assert.doesNotMatch(shipment.textContent ?? '', /截图识别/);
    await act(async () => setFieldValue('trackingNo', 'ZT001234'));
    await act(async () => submitShipment.click());
    assert.equal(submitted.length, 2);
    await act(async () => setFieldValue('customCarrier', '本地快运'));
    await chooseCarrier('中通快递');
    assert.equal(shipment.querySelector('#customCarrier'), null);
    await act(async () => submitShipment.click());
    assert.equal(submitted.length, 3);
    assert.match(row('SAMPLE-3')?.textContent ?? '', /已寄出.*2026-12-04/);
    const shipmentValues = (submitted[2] as { values: Record<string, unknown> }).values;
    assert.equal(shipmentValues.carrier, '中通快递');
    assert.equal(shipmentValues.customCarrier, undefined);
    assert.equal(shipmentValues.trackingNo, 'ZT001234');
    assert.equal((submitted[2] as { id: string }).id, 'sample-3');
    assert.equal((submitted[2] as { version: number }).version, 3);
    const registered: SampleDetail = { ...baseDetail, id: 'sample-1', number: 'SAMPLE-1', version: 5,
      status: 'completed', engineeringRegistration: true, actions: ['editRegistration'], customer,
      registrationNote: '原备注', carrier: '本地快运', registrationTrackingNo: 'LOCAL001', shippedOn: '2026-12-03',
      items: [{ model: 'T013B', quantity: 10, requestedTorque: '随机扭矩', actualTorque: '650 gf·cm' }] };
    const savedGet = samplesApi.get;
    const savedAct = samplesApi.act;
    samplesApi.get = async () => ({ data: registered });
    samplesApi.act = async (id, version, action, values) => {
      submitted.push({ id, version, action, values });
      return { data: { ...registered, version: version + 1 } };
    };
    assert.match(row('SAMPLE-3')!.textContent!, /记录跟进/);
    assert.doesNotMatch(row('SAMPLE-3')!.textContent!, /复寄|修改寄样信息|确认结案/);
    await act(async () => button('SAMPLE-1')!.closest('tr')!.querySelector<HTMLButtonElement>('[aria-label="更多操作 SAMPLE-1"]')!.click());
    const registrationMenu = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    assert.ok(registrationMenu.some(item => item.textContent === '复寄'));
    await act(async () => registrationMenu.find(item => item.textContent === '修改寄样信息')!.click());
    assert.equal(document.querySelector<HTMLInputElement>('#items_0_actualTorque')?.value, '650');
    assert.equal(document.querySelector<HTMLInputElement>('#trackingNo')?.value, registered.registrationTrackingNo);
    assert.equal(document.querySelector<HTMLInputElement>('#customCarrier')?.value, '本地快运');
    assert.equal(document.querySelector<HTMLTextAreaElement>('#note')?.value, '原备注');
    await act(async () => setFieldValue('items_0_actualTorque', '720'));
    await act(async () => button('保存修改')!.click());
    assert.equal(submitted.length, 4);
    const edit = submitted[3] as { id: string; version: number; action: string; values: SampleRequest };
    assert.deepEqual([edit.id, edit.version, edit.action], ['sample-1', 5, 'editRegistration']);
    assert.equal(edit.values.items[0].actualTorque, '720 gf·cm');
    samplesApi.get = savedGet;
    samplesApi.act = savedAct;
    assert.ok(button('刷新清单')?.closest('header'));
    const register = button('工程寄样登记');
    assert.ok(register);
    assert.equal(button('新建样品单')?.nextElementSibling, register);
    await act(async () => register.click());
    const dialog = document.querySelector('[role="dialog"]');
    assert.match(dialog?.textContent ?? '', /工程寄样登记/);
    assert.deepEqual([...dialog!.querySelectorAll('section h3')].map(el => el.textContent),
      ['样品信息', '寄样记录', '客户信息（选填）']);
    assert.equal(dialog?.querySelector('details'), null);
    await act(async () => button('新增样品')!.click());
    assert.ok(dialog?.querySelector('#items_1_model'));
    assert.match(dialog!.textContent!, /样品 2/);
    assert.match(dialog!.textContent!, /同一张单/);
    await act(async () => dialog!.querySelector<HTMLButtonElement>('[aria-label="移除第2项明细"]')!.click());
    assert.equal(dialog?.querySelector('#items_1_model'), null);
    await act(async () => useAuthStore.setState({ user: { ...engineer, permissions: [SAMPLE_SALES] } }));
    assert.equal(button('工程寄样登记'), undefined);
    await act(async () => useAuthStore.setState({ user: { ...engineer, role: 'admin', permissions: [] } }));
    assert.ok(button('工程寄样登记'));
    if (button('取消')) await act(async () => button('取消')!.click());
    review = { ...review, status: 'pending_review', actions: ['approve'] };
    await act(async () => button('SAMPLE-3')!.click());
    assert.equal(button('复制审核链接'), undefined);
    await act(async () => button('返回清单')!.click());
    review = { ...review, creatorId: engineer.id };
    await act(async () => button('SAMPLE-3')!.click());
    const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    try {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true, value: { writeText: async () => { throw new Error('clipboard denied'); } },
      });
      await act(async () => button('复制审核链接')!.click());
      const field = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="样品审核链接"]');
      assert.equal(field?.value, '请审核样品单 SAMPLE-3\n寄给：示例公司 · 李工\n型号与数量：T013B 数量未定 650 gf·cm\n' + new URL('/samples?sampleId=sample-3', window.location.origin).href);
      await act(async () => button('关闭')!.click());
    } finally {
      if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard);
      else Reflect.deleteProperty(navigator, 'clipboard');
    }
    await act(async () => button('返回清单')!.click());
  } finally {
    await act(async () => root.unmount());
    Object.assign(samplesApi, { list, options, draft, get, act: originalAct });
    useAuthStore.setState({ user: previousUser });
  }
});

test('pasting the sample brief fills editable fields and defaults reason and shipment date', async () => {
  const root = createRoot(document.getElementById('root')!);
  const saved: SampleRequest[] = [];
  try {
    await act(async () => root.render(createElement(SampleRequestForm, {
      initial: { salesId: 'sales', customer: '测试客户', recipient: { name: '测试收件人', phone: '+86 13800138000' }, items: [{ model: '' }] },
      people: [{ id: 'sales', name: '跟单员' }], busy: false, error: '',
      onCancel: () => {}, onSave: value => saved.push(value),
    })));
    const paste = new window.Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(paste, 'clipboardData', { value: {
      getData: () => '东莞市测试路1号测试部件有限公司张小雨13800138000，型号 RD-T015，700克扭矩，送样日期 2026-12-30',
    } });
    await act(async () => document.getElementById('sample-paste')!.dispatchEvent(paste));
    const input = (id: string) => (document.getElementById(id) as HTMLInputElement).value;
    assert.equal(input('customer'), '测试部件有限公司');
    assert.equal(input('recipient_name'), '张小雨');
    assert.equal(input('recipient_address'), '东莞市测试路1号');
    assert.equal(input('items_0_model'), 'RD-T015');
    const add = [...document.querySelectorAll('button')].find(el => el.textContent?.includes('新增样品'))!;
    assert.ok(add.classList.contains('ant-btn-primary'));
    await act(async () => add.click());
    await act(async () => add.click());
    assert.match(document.body.textContent!, /样品 3/);
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="移除第2项明细"]')!.click());
    assert.doesNotMatch(document.body.textContent!, /样品 3/);
    assert.ok(document.getElementById('items_1_model'));
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="移除第2项明细"]')!.click());
    assert.equal(input('items_0_model'), 'RD-T015');
    assert.equal(input('items_0_requestedTorque'), '700');
    assert.equal(input('items_0_torqueSource'), '700克扭矩');
    assert.equal(input('items_0_quantity'), '');
    assert.match(document.getElementById('project')?.getAttribute('placeholder') ?? '', /KX11/);
    assert.equal(document.getElementById('sampleOn'), null);
    assert.equal(input('dueOn'), '2026-12-30');
    await act(async () => document.getElementById('dueOn')!.click());
    const day = document.querySelector<HTMLElement>('td[title="2026-12-31"]');
    assert.ok(day, 'Ant Design calendar opens on the recorded month');
    await act(async () => day.click());
    assert.equal(input('dueOn'), '2026-12-31');
    const submit = document.querySelector<HTMLButtonElement>('button[type=submit]')!;
    await act(async () => submit.click());
    assert.equal(saved.length, 1);
    assert.equal(saved[0].items[0].requestedTorque, '700 gf·cm');
    assert.equal(saved[0].items[0].quantity, undefined);
    assert.equal(saved[0].dueOn, '2026-12-31');
    assert.equal(saved[0].reason, '客户送样');
    assert.equal(saved[0].salesId, 'sales');
  } finally {
    await act(async () => root.unmount());
  }
});

test('a draft can be saved before any required fields are complete and restored for editing', async () => {
  const root = createRoot(document.getElementById('root')!);
  let saved: SampleDraftInput | undefined;
  try {
    const render = (initial: SampleRequest, draftId?: string, draftText?: string) => createElement(SampleRequestForm, {
      key: draftId ?? 'new', initial, draftId, draftText, people: [{ id: 'default', name: '罗文雪' }],
      busy: false, error: '', onCancel: () => {}, onSave: () => assert.fail('Draft must not submit the order'),
      onSaveDraft: draft => { saved = draft; },
    });
    await act(async () => root.render(render({ recipient: { address: '测试地址' }, items: [{ model: '' }] })));
    const draftButton = [...document.querySelectorAll('button')].find(button => button.textContent === '暂存草稿');
    await act(async () => draftButton!.click());
    assert.equal(saved?.request.recipient.address, '测试地址');
    assert.equal(saved?.request.items[0]?.model, '');
    assert.equal(saved?.request.customer, undefined);
    await act(async () => root.render(render(saved!.request, 'draft', '原需求')));
    assert.equal(document.querySelector<HTMLInputElement>('#recipient_address')?.value, '测试地址');
    assert.equal(document.querySelector<HTMLTextAreaElement>('#sample-paste')?.value, '原需求');
  } finally { await act(async () => root.unmount()); }
});

test('resending keeps the original customer, recipient and owner when only torque changes', async () => {
  const root = createRoot(document.getElementById('root')!);
  const saved: SampleRequest[] = [];
  const recipient = { name: '李工', phone: '13800138000', address: '东莞市测试路' };
  try {
    await act(async () => root.render(createElement(SampleRequestForm, {
      initial: { sourceId: 'old', salesId: 'original', reason: '新项目验证', customer: '测试客户', project: 'KX11', recipient,
        items: [{ sourceLine: '1', model: 'RD-T015', requestedTorque: '500 gf·cm', quantity: 5 },
          { sourceLine: '2', model: 'RD-T015', requestedTorque: '650 gf·cm', torqueSource: '650克', quantity: 10 }] },
      people: [{ id: 'default', name: '罗文雪' }, { id: 'original', name: '原跟单员' }],
      busy: false, error: '', onCancel: () => {}, onSave: value => saved.push(value),
    })));
    assert.equal(Boolean(document.querySelector('#sample-paste')), false);
    const customer = document.querySelector('[aria-label="客户信息"]');
    assert.equal(customer?.closest('details')?.open, false);
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="移除第1项明细"]')!.click());
    const torque = document.querySelector<HTMLInputElement>('#items_0_requestedTorque')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(torque, '700');
      torque.dispatchEvent(new window.Event('input', { bubbles: true }));
    });
    await act(async () => document.querySelector<HTMLButtonElement>('button[type=submit]')!.click());
    assert.equal(saved.length, 1);
    assert.equal(saved[0].sourceId, 'old');
    assert.equal(saved[0].items.length, 1);
    assert.equal(saved[0].items[0].sourceLine, '2');
    assert.equal(saved[0].salesId, 'original');
    assert.equal(saved[0].customer, '测试客户');
    assert.equal(saved[0].project, 'KX11');
    assert.equal(saved[0].reason, '新项目验证');
    assert.deepEqual(saved[0].recipient, { ...recipient, email: undefined });
    assert.equal(saved[0].items[0].quantity, 10);
    assert.equal(saved[0].items[0].requestedTorque, '700 gf·cm');
    assert.equal(saved[0].items[0].torqueSource, undefined);
  } finally {
    await act(async () => root.unmount());
  }
});

test('one recognized product is shared by all torque rows with the workflow visible', async () => {
  const root = createRoot(document.getElementById('root')!);
  const saved: SampleRequest[] = [];
  const load = samplesApi.catalog;
  const product = { id: 'catalog-1', name: '旋转阻尼器', internalNumber: '100013B', model: 'T013B-650',
    standards: [{ model: 'T013B-650' }, { model: 'T013B-700' }], categoryId: PRODUCT_CATEGORY_IDS.gear,
    category: '齿轮阻尼器', group: 'finished', productionAvailable: true };
  let loads = 0;
  samplesApi.catalog = async () => {
    loads++;
    return { data: [product, { ...product, id: 'part', name: 'RD-T013B-下座', standards: [], group: 'semi' },
      { ...product, id: 'other', standards: [{ model: 'T015' }] }] } as ProductListResponse;
  };
  try {
    await act(async () => root.render(createElement(SampleRequestForm, {
      initial: { customer: '测试客户', recipient: { name: '测试收件人', phone: '13800138000' }, items: [{ model: '' }] },
      people: [{ id: 'wang', name: '王文涛' }, { id: 'luo', name: '罗文雪' }], busy: false, error: '',
      onCancel: () => {}, onSave: value => saved.push(value),
    })));
    const paste = new window.Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(paste, 'clipboardData', { value: { getData: () => '王文涛 650g 10个700 750各20个T013B' } });
    await act(async () => document.getElementById('sample-paste')!.dispatchEvent(paste));
    assert.equal(loads, 1);
    assert.equal(document.querySelectorAll('[aria-label="需求型号 T013B"]').length, 3);
    await act(async () => {
      document.getElementById('items_1_model')!.focus();
      await new Promise(resolve => setTimeout(resolve, 60));
    });
    assert.equal(document.getElementById('items_1_model')?.getAttribute('aria-expanded'), 'true');
    const visibleOptions = () => [...document.querySelectorAll<HTMLElement>('.ant-select-item-option')];
    assert.deepEqual(visibleOptions().map(option => option.textContent), ['RD-T013B', 'RD-T015']);
    const field = document.getElementById('items_1_model') as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set?.call(field, 'RDT013');
      field.dispatchEvent(new window.Event('input', { bubbles: true }));
    });
    assert.deepEqual(visibleOptions().map(option => option.textContent), ['RD-T013B']);
    const option = visibleOptions()[0];
    await act(async () => option?.click());
    assert.equal((document.getElementById('items_1_model') as HTMLInputElement).value, 'RD-T013B');
    assert.match(document.querySelector('[aria-current="step"]')?.textContent ?? '', /填写需求/);
    assert.ok(document.getElementById('salesId'));
    assert.match(document.body.textContent ?? '', /登记快递公司和单号/);
    assert.equal(document.querySelector('input[id="unassignedTorque"]'), null);
    await act(async () => document.querySelector<HTMLButtonElement>('button[type=submit]')!.click());
    assert.equal(saved[0]?.salesId, 'wang');
    assert.deepEqual(saved[0]?.items.map(row => [row.productId, row.requestedTorque, row.quantity]), [
      ['catalog-1', '650 gf·cm', 10], ['catalog-1', '700 gf·cm', 20], ['catalog-1', '750 gf·cm', 20],
    ]);
  } finally {
    await act(async () => root.unmount());
    samplesApi.catalog = load;
  }
});

test('engineering can confirm separate catalog variants for two rows with the same model', async () => {
  const root = createRoot(document.getElementById('root')!);
  const load = samplesApi.catalog;
  samplesApi.catalog = async () => ({ data: ['A', 'B'].map((id, index) => ({
    id, name: '成品 ' + id, internalNumber: '料号-' + id, model: 'T015-' + (650 + 50 * index),
    standards: [{ model: 'T015-' + (650 + 50 * index) }], categoryId: PRODUCT_CATEGORY_IDS.gear,
    category: '齿轮阻尼器', group: 'finished', productionAvailable: true,
  })) }) as ProductListResponse;
  try {
    await act(async () => root.render(createElement(Form, {
      initialValues: { items: [{ model: 'RD-T015' }, { model: 'RD-T015' }] },
    }, createElement(SampleItemFields, { mode: 'technical' }))));
    for (const [index, variant] of ['A', 'B'].entries()) {
      const field = document.querySelectorAll<HTMLInputElement>('[aria-label="确认制作商品"]')[index];
      await act(async () => {
        field.closest('.ant-select')!.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
        field.focus();
      });
      const menu = document.getElementById(field.getAttribute('aria-controls') ?? '')?.closest('.ant-select-dropdown');
      const option = [...(menu?.querySelectorAll<HTMLElement>('.ant-select-item-option') ?? [])]
        .find(element => element.textContent?.startsWith('料号-' + variant));
      assert.ok(option, 'variant ' + variant + ' is available');
      await act(async () => option.click());
      assert.equal((document.getElementById('items_' + index + '_productId') as HTMLInputElement).value, variant);
    }
    assert.deepEqual([0, 1].map(index => (document.getElementById('items_' + index + '_productId') as HTMLInputElement).value), ['A', 'B']);
  } finally {
    await act(async () => root.unmount());
    samplesApi.catalog = load;
  }
});

test('the maker can fill a missing quantity and sign with no catalog product or note', async () => {
  const root = createRoot(document.getElementById('root')!);
  const load = samplesApi.catalog;
  samplesApi.catalog = async () => ({ data: [{ id: 'p15', name: '齿轮', internalNumber: '015', model: 'T015',
    standards: [{ model: 'T015' }], categoryId: PRODUCT_CATEGORY_IDS.gear, category: '齿轮阻尼器',
    group: 'finished', productionAvailable: true }] }) as ProductListResponse;
  const detail: SampleDetail = {
    id: 'sample', number: 'S001', createdAt: '2026-12-01T00:00:00Z', status: 'pending_production',
    round: 1, version: 2, creatorId: 'sales', makerId: 'eng', overdue: false, recipient: {},
    actions: ['finishProduction'], people: [], reviewCandidates: [], attachments: [], history: [],
    items: [{ model: 'RD-T013B', categoryKey: 'gear_damper', requestedTorque: '750 gf·cm' }, { categoryKey: 'rack_damper', model: 'RD-T013B', quantity: 10, actualTorque: '700', oilType: 'A', weldTime: '1.2' }],
  };
  const submissions: Record<string, unknown>[] = [];
  try {
    await act(async () => root.render(createElement(SampleActionDialog, {
      detail, action: 'finishProduction', busy: false, error: '', onClose: () => {},
      onSubmit: async values => { submissions.push(values); },
    })));
    const toggle = [...document.querySelectorAll('label')].find(el => el.textContent === '随机扭矩')?.querySelector('input');
    assert.ok(toggle);
    await act(async () => toggle.click());
    assert.equal(document.getElementById('items_0_requestedTorque'), null);
    assert.ok(document.querySelector('[aria-label="实际扭矩单位"]'));
    await act(async () => toggle.click());
    await act(async () => {
      setFieldValue('items_0_requestedTorque', '750');
      setFieldValue('items_0_actualTorque', '700-800');
      setFieldValue('items_0_oilAmount', '0.21g');
      setFieldValue('items_0_quantity', '30');
      setFieldValue('items_1_quantity', '12');
      setFieldValue('items_1_spec', '黑色');
      setFieldValue('items_1_requestedTorque', '600');
    });
    await act(async () => document.getElementById('items_1_model')!.focus());
    const option = [...document.querySelectorAll<HTMLElement>('.ant-select-item-option')].find(o => o.textContent === 'RD-T015');
    assert.ok(option);
    await act(async () => option.click());
    const dialog = document.querySelector('[role="dialog"]');
    assert.doesNotMatch(dialog?.textContent ?? '', /确认制作商品|料号|物料信息|需求规格|制作型号/);
    assert.equal(document.querySelector<HTMLInputElement>('#items_1_quantity')?.readOnly, false);
    await act(async () => document.querySelector<HTMLInputElement>('#confirm')!.click());
    await act(async () => document.querySelector<HTMLButtonElement>('button[type=submit]')!.click());
    assert.equal(submissions.length, 1);
    const { items, note } = submissions[0] as unknown as Pick<SampleRequest, 'items'> & { note: string };
    assert.equal(items[0].model, 'RD-T013B');
    assert.equal(items[0].productId, undefined);
    assert.equal(items[0].quantity, 30);
    assert.equal(items[0].actualTorque, '700-800');
    assert.equal(items[0].oilAmount, '0.21g');
    assert.equal(items[1].model, 'RD-T015');
    assert.equal(items[1].actualTorque, '');
    assert.equal(items[1].oilType, '');
    assert.equal(items[1].weldTime, '');
    assert.equal(items[1].categoryKey, 'gear_damper');
    assert.equal(items[1].quantity, 12);
    assert.equal(items[1].spec, '黑色');
    assert.equal(items[1].requestedTorque, '600 gf·cm');
    assert.equal(note, undefined);
  } finally {
    samplesApi.catalog = load;
    await act(async () => root.unmount());
  }
});

function setFieldValue(id: string, value: string) {
  const field = document.getElementById(id) as HTMLInputElement | HTMLTextAreaElement;
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')?.set?.call(field, value);
  field.dispatchEvent(new window.Event('input', { bubbles: true }));
}

test('follow-up starts with a blank result and closure requires its own selection', async () => {
  const root = createRoot(document.getElementById('root')!);
  const detail: SampleDetail = {
    id: 'sample', number: 'S001', createdAt: '2026-12-01T00:00:00Z', status: 'shipped', overdue: false,
    version: 2, round: 1, creatorId: 'sales', items: [], recipient: {}, actions: ['followUp', 'complete'],
    people: [], reviewCandidates: [], attachments: [], history: [],
    business: { followedOn: '2022-01-01', nextFollowUpOn: '2022-01-03', result: '上次结果' },
  };
  const submissions: Record<string, unknown>[] = [];
  const render = (action: 'followUp' | 'complete') => createElement(SampleActionDialog, {
    key: action, detail, action, busy: false, error: '', onClose: () => {},
    onSubmit: async values => { submissions.push(values); },
  });
  const submit = () => document.querySelector<HTMLButtonElement>('.ant-modal button[type=submit]')!.click();
  try {
    await act(async () => root.render(render('followUp')));
    assert.notEqual((document.getElementById('followedOn') as HTMLInputElement).value, '2022-01-01');
    assert.equal((document.getElementById('nextFollowUpOn') as HTMLInputElement).value, '');
    assert.equal((document.getElementById('result') as HTMLInputElement).value, '');
    await act(async () => submit());
    assert.equal(submissions.length, 0);
    await act(async () => setFieldValue('result', '本次结果'));
    await act(async () => submit());
    assert.equal(submissions[0]?.result, '本次结果');

    await act(async () => root.render(render('complete')));
    await act(async () => submit());
    assert.equal(submissions.length, 1);
    const select = document.getElementById('closureResult')!;
    await act(async () => select.closest('.ant-select')!.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true })));
    const option = [...document.querySelectorAll<HTMLElement>('.ant-select-item-option')].find(node => node.textContent === '其他');
    await act(async () => option!.click());
    await act(async () => submit());
    assert.equal(submissions.length, 1);
    await act(async () => setFieldValue('closureNote', '客户暂停项目'));
    await act(async () => submit());
    assert.deepEqual(submissions[1], { closureResult: '其他', closureNote: '客户暂停项目' });
    await act(async () => root.render(createElement(SampleDetailView, {
      detail: { ...detail, status: 'completed', actions: [], followUps: [
        { version: 2, actorName: '跟单员', at: '2026-12-07T01:00:00Z', followedOn: '2026-12-07', result: '第一次跟进' },
        { version: 3, actorName: '跟单员', at: '2026-12-07T02:00:00Z', followedOn: '2026-12-07', result: '第二次跟进' },
      ] },
      engineeringAccess: false, onAction: () => {}, onApprove: async () => {}, onNewRelated: () => {}, onSource: () => {},
    })));
    const text = document.getElementById('root')?.textContent ?? '';
    assert.match(text, /未记录结案结果.*第二次跟进.*第一次跟进/);
  } finally {
    await act(async () => root.unmount());
  }
});

test('sample details present the engineering fields and production remarks to engineering viewers', async () => {
  const root = createRoot(document.getElementById('root')!);
  const detail: SampleDetail = {
    id: 'sample', number: 'S001', customer: '测试客户', createdAt: '2026-12-01T00:00:00Z', status: 'pending_review',
    round: 1, version: 2, creatorId: 'sales', intakeId: 'eng', makerId: 'eng', reviewerId: 'reviewer', overdue: false,
    recipient: {}, actions: ['editTechnical', 'returnReview'], people: [], reviewCandidates: [], attachments: [],
    items: [{ model: 'RD-T015', actualTorque: '700 gf·cm', oilType: '工程油型', weldHeight: '3 mm' }],
    history: [{ action: 'finishProduction', signature: 'production', note: '本轮工程制作备注', round: 1,
      actorId: 'eng', actorName: '制作人', at: '2026-12-01T00:01:00Z', version: 2 }],
  };
  const render = (engineeringAccess: boolean) => createElement(SampleDetailView, {
    detail, engineeringAccess, onAction: () => {}, onApprove: async () => {}, onNewRelated: () => {}, onSource: () => {},
  });
  try {
    await act(async () => root.render(render(true)));
    const engineeringText = document.body.textContent ?? '';
    assert.match(engineeringText, /待审核/);
    assert.doesNotMatch(engineeringText, /检验/);
    assert.doesNotMatch(engineeringText, /技术变更|更新制作要求/);
    assert.match(engineeringText, /审核退回/);
    for (const field of ['实际扭矩', '工程油型', '超声气压', '3 mm', '本轮工程制作备注']) assert.ok(engineeringText.includes(field));
    await act(async () => root.render(render(false)));
    assert.doesNotMatch(document.body.textContent ?? '', /超声气压|工程油型|本轮工程制作备注/);
  } finally {
    await act(async () => root.unmount());
  }
});

test('shipped corrections keep source rows, default the reason and require free text for other', async () => {
  const root = createRoot(document.getElementById('root')!);
  const load = samplesApi.catalog;
  samplesApi.catalog = async () => ({ data: [] });
  const detail: SampleDetail = {
    id: 'sample', number: 'S001', createdAt: '2026-12-01T00:00:00Z', status: 'shipped', overdue: false,
    version: 2, round: 1, creatorId: 'sales', items: [{ model: 'T015', quantity: 1 }, { model: 'T016', quantity: 2 }],
    recipient: { name: '李工', phone: '13800138000' }, customer: '测试客户', actions: ['editShipment'],
    shippedOn: '2026-12-01', people: [], reviewCandidates: [], attachments: [], history: [],
  };
  const submitted: Record<string, unknown>[] = [];
  const submit = () => document.querySelector<HTMLButtonElement>('.ant-modal button[type=submit]')!.click();
  try {
    await act(async () => root.render(createElement(SampleActionDialog, { detail, action: 'editShipment', busy: false,
      error: '', onClose() {}, onSubmit: async values => { submitted.push(values); } })));
    assert.equal(document.querySelector('#trackingNo'), null);
    assert.equal(document.querySelector('#recipient_email'), null);
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="移除第1项明细"]')!.click());
    await act(async () => submit());
    assert.equal(submitted[0].note, '录入信息有误');
    const select = document.getElementById('correctionReason')!;
    await act(async () => select.closest('.ant-select')!.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true })));
    const other = [...document.querySelectorAll<HTMLElement>('.ant-select-item-option')].find(node => node.textContent === '其他');
    await act(async () => other!.click());
    await act(async () => submit());
    assert.equal(submitted.length, 1);
    await act(async () => setFieldValue('note', '重复登记'));
    await act(async () => submit());
    assert.equal(submitted[1].note, '重复登记');
    assert.equal(submitted[0].shippedOn, detail.shippedOn);
    assert.equal((submitted[0].items as SampleRequest['items'])[0].sourceLine, '2');
    assert.equal(submitted[0].trackingNo, undefined);
    const engineering: SampleDetail = { ...detail, trackingNo: '755123456789', actions: ['editShipment', 'correctShipment'] };
    await act(async () => root.render(createElement(SampleActionDialog, { key: 'engineering', detail: engineering,
      action: 'editShipment', busy: false, error: '', onClose() {}, onSubmit: async values => { submitted.push(values); } })));
    assert.equal(document.querySelector<HTMLInputElement>('#trackingNo')?.value, engineering.trackingNo);
    await act(async () => setFieldValue('trackingNo', '755123456780'));
    await act(async () => submit());
    assert.equal(submitted[2].trackingNo, '755123456780');
  } finally { await act(() => root.unmount()); samplesApi.catalog = load; }
});


test('shipment summary separates units, specs and quantities, without a total row', async () => {
  const root = createRoot(document.getElementById('root')!);
  const item = { model: 'T009', requestedTorque: '55 gf·cm', quantity: 15 };
  const row = { id: 'example', number: 'example', createdAt: '', status: 'shipped' as const, overdue: false,
    models: [], itemSummaries: [item, { ...item, requestedTorque: '75 gf·cm', quantity: 10 },
      { ...item, requestedTorque: '95 gf·cm', spec: '反向' }, { ...item, requestedTorque: '1 kgf·cm' },
      { ...item, requestedTorque: '随机扭矩', quantity: undefined }] };
  try {
    await act(async () => root.render(createElement(ShipmentItems, { row, mobile: true })));
    const list = document.querySelector('#root ul')!;
    assert.equal(list.children.length, 5);
    assert.match(list.textContent!, /1 kgf·cm/);
    assert.match(list.textContent!, /随机扭矩 · 未记录/);
    assert.equal(list.lastElementChild?.lastElementChild?.textContent, '—');
    assert.doesNotMatch(list.parentElement!.textContent!, /合计/);
  } finally { await act(() => root.unmount()); }
});
