import assert from 'node:assert/strict';
import { test } from 'node:test';
import Database from 'better-sqlite3';
import { createSampleStore } from '../server/services/samples.ts';
import { createOwners } from '../server/services/business-owners.ts';
import { createOwnerReminders, weeklySlot } from '../server/services/owner-reminders.ts';

function fixture() {
  const people=['管理员','符立超','邓世艺','莫华银','接手人','无绑定'].map((name,i)=>({
    id:String(i),name,role:i?'user':'admin',status:'active',wecomUserid:i===5?'':'wx'+i,
    permissions:['samples_access','samples_engineering','samples_sales','materials','standards','product_drawing_manage','engineering_review','engineering_retire'],
  }));
  const [admin,maker,reviewer,owner,next]=people;
  const lookup=(id:string)=>people.find(u=>u.id===id);
  const db=new Database(':memory:');
  db.exec(`CREATE TABLE product_standards(id TEXT,serial_no TEXT);
    CREATE TABLE product_standard_versions(id TEXT,standard_id TEXT,version_no INTEGER,status TEXT,revision INTEGER,
      assigned_reviewer_id TEXT,assigned_reviewer_name TEXT,submitted_by_id TEXT,submitted_by TEXT,serial_no TEXT);
    CREATE TABLE standard_retirement_requests(id TEXT,standard_id TEXT,version_id TEXT,applicant_id TEXT,reviewer_id TEXT,reviewer_name TEXT,status TEXT,revision INTEGER);`);
  const samples=createSampleStore(new Database(':memory:'),lookup,undefined,undefined,()=>people);
  samples.configure(admin,{intakeId:maker.id,reviewerId:reviewer.id,backupIds:[]});
  const rows=Array.from({length:72},(_,i)=>({id:String(i),serialNo:'SP'+i,categoryName:i<43?'卫浴':'其他'}));
  const owners=createOwners(samples,db,()=>people,()=>rows,()=>{});
  const sent:string[]=[];
  const worker=()=>createOwnerReminders(owners,lookup,()=>rows,{now:()=>new Date('2026-12-28T01:00:00Z'),
    rest:()=>false, send:async(id,msg,options)=>{assert.ok(options?.shouldSend?.());sent.push(id+msg);}});
  const order=()=>samples.create(admin,{salesId:maker.id,customer:'客户',recipient:{name:'收件人',phone:'13800138000'},
    dueOn:'2026-12-30',items:[{model:'RD-T015',quantity:1}]});
  return {admin,maker,owner,reviewer,next,owners,worker,rows,sent,samples,order,db};
}

test('weekly drawings follow Shanghai workdays, deduplicate across restarts, clear when complete',async()=>{
  const rest=(d:string)=>d==='2026-12-28';
  assert.equal(weeklySlot(new Date('2026-12-28T01:00Z'),rest),undefined);
  assert.equal(weeklySlot(new Date('2026-12-29T00:59Z'),rest),undefined);
  assert.equal(weeklySlot(new Date('2026-12-29T01:00Z'),rest),'2026-12-28');
  assert.equal(weeklySlot(new Date('2026-12-30T01:00Z'),rest),undefined);
  const {worker,rows,owner,next,sent,owners,admin}=fixture();
  const w=worker();
  await w.run(); await worker().run();
  assert.equal(sent.length,1);
  assert.match(sent[0],/wx3.*72 份.*\n卫浴 43 份、其他 29 份.*\n.*missingDrawings=1/);
  assert.equal(w.pending(owner).length,1);
  assert.equal(w.pending(next).length,0);
  const plan=owners.preview('drawings');
  assert.ok(!plan.candidates.some(c=>c.value==='5'));
  const input={...plan,to:next.id,reason:'岗位调整'};
  assert.throws(()=>owners.transfer(owner,input),{status:403});
  assert.throws(()=>owners.transfer(admin,{...input,reason:' '}),{status:400});
  owners.transfer(admin,input);
  assert.equal(w.pending(owner).length,0);
  assert.equal(w.pending(next).length,1);
  await w.run();
  assert.equal(sent.length,2);
  assert.match(sent[1],/^wx4/);
  rows.length=0;
  await w.run();
  assert.equal(w.pending(next).length,0);
});

test('sample transfer rechecks preview and preserves completed signatures and deadlines',async()=>{
  const {samples,order,admin,owners,maker,reviewer,next,owner,worker,sent}=fixture();
  const stale=owners.preview('production');
  const first=order();
  assert.throws(()=>owners.transfer(admin,{...stale,to:next.id,reason:'调岗'}),{status:409});
  const change=(role:'production'|'review'|'shipment',to:string)=>owners.transfer(admin,{...owners.preview(role),to,reason:'调岗'});
  change('production',next.id);
  assert.equal(samples.pending(maker).total,0);
  assert.equal(samples.pending(next).total,1);
  assert.equal(order().makerId,next.id);
  change('review',owner.id);
  const updated=samples.detail(admin,first.id);
  assert.equal(updated.reviewerId,owner.id);
  const done=samples.act(next,first.id,{action:'finishProduction',items:[{categoryKey:'gear_damper'}],version:updated.version,confirm:true});
  assert.throws(()=>change('review',next.id),{status:400});
  change('review',reviewer.id);
  const review=samples.detail(admin,first.id);
  assert.ok(review.version>done.version);
  const approved=samples.act(reviewer,first.id,{action:'approve',version:review.version,confirm:true});
  change('shipment',owner.id);
  assert.equal(samples.pending(owner).total,1);
  const shipped=samples.detail(admin,first.id);
  assert.equal(shipped.dueOn,first.dueOn);
  assert.deepEqual(shipped.history,approved.history);
  const w=worker();
  for(let i=0;i<6;i++) await w.run();
  assert.equal(sent.filter(m=>m.includes('样品寄出')).length,1);
});

