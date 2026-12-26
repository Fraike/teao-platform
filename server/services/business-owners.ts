import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import { ownerRoles, type OwnerRole } from '../shared/business-owners.ts';
import type { OwnerPreview } from '../../src/types/businessOwners.ts';
import { hasAccess } from '../shared/access.ts';
import { fail, field, obj } from './engineering-change-rules.ts';
import { personName, sampleAdmin, sampleEngineer, type SampleActor } from './sample-workflow.ts';
import type { createSampleStore } from './samples.ts';
import { canDirectRetire } from './standard-retirement-permissions.js';

type Store = ReturnType<typeof createSampleStore>;
type Row = { id: string; number: string; version: number; owner: string; exclude?: string; author?: string; status: string; standardId?: string; versionId?: string };
export type DrawingRef = { id: string; serialNo: string; categoryName: string };
export const sampleRole = (role: OwnerRole) => ['production', 'review', 'shipment'].includes(role);
export function eligibleOwner(role: OwnerRole, user?: SampleActor) {
  if (!user || user.status !== 'active') return false;
  if (sampleRole(role)) return sampleEngineer(user) || sampleAdmin(user);
  if (!hasAccess(user, 'standards')) return false;
  if (role === 'drawings') return hasAccess(user, 'materials') && hasAccess(user, 'product_drawing_manage');
  return role === 'retirement' ? canDirectRetire(user) : hasAccess(user, 'engineering_review');
}

export function pinnedOwner(db: Database.Database, role: string) {
  return (db.prepare('SELECT userId FROM business_owners WHERE role=?').get(role) as {userId:string}|undefined)?.userId;
}

function assignments(db: Database.Database, role: OwnerRole): Row[] {
  if (role === 'standard') return db.prepare(`SELECT v.id,v.serial_no number,v.revision version,v.assigned_reviewer_id owner,
    v.submitted_by_id exclude,v.submitted_by author,v.status,v.standard_id standardId,v.id versionId FROM product_standard_versions v
    JOIN product_standards s ON s.id=v.standard_id WHERE v.status='pending_review' AND v.assigned_reviewer_id<>''
    AND NOT EXISTS (SELECT 1 FROM product_standard_versions n WHERE n.standard_id=v.standard_id AND n.version_no>v.version_no
      AND n.status IN ('draft','pending_review','published','obsolete')) ORDER BY v.id`).all() as Row[];
  if (role === 'retirement') return db.prepare(`SELECT r.id,s.serial_no number,r.revision version,r.reviewer_id owner,
    r.applicant_id exclude,r.status,r.standard_id standardId,r.version_id versionId FROM standard_retirement_requests r
    JOIN product_standards s ON s.id=r.standard_id WHERE r.status='pending' ORDER BY r.id`).all() as Row[];
  if (role === 'drawings') return [];
  if (role === 'review') return db.prepare(`SELECT id,json_extract(body,'$.number') number,json_extract(body,'$.version') version,
    json_extract(body,'$.reviewerId') owner,json_extract(body,'$.makerId') exclude,json_extract(body,'$.status') status
    FROM samples WHERE json_extract(body,'$.status') IN ('pending_review','pending_intake','pending_production','in_production')
    AND json_extract(body,'$.reviewerId') IS NOT NULL ORDER BY id`).all() as Row[];
  // Delegation moves the task but leaves the original intake assignment in place.
  if (role === 'production') return db.prepare(`SELECT DISTINCT s.id,t.number,json_extract(s.body,'$.version') version,
    person.value owner,t.key status,json_extract(s.body,'$.makerId') exclude
    FROM sample_tasks t JOIN samples s ON t.sampleId=s.id
    JOIN json_each(s.body) person ON person.key IN ('intakeId','makerId')
    WHERE t.key IN ('pending_intake','pending_production') AND person.value IS NOT NULL
    ORDER BY s.id,person.value`).all() as Row[];
  const keys = ['pending_shipment'];
  return db.prepare(`SELECT t.sampleId id,t.number,json_extract(s.body,'$.version') version,t.userId owner,t.key status,
    json_extract(s.body,'$.makerId') exclude FROM sample_tasks t JOIN samples s ON t.sampleId=s.id
    WHERE t.key IN (SELECT value FROM json_each(?)) ORDER BY t.sampleId`).all(JSON.stringify(keys)) as Row[];
}

