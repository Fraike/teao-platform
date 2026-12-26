import assert from 'node:assert/strict';
import { test } from 'node:test';
import './standard-frontend-dom.ts';
import { act, createElement } from 'react';
import { StandardFormModal } from '../src/components/standard/StandardFormModal.tsx';
import type { StandardCategory, StandardDetail } from '../src/types/standard.ts';
const { createRoot } = await import('react-dom/client');
const categories: StandardCategory[] = [{ key: 'gear_damper', name: '齿形', fields: [] }];
const detail = (id: string, customer: string): StandardDetail => ({ id, versions: [{ id: `${id}-v1`, serialNo: id, customer, model: 'model', categoryKey: 'gear_damper', standardType: 'formal', fields: {}, status: 'draft' }], changes: [] } as StandardDetail);

test('category refresh preserves dirty fields; opening and copy/edit identity initialize once', async () => {
  const root = createRoot(document.getElementById('root')!);
  let props = { open: true, categories, initial: null as StandardDetail | null, copySource: null as StandardDetail | null, onClose() {}, onSaved() {} };
  const render = () => act(async () => { root.render(createElement(StandardFormModal, props)); });
  await render();
  const customer = () => document.querySelector<HTMLInputElement>('input[placeholder="客户名称"]')!;
  await act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(customer(), '未保存客户');
    customer().dispatchEvent(new window.Event('input', { bubbles: true }));
  });
  props = { ...props, categories: [...categories] };
  await render();
  assert.equal(customer().value, '未保存客户');
  props = { ...props, copySource: detail('SP1', '复制客户') }; await render();
  assert.equal(customer().value, '复制客户');
  assert.equal(document.querySelector<HTMLInputElement>('#inheritDrawings')?.checked, false);
  assert.equal(document.querySelector<HTMLInputElement>('#inheritDrawings')?.disabled, true);
  assert.equal(document.querySelector<HTMLInputElement>('input[placeholder="如 SP0009-A"]')!.value, 'SP1-副本');
  props = { ...props, initial: detail('SP1', '编辑客户') }; await render();
  assert.equal(customer().value, '编辑客户');
  props = { ...props, initial: detail('SP1', '服务端刷新') }; await render();
  assert.equal(customer().value, '编辑客户');
  props = { ...props, open: false }; await render();
  props = { ...props, open: true }; await render();
  assert.equal(customer().value, '服务端刷新');
  await act(() => root.unmount());
});

test('late categories fill only the empty category and preserve other dirty input', async () => {
  const root = createRoot(document.getElementById('root')!);
  let props = { open: true, categories: [] as StandardCategory[], initial: null, onClose() {}, onSaved() {} };
  const render = () => act(async () => root.render(createElement(StandardFormModal, props)));
  await render();
  const input = document.querySelector<HTMLInputElement>('input[placeholder="客户名称"]')!;
  await act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(input, '异步期间输入');
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
  });
  props = { ...props, categories }; await render();
  assert.equal(input.value, '异步期间输入');
  assert.equal(document.querySelector('.ant-select-content')?.textContent, '齿形');
  props = { ...props, categories: [{ key: 'rack_damper', name: '齿条', fields: [] }, ...categories] }; await render();
  assert.equal(document.querySelector('.ant-select-content')?.textContent, '齿形');
  await act(() => root.unmount());
});

test('copy of a published standard submits explicit drawing source and allows opting out', async () => {
  const {api}=await import('../src/lib/api.ts');
  const originalPost=api.post;
  const submitted:Record<string,unknown>[]=[];
  const source=detail('SP-SOURCE','来源客户');source.versions[0].status='published';
  api.post=(async<T>(_url:string,payload:unknown)=>{submitted.push(payload as Record<string,unknown>);return {data:detail('new','新客户')} as T;}) as typeof api.post;
  const root=createRoot(document.getElementById('root')!);
  try {
    await act(()=>root.render(createElement(StandardFormModal,{open:true,categories,initial:null,copySource:source,directPublish:true,onClose(){},onSaved(){}})));
    const checkbox=document.querySelector<HTMLInputElement>('#inheritDrawings')!;
    assert.equal(checkbox.checked,true);assert.equal(checkbox.disabled,false);
    const submit=()=>[...document.querySelectorAll<HTMLButtonElement>('button')].find(button=>button.textContent==='保存并发布')!;
    await act(()=>submit().click());await act(async()=>{await new Promise(r=>setTimeout(r,30));});
    assert.equal(submitted[0]?.copyDrawingSourceId,source.id);
    await act(()=>checkbox.click());
    await act(()=>submit().click());await act(async()=>{await new Promise(r=>setTimeout(r,30));});
    assert.equal(submitted.length,2);assert.equal(Object.hasOwn(submitted[1],'copyDrawingSourceId'),false);
  } finally {await act(()=>root.unmount());api.post=originalPost;}
});

test('serial edit requires an explicit second save on duplicate, returning preserves input',async()=>{
  const {api,ApiError}=await import('../src/lib/api.ts');
  const original=api.put;
  const root=createRoot(document.getElementById('root')!);
  const current=detail('SP-X','测试客户');
  let saved=0;
  api.put=(async(_url:string,body:Record<string,unknown>)=>{
    assert.equal(body.serialNo,'SP-Y');
    if (!body.duplicateConfirmation) throw new ApiError('核对',409,'STANDARD_DUPLICATE',undefined,
      {token:'check',hits:[{id:'1',serialNo:'SP-Y',customer:'另一个客户',match:'共用料号，客户不同',status:'published'}]});
    assert.equal(body.duplicateConfirmation,'check');
    return {data:current};
  }) as typeof api.put;
  const click=async(text:string)=>{
    await act(()=>[...document.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent===text)!.click());
    await act(async()=>{await new Promise(r=>setTimeout(r,40));});
  };
  try {
    await act(()=>root.render(createElement(StandardFormModal,{open:true,categories,initial:current,directPublish:false,onClose(){},onSaved(){saved++;}})));
    const field=document.querySelector<HTMLInputElement>('#serialNo')!;
    assert.equal(field.disabled,false);
    await act(()=>{
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value')!.set!.call(field,'SP-Y');
      field.dispatchEvent(new window.Event('input',{bubbles:true}));
    });
    await click('保存草稿');
    assert.match(document.body.textContent!,/另一个客户/);
    await click('返回修改');
    assert.equal(saved,0);
    assert.equal(field.value,'SP-Y');
    await click('保存草稿');
    await click('确认继续保存');
    assert.equal(saved,1);
  } finally {await act(()=>root.unmount());api.put=original;}
});
