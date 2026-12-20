export type Section = {id:string;title:string;parent:string|null;order:number};
export type Brief = {id:string;title:string;category:string;abbr:string;en:string;summary:string;unit:string;tags:string[];favorite:boolean;hasCode:boolean;createdAt:string;updatedAt:string;deletedAt:string|null;revision:number};
export type Node = {metric:string;x:number;y:number};
export type Edge = {id:string;source:string;target:string;kind:string;description:string};
export type MetricTree = {id?:string;title:string;description:string;nodes:Node[];edges:Edge[]};
export type Workspace = {sections:Section[];metrics:Brief[];trash:Brief[];trees:MetricTree[];relations:Record<string,string>};

export async function api<T>(url:string, method='GET', value?:unknown):Promise<T> {
  const blob=value instanceof FormData;
  const r=await fetch('/api'+url,{
    method,
    headers: value===undefined||blob ? undefined : {'Content-Type':'application/json'},
    body: value===undefined ? undefined : blob ? value : JSON.stringify(value),
  });
  const result=await r.json().catch(()=>({detail:'Сервер не вернул данные.'}));
  if(!r.ok){
    const detail=result.detail;
    throw new Error(Array.isArray(detail) ? detail.map(v=>v.msg).join('; ') : detail || 'Запрос не выполнен.');
  }
  return result as T;
}

export function asError(error:unknown):string {
  return error instanceof Error ? error.message : 'Не удалось выполнить действие.';
}

export function date(t:string):string {
  return new Intl.DateTimeFormat('ru-RU',{dateStyle:'medium'}).format(new Date(t));
}
