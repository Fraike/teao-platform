import type {StandardPageSession,StandardPageSnapshot,StandardPageView} from '../types/standardPageSession';
let scope='',generation=0,snapshot:StandardPageSnapshot|null=null;
export function clearStandardPageSession(){generation++;snapshot=null;}
export function openStandardPageSession(nextScope:string):StandardPageSession {
  if(scope!==nextScope){clearStandardPageSession();scope=nextScope;}
  return {scope,generation,snapshot};
}
export function saveStandardPageSession(session:StandardPageSession,next:StandardPageSnapshot){
  if(session.scope===scope&&session.generation===generation)snapshot=next;
}
export function initialStandardPageView(saved:StandardPageSnapshot|null,params:URLSearchParams,entryKey:string):StandardPageView {
  const defaults:StandardPageView={category:'gear_damper',status:'all',standardType:'all',filters:{search:'',serialNo:'',customer:'',model:'',customerPartNo:'',vehicleModel:''}};
  if(saved?.entryKey===entryKey)return saved.view;
  if(params.has('category')||params.has('status')||params.has('standardId'))return defaults;
  return saved?.view||defaults;
}
export const STANDARD_SEARCH_PAGE_SIZE = 50;

export function standardPageRequestQuery(view:StandardPageView,canDirectPublish:boolean){
  const globalSearch = Boolean(view.filters.search.trim());
  const params=new URLSearchParams();
  if (globalSearch) {
    params.set('page', String(view.searchPage ?? 1));
    params.set('pageSize', String(STANDARD_SEARCH_PAGE_SIZE));
  } else {
    params.set('category', view.category);
    params.set('all', 'true');
  }
  params.set('includeObsolete', 'true');
  const status=view.status==='deleted'&&!canDirectPublish?'all':view.status;
  if(status!=='all')params.set('status',status);else params.set('excludeObsolete','true');
  if(view.standardType!=='all')params.set('standardType',view.standardType);
  for(const [key,value] of Object.entries(view.filters)){
    // Category responses contain all visible rows. Filter their displayed specifications locally.
    if(key.startsWith('spec.') || (!globalSearch && key==='categoryName'))continue;
    if(!globalSearch&&view.category==='sanitary_damper'&&key==='customerPartNo')continue;
    if(value.trim())params.set(key,value.trim());
  }
  return params.toString();
}