test('standard review and retirement transfer separately and exclude the applicant',()=>{
  const {db,owners,admin,next,maker}=fixture();
  db.exec(`INSERT INTO product_standards VALUES ('a','A'),('b','B');
    INSERT INTO product_standard_versions VALUES ('v','a',1,'pending_review',1,'2','邓世艺','1','符立超','A');
    INSERT INTO standard_retirement_requests VALUES ('r','b','v2','1','2','邓世艺','pending',1)`);
  for (const role of ['standard','retirement'] as const) {
    const plan=owners.preview(role);
    assert.equal(plan.records.length,1);
    assert.throws(()=>owners.transfer(admin,{...plan,to:maker.id,reason:'交接'}),{status:400});
    owners.transfer(admin,{...plan,to:next.id,reason:'交接'});
    assert.equal(owners.assignments(role)[0].owner,next.id);
    assert.equal(owners.assignments(role)[0].version,2);
  }
});

test('delivery failure keeps the drawing task, no automatic duplicate, no live messages',async()=>{
  const {owners,rows,owner}=fixture();
  const reports:string[]=[];
  const worker=createOwnerReminders(owners,id=>id===owner.id?owner:null,()=>rows,{
    now:()=>new Date('2026-12-28T01:00:00Z'),rest:()=>false,
    send:async()=>{throw new Error('offline');},report:alert=>{reports.push(alert.status);},
  });
  await worker.run();
  await worker.run();
  assert.deepEqual(reports,['failed']);
  assert.equal(worker.pending(owner).length,1);
});

test('assignment failure rolls back defaults, actions and notifications together',()=>{
  const {samples,owners,admin,maker,next,order}=fixture();
  order(); order();
  samples.db.exec(`CREATE TRIGGER simulate_error BEFORE UPDATE ON samples WHEN OLD.seq=2
    BEGIN SELECT RAISE(ABORT,'test rollback'); END`);
  assert.throws(()=>owners.transfer(admin,{...owners.preview('production'),to:next.id,reason:'调岗'}),/test rollback/);
  assert.equal(samples.configuration()?.intakeId,maker.id);
  assert.equal(samples.pending(maker).total,2);
  assert.equal(samples.pending(next).total,0);
  assert.equal(samples.db.prepare('SELECT COUNT(*) FROM owner_transfers').pluck().get(),0);
});

test('delegated orders transfer intake and maker independently without swallowing the maker notification',()=>{
  for (const intakeOnly of [true,false]) {
    const {samples,owners,order,admin,maker,owner,next}=fixture();
    const row=order();
    samples.act(maker,row.id,{action:'delegateProduction',version:row.version,userId:owner.id,note:'分派'});
    const plan=owners.preview('production',intakeOnly?maker.id:owner.id);
    assert.deepEqual(plan.records,[row.number]);
    owners.transfer(admin,{...plan,to:next.id,reason:'调岗'});
    const updated=samples.detail(admin,row.id);
    assert.equal(updated.intakeId,intakeOnly?next.id:maker.id);
    assert.equal(updated.makerId,intakeOnly?owner.id:next.id);
    assert.equal(samples.detail(maker,row.id).actions.includes('delegateProduction'),!intakeOnly);
    assert.equal(samples.pending(owner).total,intakeOnly?1:0);
    assert.equal(samples.pending(next).total,intakeOnly?0:1);
    if(intakeOnly) assert.ok(samples.db.prepare("SELECT 1 FROM sample_messages WHERE userId=? AND status='queued'").get(owner.id));
  }
});

test('drawing handoff covers weekly slot even across restart',async()=>{
  const {owners,admin,next,worker,sent}=fixture();
  owners.transfer(admin,{...owners.preview('drawings'),to:next.id,reason:'调岗'});
  await worker().run();
  await worker().run();
  assert.equal(sent.length,1);
  assert.match(sent[0],/^wx4.*岗位交接.*缺图纸 72 份/);
});

test('interrupted deliveries alert once without replay or touching recent claims',async()=>{
  const {owners,rows,db,samples}=fixture();
  const alerts:string[]=[];
  const w=createOwnerReminders(owners,()=>null,()=>rows,{now:()=>new Date('2026-12-28T01:00Z'),
    rest:()=>false,report:r=>{alerts.push(r.status);},send:async()=>{assert.fail('unexpected resend');}});
  db.exec("INSERT INTO drawing_weekly VALUES('2026-12-28','3','2026-12-28T00:00:00.000Z','sending')");
  samples.db.exec(`INSERT INTO owner_transfers(role,recipient,at,status,claimedAt) VALUES
    ('production','1','2026-12-28T00:00:00.000Z','sending',NULL),
    ('production','1','2026-12-28T00:00:00.000Z','sending','2026-12-28T00:59:00.000Z')`);
  await w.run(); await w.run();
  assert.deepEqual(alerts,['uncertain','uncertain']);
  assert.equal(samples.db.prepare("SELECT COUNT(*) FROM owner_transfers WHERE status='sending'").pluck().get(),1);
});
