import assert from 'node:assert/strict';
import { identifyProductSeries, groupProductSeries, groupFinishedProductModels } from '../src/lib/productSeries.ts';
import { PRODUCT_CATEGORY_IDS as catalogIds } from '../server/shared/product-classification.ts';
import type { ProductArchive } from '../src/types/product.ts';
const p = (name: string, id=name): ProductArchive => ({id,internalNumber:id,name,model:'12-18',categoryId:'gear',category:'齿轮',group:'finished',kingdeeId:id,material:null,unit:'',standards:[],issues:[],drawingCount:0,productionAvailable:true});
for (const [name, expected] of [['RD-T001-15','T001'],['RD-V109-0.5','V109'],['RD-T010A-80','T010A'],['RD-V112-25-CW','V112-CW'],['RD-V112-25-CCW','V112-CCW'],['RD-10右','10右']]) assert.equal(identifyProductSeries(p(name)).name,expected);
assert(identifyProductSeries(p('EAE0-042017-1000')).pending);
const standardOnly={...p('未命名'),kingdeeId:null,standards:['RD-T001-80','RD-T001-15'].map(model=>({id:model,serialNo:'SP',model,customer:'',customerPartNo:'',categoryKey:'gear_damper',categoryName:'齿轮',versionNo:1,fields:{}}))} as ProductArchive;
assert.equal(identifyProductSeries(standardOnly).name,'T001');
assert(identifyProductSeries({...standardOnly,standards:[{model:'RD-T001-15'},{model:'RD-T002-30'}]} as ProductArchive).pending);
const rows=[p('RD-T001-15'),p('RD-T001-80'),p('RD-T001-15'),{...p('RD-T001-15','other'),categoryId:'barrel'}];
assert.equal(groupProductSeries(rows).length,2);
assert.equal(groupProductSeries(rows).find(g=>g.key==='gear:T001')!.products.length,2);
assert.equal(groupProductSeries([...rows,p('RD-T001-120')]).find(g=>g.key==='gear:T001')!.models.length,3);
assert.equal(groupProductSeries([...rows,p('RD-T999-10')]).length,3);
console.log('product series grouping passed');
const { SERIES_CATEGORY_IDS, productSpecification } = await import('../src/lib/productSeries.ts');
assert.equal(SERIES_CATEGORY_IDS.length,6);
assert(!SERIES_CATEGORY_IDS.includes('2314560542703938560'));
for (const categoryId of SERIES_CATEGORY_IDS) {
 const group=groupProductSeries([{...p('RD-T001-15'),categoryId},{...p('RD-T001-80'),categoryId}]);
 assert.equal(group.length,1);assert.equal(group[0].name,'T001');
}
assert.equal(productSpecification({...standardOnly, standards:[{...standardOnly.standards[0],fields:{test_standard:'实际范围'}}]}),'实际范围');
assert.equal(productSpecification({...standardOnly,standards:[]}), '未维护');
const { filterProductArchives } = await import('../src/lib/productCategoryFilters.ts');
assert.equal(filterProductArchives([standardOnly],{search:'RD-T001-80',scope:'all'}).length,1);
assert.equal(filterProductArchives([standardOnly],{search:'T001',scope:'all'}).length,1);
assert.equal(groupProductSeries(filterProductArchives([p('RD-T001-15'),{...p('RD-T001-80'),drawingCount:1}],{search:'',scope:'missing'}))[0].products.length,1);
assert.deepEqual(groupProductSeries(['RD-V109-1.0','RD-T010A-80','RD-T002-20','RD-T0012-50','RD-T010-40','RD-T001-15','特殊商品'].map(name=>p(name))).map(g=>g.name), ['T001','T002','T010','T010A','T0012','V109','特殊商品']);
assert.deepEqual(groupProductSeries([p('RD-T001-100'),p('RD-T001-15'),p('RD-T001-80')])[0].products.map(p=>p.name),['RD-T001-15','RD-T001-80','RD-T001-100']);


const finished = (name: string, categoryId: string = catalogIds.gear): ProductArchive =>
  ({...p(name), categoryId, category:categoryId});
const list = groupFinishedProductModels([
  ...['RD-T001-15','RD-T001-45','T001-15-45','RD-T001-100','RD-T001-12.5-45.5'].map(name=>finished(name)),
  finished('RD-T010'), finished('RD-T010A-80'), finished('RD-V112-25-CW'), finished('RD-V112-25-CCW'),
  finished('RD-10右'), finished('RD-10左'), finished('EAE0-042017-1000'),
  finished('RD-T001-15',catalogIds.barrel), finished('马桶座盖-X2',catalogIds.sanitary),
  {...finished('已停用'), productionAvailable:false}, {...finished('半成品'),group:'semi'},
]);
assert.deepEqual(list.find(group=>group.categoryId===catalogIds.gear)?.models,
  ['EAE0-042017-1000','RD-10右','RD-10左','RD-T001','RD-T010','RD-T010A','RD-V112-CCW','RD-V112-CW']
    .sort((a,b)=>a.localeCompare(b,'zh-CN',{numeric:true})));
assert.deepEqual(list.find(group=>group.categoryId===catalogIds.barrel)?.models,['RD-T001']);
assert.deepEqual(list.find(group=>group.categoryId===catalogIds.sanitary)?.models,['马桶座盖-X2']);

const compoundModels = groupFinishedProductModels([
  ...['RD07- T15-300','RD07-T15-450','RD07-T15','RD07-T15-300-CW','RD07-T15-300-CCW'].map(name=>finished(name)),
  ...['RD-T180A-8N','RD-T180A-10牛','RD-T180A-13 牛','RD-T180A','RD-T180A-8N-CW'].map(name=>finished(name,catalogIds.sync)),
  ...['RD-12-5N','RD-12-8N','RD-12','RD-02','RD-02-1','RD-10-右','RD-10-左','RD07- T15-300'].map(name=>finished(name,catalogIds.lock)),
]);
const modelsFor = (categoryId: string) => compoundModels.find(group=>group.categoryId===categoryId)?.models;
assert.deepEqual(modelsFor(catalogIds.gear),['RD07-T15','RD07-T15-CCW','RD07-T15-CW']);
assert.deepEqual(modelsFor(catalogIds.sync),['RD-T180A','RD-T180A-CW']);
assert.deepEqual(new Set(modelsFor(catalogIds.lock)),new Set(['RD-12','RD-02','RD-02-1','RD-10-右','RD-10-左','RD07-T15']));

const rootModels = groupFinishedProductModels([
  finished('RD-T015-300', catalogIds.finished),
  finished('RD-T015-300', catalogIds.gear),
  finished('RD-T015B-300', catalogIds.gear),
]);
assert.deepEqual(rootModels.find(group=>group.categoryId===catalogIds.finished)?.models,['RD-T015']);
assert.deepEqual(rootModels.find(group=>group.categoryId===catalogIds.gear)?.models,['RD-T015','RD-T015B']);
