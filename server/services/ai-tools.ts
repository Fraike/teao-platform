import type { AiReader, AiToolResult } from '../../src/types/ai.ts';
export const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const rows = (value: unknown) => Array.isArray(value) ? value.map(object) : [];
const pick = (row: Record<string, unknown>, keys: string[]) => Object.fromEntries(keys.map(key => [key,row[key]]));
function required(args: Record<string, unknown>, key: string) {
 const value=args[key];
 if(typeof value!=='string'||!value.trim()||value.length>120) throw new Error('查询条件无效');
 return value.trim();
}
function identifier(args: Record<string, unknown>) {
 const id=required(args,'id');
 if(!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error('记录标识无效');
 return id;
}
function range(args: Record<string, unknown>) {
 const from=required(args,'dateFrom'),to=required(args,'dateTo');
 const valid=(s:string)=>/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
 if(!valid(from)||!valid(to)||to<from||Date.parse(to)-Date.parse(from)>30*86400000) throw new Error('日期范围须为有效的连续31天以内');
 return new URLSearchParams({dateFrom:from,dateTo:to});
}
export async function executeAiTool(name: string, input: unknown, read: AiReader): Promise<AiToolResult> {
 const args=object(input);
 if(name==='compare_reports') {
  range(args);range({dateFrom:args.previousFrom,dateTo:args.previousTo});
  const current=await executeAiTool('report',args,read);
  const previous=await executeAiTool('report',{dateFrom:args.previousFrom,dateTo:args.previousTo},read);
  const difference=Object.fromEntries(['assembly','injection'].map(department=>{
   const a=object(object(current.data)[department]),b=object(object(previous.data)[department]);
   if(!a.rawCount||!b.rawCount) return [department,null];
   const before=object(b.summary);
   return [department,Object.fromEntries(Object.entries(object(a.summary)).flatMap(([key,value])=>typeof value==='number'&&typeof before[key]==='number'?[[key,Number((value-before[key]).toFixed(6))]]:[]))];
  }));
  return {data:{current:current.data,previous:previous.data,difference,note:'差值=当前-对比期；无记录部门不计算，比例字段差值为百分点或原始比例差（沿用字段单位）'},sources:[...current.sources,...previous.sources]};
 }
 if(name==='report') {
  const query=range(args),data=object(await read(`/api/production/report?${query}`));
  return {data:pick(data,['dateFrom','dateTo','dataSource','generatedAt','missingDepartments','assembly','injection']),sources:[{title:`日报页面入口（请选对应日期） ${query.get('dateFrom')} 至 ${query.get('dateTo')}`,url:'/production-report'}]};
 }
 if(name==='products') {
  const query=required(args,'query').toLowerCase(),response=object(await read('/api/products'));
  const matched=rows(response.data).filter(p=>p.productionAvailable===true&&[p.internalNumber,p.name,p.model].some(v=>String(v||'').toLowerCase().includes(query)));
  const data=matched.slice(0,10).map(p=>pick(p,['id','internalNumber','name','model','unit','drawingCount']));
  return {data:{items:data,total:matched.length,truncated:matched.length>10,sync:pick(object(response.sync),['lastSuccessAt'])},sources:data.map(p=>({title:String(p.internalNumber),url:`/materials/${encodeURIComponent(String(p.id))}`}))};
 }
 if(name==='standards') {
  const query=required(args,'query');
  const response=object(await read(`/api/standards?${new URLSearchParams({search:query,publishedOnly:'true',status:'published',excludeObsolete:'true',pageSize:'10'})}`));
  const data=rows(response.data).filter(s=>s.status==='published').map(s=>pick(s,['id','serialNo','customer','model','customerPartNo','versionNo','status','fields','updatedAt']));
  return {data:{items:data,total:response.total},sources:data.map(s=>({title:`标准 ${s.serialNo} V${s.versionNo}`,url:`/product-standards?standardId=${encodeURIComponent(String(s.id))}`}))};
 }
 if(name==='drawings') {
  const id=identifier(args),response=object(await read(`/api/products/${id}`)),product=object(response.data);
  if(product.productionAvailable!==true) throw new Error('产品当前不可用于生产，请在产品页面核对');
  return {data:{product:pick(product,['internalNumber','name','standards']),drawings:rows(response.drawings).filter(d=>d.status==='published').map(d=>pick(d,['id','drawingNo','version','standardIds','status','role','structure']))},sources:[{title:`产品图纸 ${product.internalNumber}`,url:`/materials/${id}`}]};
 }
 throw new Error('不支持的查询工具');
}
const definitions = [
 ['compare_reports','比较两段日期的日报，差值由程序计算；不自行计算差值或增长率',['dateFrom','dateTo','previousFrom','previousTo']],
 ['report','查询日期范围生产日报汇总（装配及注塑），统计来自程序；最多31天',['dateFrom','dateTo']],
 ['products','按料号、名称或型号搜索产品，最多10项；图纸查询前先获取产品id',['query']],
 ['standards','按料号、客户或型号查询生效标准和参数，最多10项',['query']],
 ['drawings','按产品id查已发布图纸及适用标准；必须核对客户适用范围，多个候选请用户选择',['id']],
] as const;
export const aiTools=definitions.map(([name,description,keys])=>({type:'function',function:{name,description,parameters:{type:'object',properties:Object.fromEntries(keys.map(k=>[k,{type:'string'}])),required:keys,additionalProperties:false}}}));
