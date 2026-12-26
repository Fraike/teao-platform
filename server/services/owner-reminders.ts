import { formatShanghaiDate, isRestDay, readConfig } from '../config.js';
import { shanghaiMinute } from '../shared/push-schedule.ts';
import { isReleaseMaintenance } from './release-maintenance.js';
import { appNotificationStatus, sendWecomAppText } from './wecom-app.ts';
import { recordWecomFailure } from './wecom-delivery-alerts.ts';
import { eligibleOwner, sampleRole, type createOwners, type DrawingRef } from './business-owners.ts';
import { ownerRoles, type OwnerRole } from '../shared/business-owners.ts';
import type { SampleActor, SampleLookup } from './sample-workflow.ts';

const link = '/product-standards?missingDrawings=1';
type Job = { id: number; recipient: string; role: OwnerRole; records: string; previous: string };
export function weeklySlot(now: Date, rest: (day: string)=>boolean) {
  const minute = shanghaiMinute(now.getTime());
  if (minute < '09:00' || minute >= '10:00') return;
  const today = formatShanghaiDate(now);
  if (rest(today)) return;
  const offset = (new Date(today).getUTCDay()+6)%7;
  for (let i=1;i<=offset;i++) if (!rest(formatShanghaiDate(new Date(now.getTime()-i*86400000)))) return;
  return formatShanghaiDate(new Date(now.getTime()-offset*86400000));
}

