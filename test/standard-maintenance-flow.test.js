import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync} from 'node:fs';import os from 'node:os';import path from 'node:path';import {test} from 'node:test';
const directory=mkdtempSync(path.join(os.tmpdir(),'standard-maintenance-flow-'));
process.env.DATA_DIR=directory;process.env.PRODUCTION_CONFIG_PATH=path.join(directory,'production.json');
const s=await import('../server/services/standard-store.js');s.initDB();
const admin={id:'admin',name:'管理员',role:'admin'};
const editor={id:'editor',name:'校对员',role:'user',status:'active',permissions:['engineering_submit','engineering_maintain']};
const other={id:'other',name:'其他人',role:'user',status:'active',permissions:['engineering_submit']};
const expected=d=>({versionId:d.versions[0].id,revision:d.versions[0].revision});
const input=serial=>({serialNo:serial,categoryKey:'gear_damper',customer:'客户',model:'型号',fields:{test_standard:'12-18'}});
const mode=enabled=>writeFileSync(path.join(directory,'standard-maintenance.json'),JSON.stringify({enabled,revision:1,updatedAt:'',updatedBy:'test'}));

test('maintenance publishes authorized edits with history, no reviewer and no new announcements',()=>{
  mode(true);let d=s.createStandard(input('MAINT-1'),admin);const before=expected(d);
  const count=s.getDB().prepare('SELECT COUNT(*) n FROM standard_publication_outbox').get().n;
  d=s.updateStandard(d.id,{...expected(d),maintenance:true,fields:{test_standard:'20-30'}},editor);
  assert.equal(d.versions[0].status,'published');assert.equal(d.versions[0].updatedById,editor.id);
  assert.equal(d.versions[0].reviewedById,'');assert.equal(d.versions[0].reviewedBy,'');
  assert.equal(d.versions[1].status,'archived');assert.equal(d.versions[1].fields.test_standard,'12-18');
  assert.equal(s.getStandard(d.id,{onlyPublished:true}).versions[0].fields.test_standard,'20-30');
  assert.ok(d.changes.some(c=>c.description.includes('校对更新')&&c.description.includes('免审核')));
  assert.ok(d.changes.some(c=>c.fieldKey==='test_standard'&&c.author==='校对员'));
  assert.equal(s.getDB().prepare('SELECT COUNT(*) n FROM standard_publication_outbox').get().n,count);
  assert.throws(()=>s.updateStandard(d.id,{...before,maintenance:true,fields:{}},editor),e=>e.status===409);
});

test('mode, permission, ownership, original publication and pending states are enforced',()=>{
  mode(true);let d=s.createStandard(input('MAINT-2'),admin);
  for(const actor of [other,{...editor,permissions:['engineering_maintain']},{...editor,status:'pending'},admin])assert.throws(()=>s.updateStandard(d.id,{...expected(d),maintenance:true,fields:{}},actor),e=>e.status===403);
  mode(false);assert.throws(()=>s.updateStandard(d.id,{...expected(d),maintenance:true,fields:{}},editor),e=>e.status===403);
  mode(true);
  d=s.updateStandard(d.id,{...expected(d),fields:{test_standard:'30-40'}},other);
  assert.throws(()=>s.updateStandard(d.id,{...expected(d),maintenance:true,fields:{}},editor),e=>e.status===409);
  d=s.discardDraftStandard(d.id,expected(d),other);
  d=s.updateStandard(d.id,{...expected(d),fields:{test_standard:'40-50'}},editor);
  d=s.updateStandard(d.id,{...expected(d),maintenance:true,fields:{test_standard:'50-60'}},editor);
  assert.equal(d.versions[0].status,'published');
  d=s.updateStandard(d.id,{...expected(d),fields:{test_standard:'60-70'}},editor);
  d=s.submitStandard(d.id,editor,expected(d));
  assert.throws(()=>s.updateStandard(d.id,{...expected(d),maintenance:true,fields:{}},editor),e=>e.status===409);
  const fresh=s.createStandard(input('MAINT-NEW'),editor);
  assert.equal(fresh.versions[0].status,'draft');
  assert.throws(()=>s.updateStandard(fresh.id,{...expected(fresh),maintenance:true,fields:{}},editor),e=>e.status===409);
  assert.throws(()=>s.createStandard({...input('MAINT-SPOOF'),maintenance:true},editor),e=>e.status===400);
  let stopped=s.createStandard(input('MAINT-STOPPED'),admin);
  stopped=s.retireStandard(stopped.id,{...expected(stopped),reason:'停用测试'},admin);
  assert.throws(()=>s.updateStandard(stopped.id,{...expected(stopped),maintenance:true,fields:{}},editor),e=>e.status===409);
  let removed=s.createStandard(input('MAINT-DELETED'),editor);
  const old=expected(removed);s.discardDraftStandard(removed.id,old,editor);
  assert.throws(()=>s.updateStandard(removed.id,{...old,maintenance:true,fields:{}},editor),e=>e.status===409);
  const valid=s.createStandard(input('MAINT-INVALID'),admin);
  assert.throws(()=>s.updateStandard(valid.id,{...expected(valid),maintenance:true,fields:{grease_amount_g:'0.5'}},editor),e=>e.status===400);
  assert.equal(s.getStandard(valid.id).versions[0].revision,valid.versions[0].revision);
});

