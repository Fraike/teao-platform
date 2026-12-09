import assert from 'node:assert/strict';
import { test } from 'node:test';
import './standard-frontend-dom.ts';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { Form } from 'antd';
import { SampleItemFields } from '../src/components/samples/SampleItemFields.tsx';
import { SampleRequestForm } from '../src/components/samples/SampleRequestForm.tsx';
import { SampleDetailView } from '../src/components/samples/SampleDetailView.tsx';
import { samplesApi } from '../src/lib/samples.ts';
import { nextSampleDate } from '../server/shared/sample-access.ts';
import { PRODUCT_CATEGORY_IDS } from '../server/shared/product-classification.ts';
import type { SampleDetail, SampleDraftInput, SampleRequest } from '../src/types/samples.ts';
import type { ProductListResponse } from '../src/types/product.ts';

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
    assert.equal(input('items_0_requestedTorque'), '700');
    assert.equal(input('items_0_torqueSource'), '700克扭矩');
    assert.equal(input('items_0_quantity'), '');
    assert.match(document.getElementById('project')?.getAttribute('placeholder') ?? '', /KX11/);
    assert.equal(input('sampleOn'), '2026-12-30');
    await act(async () => document.getElementById('sampleOn')!.click());
    const day = document.querySelector<HTMLElement>('td[title="2026-12-31"]');
    assert.ok(day, 'Ant Design calendar opens on the recorded month');
    await act(async () => day.click());
    assert.equal(input('sampleOn'), '2026-12-31');
    assert.equal(input('dueOn'), '2027-01-01');
    const submit = document.querySelector<HTMLButtonElement>('button[type=submit]')!;
    await act(async () => submit.click());
    assert.equal(saved.length, 1);
    assert.equal(saved[0].items[0].requestedTorque, '700 gf·cm');
    assert.equal(saved[0].items[0].quantity, undefined);
    assert.equal(saved[0].dueOn, nextSampleDate(saved[0].sampleOn!));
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
        items: [{ model: 'RD-T015', requestedTorque: '650 gf·cm', torqueSource: '650克', quantity: 10 }] },
      people: [{ id: 'default', name: '罗文雪' }, { id: 'original', name: '原跟单员' }],
      busy: false, error: '', onCancel: () => {}, onSave: value => saved.push(value),
    })));
    assert.equal(Boolean(document.querySelector('#sample-paste')), false);
    const customer = document.querySelector('[aria-label="客户信息"]');
    assert.equal(customer?.closest('details')?.open, false);
    const torque = document.querySelector<HTMLInputElement>('#items_0_requestedTorque')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(torque, '700');
      torque.dispatchEvent(new window.Event('input', { bubbles: true }));
    });
    await act(async () => document.querySelector<HTMLButtonElement>('button[type=submit]')!.click());
    assert.equal(saved.length, 1);
    assert.equal(saved[0].sourceId, 'old');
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
    assert.match(document.body.textContent ?? '', /登记顺丰单号/);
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

test('sample details present the engineering fields and production remarks to engineering viewers', async () => {
  const root = createRoot(document.getElementById('root')!);
  const detail: SampleDetail = {
    id: 'sample', number: 'S001', customer: '测试客户', createdAt: '2026-12-01T00:00:00Z', status: 'pending_inspection',
    round: 1, version: 2, creatorId: 'sales', intakeId: 'eng', makerId: 'eng', overdue: false,
    recipient: {}, actions: [], people: [], reviewCandidates: [], attachments: [],
    items: [{ model: 'RD-T015', actualTorque: '700 gf·cm', oilType: '工程油型', weldHeight: '3 mm' }],
    history: [{ action: 'finishProduction', signature: 'production', note: '本轮工程制作备注', round: 1,
      actorId: 'eng', actorName: '制作人', at: '2026-12-01T00:01:00Z', version: 2 }],
  };
  const render = (engineeringAccess: boolean) => createElement(SampleDetailView, {
    detail, engineeringAccess, onAction: () => {}, onNewRelated: () => {}, onSource: () => {},
  });
  try {
    await act(async () => root.render(render(true)));
    const engineeringText = document.body.textContent ?? '';
    for (const field of ['实制扭矩', '工程油型', '超声气压', '3 mm', '本轮工程制作备注']) assert.ok(engineeringText.includes(field));
    await act(async () => root.render(render(false)));
    assert.doesNotMatch(document.body.textContent ?? '', /超声气压|工程油型|本轮工程制作备注/);
  } finally {
    await act(async () => root.unmount());
  }
});
