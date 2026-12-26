import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import { columnUnit, parseStandardTorque, torqueFields } from '../shared/standard-torque.ts';
import { standardBusinessFields } from './standard-fields.js';
import type { StandardDuplicate, StandardDuplicateWarning } from '../../src/types/standard.ts';

interface Entry {
  serialNo:string; customer:string; model:string; categoryKey:string; fields:Record<string,string>;
}
type Candidate = Omit<Entry,'fields'> & {id:string; revision:number; status:string; fields:string};
const normalize = (value:string) => value.normalize('NFKC').trim().replace(/\s+/g,' ').toUpperCase();
const customerKey = (name:string) => normalize(name).replace(/[▲*]+$/,'').trim();

function specs(category:string, fields:Record<string,string>) {
  const values = standardBusinessFields(category,fields) as Record<string,string>;
  return JSON.stringify(Object.keys(values).sort().flatMap(key=>{
    const text = String(values[key] ?? '').trim();
    if (!text || ['remark','remarks','import_note'].includes(key)) return [];
    const torque = torqueFields.includes(key) && parseStandardTorque(text);
    return [[key, torque ? [torque.mode,Number(torque.first),Number(torque.second),torque.unit || columnUnit(category)] : normalize(text)]];
  }));
}

export function duplicateWarning(db:Database.Database, id:string, entry:Entry, identity=id): StandardDuplicateWarning | undefined {
  const serial = normalize(entry.serialNo), customer = customerKey(entry.customer);
  const model = normalize(entry.model), signature = specs(entry.categoryKey,entry.fields);
  const candidates = db.prepare(`SELECT id, revision, serial_no serialNo,customer,model,category_key categoryKey,fields,status
    FROM product_standard_versions WHERE status IN ('published','pending_review','draft')
    AND standard_id<>? ORDER BY id`).iterate(id) as Iterable<Candidate>;
  const hits:StandardDuplicate[]=[];
  for (const row of candidates) {
    const sameNumber = normalize(row.serialNo)===serial;
    const sameCustomer = customerKey(row.customer)===customer;
    if (!sameNumber && !sameCustomer) continue;
    let fields: Record<string,string>;
    try { fields = JSON.parse(row.fields || '{}') ?? {}; }
    catch { fields = {}; }
    const sameSpec = row.categoryKey===entry.categoryKey && normalize(row.model)===model && specs(row.categoryKey,fields)===signature;
    if (!sameNumber && !sameSpec) continue;
    const match = !sameNumber ? '同客户、同规格，料号不同' : !sameCustomer ? '共用料号，客户不同'
      : sameSpec ? '同料号、同客户、同规格' : '同料号、同客户，规格不同';
    hits.push({id:row.id,revision:row.revision,serialNo:row.serialNo,customer:row.customer,model:row.model,
      torque:String(fields.torque_standard || fields.actual_torque || '—'),status:row.status,match,exact:sameNumber && sameCustomer && sameSpec});
  }
  if (!hits.length) return;
  hits.sort((a,b)=>Number(b.exact)-Number(a.exact));
  const token=createHash('sha256').update(JSON.stringify([identity,entry,hits])).digest('hex');
  return {token,hits};
}