test('legacy torque survives unrelated changes but new invalid ranges are rejected', () => {
  const original = s.createStandard(input('LEGACY-TORQUE'), admin);
  const fields = { torque_standard: '15gf.cm gf.cm', test_standard: '10gf.cm-20gf.cm' };
  s.getDB().prepare('UPDATE product_standard_versions SET fields=? WHERE id=?')
    .run(JSON.stringify(fields), original.versions[0].id);
  const updated = s.updateStandard(original.id, { ...expected(original), customer: '客户改名', fields }, admin);
  assert.deepEqual(updated.versions[0].fields, fields);
  assert.throws(() => s.updateStandard(original.id, { ...expected(updated), fields: { ...fields, test_standard: '20-10' } }, admin), /下限/);
  assert.throws(() => s.createStandard({ ...input('INVALID-UNIT'), fields }, admin), /单位/);
});

test('cord versions split labelled springs and merge notes without rewriting history', () => {
  const legacy = { spring: '0.85*140*23圈无声冬季标准弹簧：0.85*140*24.5圈无声',
    axis_core: '轴芯2\n轴芯4', pull_cord: '183MM', remark: '原备注', import_note: '原备注\n绳扣36MM放在外面' };
  const d = s.createStandard({ ...input('CORD-1'), categoryKey: 'air_pull_cord', fields: legacy }, admin);
  const current = d.versions[0];
  assert.deepEqual(current.fields, { spring: '0.85*140*23圈无声', winter_spring: '0.85*140*24.5圈无声',
    axis_core: legacy.axis_core, pull_cord: legacy.pull_cord, remark: '原备注\n绳扣36MM放在外面' });
  const definitions = s.listCategories().find(c => c.key === 'air_pull_cord').fields.map(f => f.key);
  assert.equal(definitions.filter(k => k.startsWith('winter_')).join(','), 'winter_test_standard,winter_spring');
  assert(!definitions.includes('import_note'));
  assert(s.listCategories().find(c => c.key === 'gear_damper').fields.some(f => f.key === 'import_note'));
  const next = s.updateStandard(d.id, { ...expected(d), fields: { ...current.fields, winter_spring: '25圈' } }, admin);
  assert.equal(next.versions[0].fields.winter_spring, '25圈');
  assert.equal(next.versions[1].fields.winter_spring, current.fields.winter_spring);
  assert.deepEqual(JSON.parse(s.getDB().prepare('SELECT fields FROM product_standard_versions WHERE id=?').get(current.id).fields), legacy);
  assert.equal(next.changes.filter(c => c.fieldKey === 'remark').length, 0);
});

test('import preview locates bad torque and dates, and confirmation revalidates before writing', async () => {
  const good = { ...input('SP9088-C'), categoryKey:'rack_damper', sourceSheet:'齿条阻尼器', sourceRow:38,
    fields:{winter_test_standard:'100-140（时效11月1日-3月15日）'} };
  const preview = s.previewStandardImport([good],admin);
  assert.ok(preview.token);
  for (const [key, value, message] of [
    ['torque_standard', '45-35', /扭矩标准.*下限/],
    ['test_standard', '10gf.cm gf.cm', /测试标准.*单位/],
    ['winter_test_standard', '100-140（时效2月30日-3月15日）', /冬季测试标准.*日期不存在/],
    ['winter_spring', '24圈（时效11.1-3.15）', /冬季弹簧.*时效/],
  ]) {
    const invalid = { ...good, fields:{[key]:value} };
    const result = s.previewStandardImport([invalid],admin);
    assert.equal(result.token,null);
    assert.match(result.errors[0].message,/齿条阻尼器 第38行，SP9088-C/);
    assert.match(result.errors[0].message,message);
    await assert.rejects(s.confirmStandardImport([invalid],admin,preview.token), /无效记录/);
  }
  assert.equal(s.getDB().prepare('SELECT COUNT(*) n FROM product_standards WHERE serial_no=?').get(good.serialNo).n,0);
});
