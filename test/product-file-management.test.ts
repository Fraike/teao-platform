import assert from 'node:assert/strict';import {test} from 'node:test';
import './standard-frontend-dom.ts';
import {createElement,act} from 'react';import {createRoot} from 'react-dom/client';
import {ProductFileManagement} from '../src/components/ProductDrawings.tsx';
import {api} from '../src/lib/api.ts';
import type {ProductArchive,ProductDrawing} from '../src/types/product.ts';
const product={id:'p',internalNumber:'SP1',standards:[]} as ProductArchive;
const drawing={id:'f',productId:'p',drawingNo:'RD-T001',version:'A1',filename:'T001.pdf',status:'draft',standardIds:[],kind:'pdf',uploadedAt:'2026-10-28T00:00:00Z'} as ProductDrawing;
const wait=()=>act(async()=>{await new Promise(r=>setTimeout(r,50));});
test('management only publishes and retires; confirmation calls publish directly without review',async()=>{
 const original=api.post;const calls:string[]=[];api.post=(async<T>(url:string)=>{calls.push(url);return {ok:true} as T;}) as typeof api.post;
 const root=createRoot(document.getElementById('root')!);let changed=0;
 try{await act(()=>root.render(createElement(ProductFileManagement,{product,drawings:[drawing],onChanged:()=>changed++})));await wait();
 const buttons=[...document.querySelectorAll<HTMLButtonElement>('button')];assert(!buttons.some(b=>/原件|审核|提交/.test((b.textContent||'').replace(/\s/g,''))));
 await act(()=>buttons.find(b=>b.textContent?.replace(/\s/g,'')==='发布')!.click());await wait();assert.equal(calls.length,0);
 await act(()=>[...document.querySelectorAll<HTMLButtonElement>('.ant-popconfirm button')].find(b=>b.classList.contains('ant-btn-primary'))!.click());await wait();
 assert.deepEqual(calls,['/api/products/p/files/f/publish']);assert.equal(changed,1);
 }finally{await act(()=>root.unmount());api.post=original;}
});
test('publish failures remain visible in the management panel',async()=>{
 const original=api.post;api.post=async()=>{throw new Error('文件读取失败：请检查存储');};const root=createRoot(document.getElementById('root')!);
 try{await act(()=>root.render(createElement(ProductFileManagement,{product,drawings:[drawing],onChanged:()=>{}})));await wait();
 await act(()=>[...document.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent?.replace(/\s/g,'')==='发布')!.click());await wait();
 await act(()=>[...document.querySelectorAll<HTMLButtonElement>('.ant-popconfirm button')].find(b=>b.classList.contains('ant-btn-primary'))!.click());await wait();assert.match(document.body.textContent!,/发布失败：文件读取失败/);
 }finally{await act(()=>root.unmount());api.post=original;}
});

test('retired PDF has authenticated preview, full customer data and confirmed restore',async()=>{
 const original=api.post, get=api.get;
 const calls:unknown[]=[];
 api.post=(async(url:string,body:unknown)=>{calls.push([url,body]);return {ok:true};}) as typeof api.post;
 api.get=(async(url:string)=>{calls.push(url);return {data:{pages:1,image:'data:image/png;base64,AA=='}};}) as typeof api.get;
 const root=createRoot(document.getElementById('root')!);
 const old={...drawing,status:'retired' as const,standardIds:['s']};
 const current={...old,id:'new',version:'A2',status:'published' as const};
 try{
   const record={...product,standards:[{id:'s',customer:'完整客户',customerPartNo:'CP-FULL',model:'RD-X',versionNo:2,vehicleModel:'KX11'}]} as ProductArchive;
   await act(()=>root.render(createElement(ProductFileManagement,{product:record,drawings:[old,current],onChanged:()=>{}})));
   const click=async(label:string)=>{await act(()=>[...document.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent?.replace(/\s/g,'')===label)!.click());await wait();};
   await act(()=>document.querySelector<HTMLButtonElement>('[aria-label="查看完整适用范围"]')!.click());await wait();
   assert.match(document.body.textContent!,/CP-FULL/);
   await click('预览');
   assert.equal(calls[0],'/api/products/p/files/f/preview?page=1');
   await act(()=>document.querySelector<HTMLButtonElement>('.ant-modal-close')!.click());await wait();
   await click('重新启用');
   assert.match(document.body.textContent!,/将停用当前版本 A2/);
   await act(()=>document.querySelector<HTMLButtonElement>('.ant-popconfirm .ant-btn-primary')!.click());
   assert.deepEqual(calls[1],['/api/products/p/files/f/restore',{expectedCurrentId:'new'}]);
 }finally{await act(()=>root.unmount());api.post=original;api.get=get;}
});