export function createOwners(samples: Store, standards: Database.Database, staff: () => SampleActor[],
  drawings: () => DrawingRef[], logStandard: (id:string, note:string, actor:SampleActor, version:string)=>void) {
  standards.exec('CREATE TABLE IF NOT EXISTS business_owners(role TEXT PRIMARY KEY,userId TEXT NOT NULL)');
  for (const db of [standards, samples.db]) db.exec(`CREATE TABLE IF NOT EXISTS owner_transfers(
    id INTEGER PRIMARY KEY,role TEXT,previous TEXT,recipient TEXT,actor TEXT,reason TEXT,at TEXT,records TEXT,status TEXT)`);
  const initial = staff();
  for (const [role,name] of [['drawings','莫华银'],['standard','邓世艺']]) {
    const matches = initial.filter(u => u.status === 'active' && u.name?.trim() === name);
    if (matches.length === 1) standards.prepare('INSERT OR IGNORE INTO business_owners VALUES (?,?)').run(role,matches[0].id);
  }
  samples.tasks.shipmentDirectory();
  const database = (role: OwnerRole) => sampleRole(role) ? samples.db : standards;
  function plan(role: OwnerRole, source?: string) {
    if (!Object.hasOwn(ownerRoles, role)) fail(400,'请选择交接岗位');
    const db = database(role);
    const users = staff();
    const config = sampleRole(role) ? samples.configuration() : null;
    const shipment = (samples.db.prepare('SELECT userId FROM sample_shipment_owner').get() as {userId:string}|undefined)?.userId;
    const primary = ({production:config?.intakeId, review:config?.reviewerId, shipment,
      drawings:pinnedOwner(standards,'drawings'), standard:pinnedOwner(standards,'standard'), retirement:''})[role] || '';
    const backups = role === 'review' ? config?.backupIds ?? [] : [];
    const all = assignments(db,role);
    const ids = [...new Set([primary,...backups,...(role === 'shipment' ? [] : all.map(row=>row.owner))])].filter(Boolean);
    if (!primary && ['drawings','shipment','standard'].includes(role)) ids.unshift('');
    const from = source ?? ids[0] ?? '';
    if (source !== undefined && !ids.includes(from)) fail(409,'负责人已变化，请重新预览');
    const rows = all.filter(row => role === 'shipment' || row.owner === from);
    const missing = role === 'drawings' ? drawings() : [];
    const defaults: string[] = [];
    if (primary === from && role !== 'retirement' && (from || ids.length)) defaults.push(role === 'standard' ? '标准咨询联系人' : ownerRoles[role] + '负责人');
    if (backups.includes(from)) defaults.push('备用审核人');
    const label = (value:string) => value ? personName(users.find(u=>u.id===value)) || value : '尚未绑定';
    const candidates = users.filter(user => {
      if (user.id === from || !user.wecomUserid?.trim() || !eligibleOwner(role, user)) return false;
      if (role === 'production' && primary === from && !sampleEngineer(user)) return false;
      if (!['standard','retirement','review'].includes(role)) return true;
      return !rows.some(row => row.exclude === user.id ||
        (!row.exclude && row.author && [user.name, user.username].includes(row.author)));
    });
    const revision = createHash('sha256').update(JSON.stringify([role,from,primary,config,rows,missing.map(r=>r.id),
      db.prepare('SELECT MAX(id) FROM owner_transfers').pluck().get()])).digest('hex');
    const preview: OwnerPreview = {role,from,revision,defaults,sources:ids.map(value=>({value,label:label(value)})),
      candidates:candidates.map(u=>({value:u.id,label:label(u.id)})),
      records:[...rows.map(row=>row.number), ...missing.map(r=>r.serialNo)]};
    return { preview, rows, config, primary, candidates, label };
  }

  function transfer(actor: SampleActor, input:unknown) {
    if (!sampleAdmin(actor)) fail(403,'仅管理员可交接');
    const body = obj(input);
    const role = field(body.role,'岗位') as OwnerRole;
    const reason = field(body.reason,'交接原因',500);
    const db = database(role);
    return db.transaction(() => {
      const from = field(body.from,'原负责人',120,true);
      const { preview, rows, config, primary, candidates, label } = plan(role,from);
      if (body.revision !== preview.revision) fail(409,'待办或设置已变化，请重新预览');
      const target = candidates.find(u=>u.id===body.to);
      if (!target) fail(400,'接手账号不可用，请核对权限、企微绑定及本人回避');
      const to = target.id;
      const note = `岗位交接（${label(from)} → ${label(to)}）：${reason}`;
      if (role === 'shipment') {
        db.prepare('INSERT OR REPLACE INTO sample_shipment_owner VALUES(1,?,1)').run(to);
        samples.tasks.reconcileShipments();
      } else if (sampleRole(role)) {
        if (config && preview.defaults.length) {
          const reviewerId = role === 'review' && primary === from ? to : config.reviewerId;
          const backupIds = config.backupIds.map(id=>role === 'review' && id===from ? to : id).filter(id=>id!==reviewerId);
          samples.configure(actor,{intakeId:role === 'production' ? to : config.intakeId,reviewerId,backupIds});
        }
        for (const row of rows) {
          if (role==='production') {
            samples.transferProduction(actor,row.id,row.version,from,to,note);
            continue;
          }
          if (role==='review' && row.status!=='pending_review') {
            samples.transferFutureReviewer(actor,row.id,row.version,to,note);
            continue;
          }
          samples.act(actor,row.id,{version:row.version,action:'reassignReview',userId:to,note});
        }
      } else {
        if (preview.defaults.length) db.prepare('INSERT OR REPLACE INTO business_owners VALUES (?,?)').run(role,to);
        for (const row of rows) {
          const sql = role === 'standard'
            ? "UPDATE product_standard_versions SET assigned_reviewer_id=?,assigned_reviewer_name=?,revision=revision+1 WHERE id=? AND revision=? AND status='pending_review'"
            : "UPDATE standard_retirement_requests SET reviewer_id=?,reviewer_name=?,revision=revision+1 WHERE id=? AND revision=? AND status='pending'";
          if (!db.prepare(sql).run(to,label(to),row.id,row.version).changes) fail(409,'审核任务已变化，请重新预览');
          logStandard(row.standardId!,note,actor,row.versionId!);
        }
      }
      // Replace per-order handoff pushes with one summary. Future reviews keep the current maker's queued message.
      const ids = rows.filter(r=>role==='production' ? r.status==='pending_intake' || r.exclude===from : role!=='review' || r.status==='pending_review').map(r=>r.id);
      if (sampleRole(role)) db.prepare(`UPDATE sample_messages SET status='cancelled' WHERE status='queued'
        AND sampleId IN (SELECT value FROM json_each(?))`).run(JSON.stringify(ids));
      db.prepare('INSERT INTO owner_transfers(role,previous,recipient,actor,reason,at,records,status) VALUES (?,?,?,?,?,?,?,?)')
        .run(role,from,to,actor.id,reason,new Date().toISOString(),JSON.stringify(role==='drawings'?preview.records:rows.map(r=>r.id)),'queued');
      return preview.records.length;
    }).immediate();
  }
  return {transfer, preview:(role: OwnerRole,from?:string)=>plan(role,from).preview,
    drawingOwner:()=>pinnedOwner(standards,'drawings'), database, assignments:(role:OwnerRole)=>assignments(database(role),role)};
}