export function createOwnerReminders(owners:ReturnType<typeof createOwners>, lookup:SampleLookup, missing:()=>DrawingRef[],
  { now=()=>new Date(), rest=(day:string)=>isRestDay(day,readConfig()), send=sendWecomAppText, report=recordWecomFailure }={}) {
  const db = owners.database('drawings');
  db.exec('CREATE TABLE IF NOT EXISTS drawing_weekly(week TEXT PRIMARY KEY, recipient TEXT, at TEXT, status TEXT)');
  for (const store of [db,owners.database('production')]) {
    if (!store.prepare("SELECT 1 FROM pragma_table_info('owner_transfers') WHERE name='claimedAt'").get())
      store.exec('ALTER TABLE owner_transfers ADD COLUMN claimedAt TEXT');
  }
  const pathFor = (role: OwnerRole) => {
    // A delegated order stays on the maker's pending list even after intake changes hands.
    if (role==='production') return '/samples';
    return sampleRole(role)?'/samples?pending=1':role==='drawings'?link:'/product-standards';
  };
  // An interrupted HTTP request may already have reached WeCom. Flag for review, never replay it.
  function recoverInterrupted() {
    const cutoff = new Date(now().getTime()-15*60_000).toISOString();
    for (const scope of ['production','drawings'] as const) {
      const jobs = owners.database(scope).prepare(`UPDATE owner_transfers SET status='uncertain'
        WHERE status='sending' AND COALESCE(claimedAt,at)<=? RETURNING *`).all(cutoff) as Job[];
      for (const job of jobs) report({key:'handoff:'+scope+':'+job.id,module:ownerRoles[job.role],
        subject:'岗位交接',recipientId:job.recipient,status:'uncertain',link:pathFor(job.role)});
    }
    const weeks = db.prepare(`UPDATE drawing_weekly SET status='uncertain'
      WHERE status='sending' AND at<=? RETURNING week,recipient`).all(cutoff) as {week:string;recipient:string}[];
    for (const row of weeks) report({key:'drawing:'+row.week,module:ownerRoles.drawings,
      subject:'每周缺图纸提醒',recipientId:row.recipient,status:'uncertain',link});
  }
  let snapshot: {count:number;description:string;time:string}|undefined;
  function refresh() {
    const rows = missing();
    const totals = new Map<string,number>();
    for (const row of rows) totals.set(row.categoryName,(totals.get(row.categoryName)??0)+1);
    const description = [...totals].map(([name,count])=>name+' '+count+' 份').join('、');
    if (description!==snapshot?.description) snapshot={description,count:rows.length,time:now().toISOString()};
    return snapshot!;
  }
  function pending(user: SampleActor) {
    if (!snapshot?.count) return [];
    const id = owners.drawingOwner();
    if (user.id !== id && user.role !== 'admin') return [];
    const owner = id ? lookup(id) : undefined;
    const available = eligibleOwner('drawings',owner ?? undefined);
    if ((!available || !owner?.wecomUserid) && user.role === 'admin' && (!available || user.id!==id)) return [{id:'drawing:owner',type:'missing_drawing',title:'请设置图纸维护负责人',
      description:'请核对账号、企微绑定、产品标准与图纸管理权限',time:snapshot.time,link:'/system-settings'}];
    if (!available || user.id!==id) return [];
    return [{id:'drawing:missing', type:'missing_drawing', title:'产品标准缺图纸 '+snapshot.count+' 份',
      description:snapshot.description,time:snapshot.time,link}];
  }

  async function deliver(role:OwnerRole, id:string, key:string, path:string, message:string, current:()=>boolean) {
    const user = lookup(id);
    const bound = user?.wecomUserid;
    let status = 'sent';
    let failure:unknown;
    if (!current()) return 'cancelled';
    if (!eligibleOwner(role,user ?? undefined)) status='inactive';
    else if (!bound) status='unbound';
    else try {
      await send(bound,message+'\nhttps://teao.work'+path,{shouldSend:()=>{
        const live = lookup(id);
        return !isReleaseMaintenance() && live?.wecomUserid===bound && eligibleOwner(role,live) && current();
      }},sampleRole(role)?'samples':'standardReview');
    } catch (error) { status=appNotificationStatus(error); failure=error; }
    if (!['sent','cancelled','disabled'].includes(status)) report({key,module:ownerRoles[role],subject:message.split('\n')[0],
      recipientId:id,status,error:failure,link:path});
    return status;
  }
  async function weekly(week:string) {
    const id = owners.drawingOwner();
    if (!id || !snapshot?.count) return;
    const start = new Date(formatShanghaiDate(now())+'T09:00:00+08:00').toISOString();
    const merged = db.prepare(`SELECT status FROM owner_transfers WHERE role='drawings' AND recipient=?
      AND (status IN ('queued','sending') OR (claimedAt>=? AND status<>'cancelled'))
      ORDER BY id DESC LIMIT 1`).get(id,start) as {status:string}|undefined;
    if (merged?.status==='queued' || merged?.status==='sending') return;
    const claimed=db.prepare("INSERT OR IGNORE INTO drawing_weekly VALUES(?,?,?,?)")
      .run(week,id,now().toISOString(),merged?'merged':'sending');
    if (!claimed.changes || merged) return;
    const message = `【产品标准缺图纸 ${snapshot.count} 份】请核对料号，补齐并发布适用的 PDF 图纸。\n${snapshot.description}`;
    const status = await deliver('drawings',id,'drawing:'+week,link,message,()=>owners.drawingOwner()===id && Boolean(snapshot?.count));
    db.prepare("UPDATE drawing_weekly SET status=? WHERE week=? AND status='sending'").run(status,week);
  }
  async function handoffs(scope:'drawings'|'production') {
    const d = owners.database(scope);
    const job = d.prepare(`UPDATE owner_transfers SET status='sending',claimedAt=? WHERE id=(
      SELECT id FROM owner_transfers WHERE status='queued' ORDER BY id LIMIT 1) RETURNING *`).get(now().toISOString()) as Job|undefined;
    if (!job) return;
    const {id,recipient,role} = job;
    const ids = new Set<string>(JSON.parse(job.records));
    const path = pathFor(role);
    const current = () => {
      if (role==='drawings') return owners.drawingOwner()===recipient && Boolean(snapshot?.count);
      if (ids.size) return owners.assignments(role).some(r=>r.owner===recipient && ids.has(r.id));
      return owners.preview(role).sources.some(s=>s.value===recipient);
    };
    const message = role==='drawings' && snapshot
      ? `【岗位交接 · 图纸维护】产品标准缺图纸 ${snapshot.count} 份，请补齐并发布适用的 PDF 图纸。\n${snapshot.description}`
      : `【岗位交接 · ${ownerRoles[role]}】交接时涉及 ${ids.size} 项，请查看${role==='production'?'样品寄送清单':'当前待办'}。`;
    const status = await deliver(role,recipient,'handoff:'+scope+':'+id,path,message,current);
    d.prepare("UPDATE owner_transfers SET status=? WHERE id=? AND status='sending'").run(status,id);
  }
  let running = false;
  async function run() {
    if (running || isReleaseMaintenance()) return;
    running=true;
    try {
      recoverInterrupted();
      await handoffs('production');
      // Never send a previously cached count after a read failure.
      try { refresh(); }
      catch (error) {
        snapshot = undefined;
        throw error;
      }
      await handoffs('drawings');
      const week=weeklySlot(now(),rest);
      if (week) await weekly(week);
    } finally { running=false; }
  }
  return {pending, run, wake:()=>void run().catch(()=>console.error('[owners] 交接或图纸提醒检查失败'))};
}
