import React,{useEffect,useRef,useState} from 'react';
import {Archive,ArrowDownToLine,ArrowRight,ArrowUpFromLine,Database,Folder,FolderPlus,GitFork,Move,Plus,Save,Trash2,X} from 'lucide-react';
import {api,asError,type Edge,type MetricTree,type Section,type Workspace} from './api';

type Common={ws:Workspace;navigate:(s:string)=>void;reload:()=>Promise<void>;toast:(s:string)=>void};
type Plan={token:string;counts:Record<string,number>;changes:{id:string;group:string;title:string;state:string;changed:string[];note?:string}[]};
const changesLabels:Record<string,string>={new:'Добавится',same:'Без изменений',conflict:'Изменение',duplicate:'Дубликат',archived:'В корзине'};
const groupLabels:Record<string,string>={sections:'Раздел',metrics:'Метрика',trees:'Дерево'};
const fieldNames:Record<string,string>={title:'название',summary:'описание',formulas:'формулы',snippets:'примеры кода',links:'ссылки',parent:'родительский раздел',order:'порядок',category:'раздел',tags:'теги',related:'связанные метрики',description:'пояснение'};

export function DataFiles({ws,reload,toast}:Common){
 const [file,setFile]=useState<File|null>(null);
 const [plan,setPlan]=useState<Plan|null>(null);
 const [pending,setPending]=useState(false);
 const [error,setError]=useState('');
 const [replace,setReplace]=useState<string[]>([]);
 const [format,setFormat]=useState('json');
 const [section,setSection]=useState('');
 const [backup,setBackup]=useState<File|null>(null);
 const [confirm,setConfirm]=useState('');
 async function preview(){
  if(!file)return;
  setPending(true);setError('');setPlan(null);setReplace([]);
  try{const data=new FormData();data.append('file',file);setPlan(await api<Plan>('/catalog/preview','POST',data))}catch(e){setError(asError(e))}finally{setPending(false)}
 }
 async function apply(){
  if(!file||!plan)return;
  setPending(true);setError('');
  try{const data=new FormData();data.append('file',file);data.append('token',plan.token);replace.forEach(id=>data.append('replace',id));
   const r=await api<{applied:number;skipped:number}>('/catalog/import','POST',data);
   setPlan(null);setFile(null);await reload();toast(`Сохранено: ${r.applied}. Пропущено: ${r.skipped}.`);
  }catch(e){setError(asError(e))}finally{setPending(false)}
 }
 async function restore(){
  if(!backup||confirm!=='ВОССТАНОВИТЬ')return;
  setPending(true);setError('');
  try{
   const data=new FormData();data.append('file',backup);data.append('confirm','RESTORE');
   const r=await api<{metrics:number}>('/backup/restore','POST',data);
   setBackup(null);setConfirm('');setPlan(null);await reload();toast(`Копия восстановлена. Метрик: ${r.metrics}.`);
  }catch(e){setError(asError(e))}finally{setPending(false)}
 }
 return <div className="stack">
  {error&&<div className="error" role="alert">{error}</div>}
  <div className="home-split">
   <section className="panel compact stack"><span className="eyebrow"><ArrowUpFromLine size={17}/> JSON / YAML</span><h2>Импорт каталога</h2><p>Загрузи карточку, раздел или полный каталог. По умолчанию существующие записи не заменяются.</p><label>Файл каталога<input aria-label="Файл каталога" type="file" accept=".json,.yaml,.yml" onChange={e=>{setFile(e.target.files?.[0]||null);setPlan(null);setError('')}} key={file?'selected':'unselected'}/></label>{file&&<small className="muted">{file.name}</small>}<button className="button primary" disabled={!file||pending} onClick={preview}>Предпросмотр импорта</button></section>
   <section className="panel compact stack"><span className="eyebrow"><ArrowDownToLine size={17}/> JSON / YAML</span><h2>Экспорт выбранного</h2><p>Для обмена определениями или хранения в Git. Изображения и история версий входят только в резервную копию.</p><div className="form-grid"><label>Содержимое<select value={section} onChange={e=>setSection(e.target.value)}><option value="">Весь каталог</option>{ws.sections.map(s=><option key={s.id} value={s.id}>{s.title}</option>)}</select></label><label>Формат<select value={format} onChange={e=>setFormat(e.target.value)}><option value="json">JSON</option><option value="yaml">YAML</option></select></label></div><a className="button" download href={'/api/catalog/export?format='+format+(section?'&section='+encodeURIComponent(section):'')}><ArrowDownToLine size={17}/>Скачать каталог</a></section>
  </div>
  {plan&&<section className="panel compact stack" aria-label="Предпросмотр импорта"><div className="section-title"><h2>Что изменится</h2><span className="pill">Ничего ещё не сохранено</span></div>
   <div className="row wrap">{Object.entries(plan.counts).map(([k,v])=><span className={'pill '+(k==='conflict'&&v?'warning':'')} key={k}>{changesLabels[k]}: {v}</span>)}</div>
   {plan.changes.filter(x=>x.state!=='same').length===0?<p>Файл совпадает с текущим каталогом.</p>:<div className="changes-list">{plan.changes.filter(x=>x.state!=='same').map(c=>{const key=c.group+':'+c.id;return <div className="import-change row between" key={key}><div><small>{groupLabels[c.group]} · {changesLabels[c.state]}</small><b>{c.title}</b><span>{c.note||(c.changed.length?'Поля: '+c.changed.map(x=>fieldNames[x]||x).join(', '):'ID: '+c.id)}</span></div>{c.state==='conflict'&&<label className="check"><input type="checkbox" checked={replace.includes(key)} onChange={e=>setReplace(e.target.checked?[...replace,key]:replace.filter(x=>x!==key))}/>Заменить</label>}</div>})}</div>}
   <div className="row wrap"><button className="button primary" disabled={pending||!(plan.counts.new+replace.length)} onClick={apply}>Применить изменения</button><button className="button" onClick={()=>setPlan(null)}>Закрыть предпросмотр</button></div>
  </section>}
  <div className="home-split"><section className="panel compact stack"><span className="eyebrow"><Database size={16}/> SQLite</span><h2>Резервная копия</h2><p>Копия содержит каталог, разделы, избранное, корзину, историю версий, деревья и локальные изображения.</p><a className="button primary" download href="/api/backup"><ArrowDownToLine size={17}/>Скачать резервную копию</a></section>
   <section className="panel compact stack"><span className="eyebrow accent">ВОССТАНОВЛЕНИЕ</span><h2>Восстановить из копии</h2><p>Копия заменит текущий каталог. Сохрани текущую базу перед восстановлением. Если проверка файла не пройдёт, данные останутся как есть.</p><label>Файл .sqlite3<input aria-label="Резервная копия" type="file" accept=".sqlite3,.db" onChange={e=>{setBackup(e.target.files?.[0]||null);setConfirm('')}} key={backup?'selected':'unselected'}/></label>{backup&&<><p className="muted">{backup.name}</p><label>Для подтверждения напиши ВОССТАНОВИТЬ<input autoComplete="off" value={confirm} onChange={e=>setConfirm(e.target.value)}/></label></>}<button className="button danger" disabled={!backup||confirm!=='ВОССТАНОВИТЬ'||pending} onClick={restore}>Восстановить базу</button></section></div>
  <div className="panel compact row between wrap"><div><h3>Для разработчиков</h3><p className="muted">Версия API и структуры запроса доступны в OpenAPI.</p></div><a href="/openapi.json" target="_blank" rel="noreferrer" className="button">Открыть OpenAPI <ArrowRight size={17}/></a></div>
 </div>;
}

export function SectionSettings({ws,reload,navigate,toast,theme,setTheme}:Common&{theme:string;setTheme:(s:string)=>void}){
 const empty={id:'',title:'',parent:null,order:100};
 const [draft,setDraft]=useState<Section>(empty);
 const [editing,setEditing]=useState(false);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [askDelete,setAskDelete]=useState(false);
 async function submit(e:React.FormEvent){
  e.preventDefault();setBusy(true);setError('');
  try{
   const body={...draft,id:draft.id||null};
   await api(editing?'/sections/'+draft.id:'/sections',editing?'PUT':'POST',body);
   setDraft(empty);setEditing(false);await reload();toast('Раздел сохранён');
  }catch(e){setError(asError(e))}finally{setBusy(false)}
 }
 async function remove(){
  setBusy(true);setError('');
  try{await api('/sections/'+draft.id,'DELETE');setDraft(empty);setEditing(false);setAskDelete(false);await reload();toast('Раздел удалён')}catch(e){setError(asError(e))}finally{setBusy(false)}
 }
 const ordered:{entry:Section;level:number}[]=[];
 const visit=(p:string|null,level:number)=>{ws.sections.filter(x=>x.parent===p).forEach(entry=>{ordered.push({entry,level});visit(entry.id,level+1)})};
 visit(null,0);
 return <div className="stack">
  <section className="panel compact row between wrap"><div><h2>Оформление</h2><p className="muted">Тема сохраняется в этом браузере.</p></div><div className="segmented">{[['light','Светлая'],['dark','Тёмная'],['system','Как в системе']].map(([key,title])=><button className={theme===key?'active':''} key={key} onClick={()=>setTheme(key)}>{title}</button>)}</div></section>
  <div className="home-split">
   <section className="panel compact"><div className="section-title"><h2>Разделы</h2><button className="button" onClick={()=>{setDraft(empty);setEditing(false);setAskDelete(false);setError('')}}><FolderPlus size={17}/>Новый</button></div><div className="settings-list">{ordered.map(({entry,level})=><button key={entry.id} className={'list-link '+(draft.id===entry.id?'active':'')} style={{paddingLeft:8+Math.min(level,5)*14}} onClick={()=>{setDraft({...entry});setEditing(true);setError('');setAskDelete(false)}}><span className="row"><Folder size={16}/><b>{entry.title}</b></span><small>{entry.order}</small></button>)}</div></section>
   <form className="panel compact stack" onSubmit={submit}><h2>{editing?'Редактировать раздел':'Новый раздел'}</h2><label>Название<input required maxLength={120} value={draft.title} onChange={e=>setDraft({...draft,title:e.target.value})}/></label><label>Идентификатор <span className="muted">(необязательно)</span><input disabled={editing} pattern="[a-z0-9][a-z0-9-]*" placeholder="Например, bi-dashboards" value={draft.id} onChange={e=>setDraft({...draft,id:e.target.value})}/></label><label>Родительский раздел<select value={draft.parent||''} onChange={e=>setDraft({...draft,parent:e.target.value||null})}><option value="">Верхний уровень</option>{ordered.filter(x=>x.entry.id!==draft.id).map(({entry,level})=><option key={entry.id} value={entry.id}>{'　'.repeat(Math.min(level,5))+entry.title}</option>)}</select></label><label>Порядок (меньше = выше)<input required type="number" step={1} min={-100000} max={100000} value={draft.order} onChange={e=>setDraft({...draft,order:Number(e.target.value)})}/></label>
    {error&&<div className="error">{error}</div>}<div className="row wrap"><button className="button primary" disabled={busy}><Save size={16}/>Сохранить раздел</button>{editing&&<button type="button" className="button danger" onClick={()=>setAskDelete(!askDelete)}><Trash2 size={16}/>Удалить</button>}</div>{askDelete&&<div className="stack"><p>Удалить можно только пустой раздел без подразделов.</p><button className="button danger" type="button" disabled={busy} onClick={remove}>Подтвердить удаление</button></div>}
   </form>
  </div>
  <section className="panel compact row between wrap"><div><h2>Корзина</h2><p>Метрик в корзине: {ws.trash.length}. Карточки можно восстановить.</p></div><button className="button" onClick={()=>navigate('/trash')}><Archive size={16}/>Открыть корзину</button></section>
 </div>;
}

const NODE_W=172, NODE_H=61;
function tinyId(prefix:string){return prefix+'-'+window.crypto.randomUUID().slice(0,8)}

export function TreePage({ws,treeId,reload,navigate,toast}:Common & {treeId?:string}){
 const selected=ws.trees.find(x=>x.id===treeId);
 const [draft,setDraft]=useState<MetricTree|null>(null);
 const [nodeToAdd,setNodeToAdd]=useState('');
 const [nodeFilter,setNodeFilter]=useState('');
 const blank=()=>({source:'',target:'',kind:'formula',description:''});
 const [edge,setEdge]=useState(blank);
 const [editingEdge,setEditingEdge]=useState<string|null>(null);
 const [error,setError]=useState('');
 const [busy,setBusy]=useState(false);
 const [remove,setRemove]=useState(false);
 const [askNode,setAskNode]=useState('');
 const planeRef=useRef<HTMLDivElement>(null);
 const drag=useRef<{metric:string;x:number;y:number;sx:number;sy:number}|null>(null);
 const titles=Object.fromEntries([...ws.metrics,...ws.trash].map(m=>[m.id,m.title+(m.deletedAt?' (в корзине)':'')]));
 useEffect(()=>{setDraft(selected?structuredClone(selected):treeId==='new'?{title:'',description:'',nodes:[],edges:[]}:null);setError('');setRemove(false);setEdge(blank());setEditingEdge(null);setAskNode('');setNodeToAdd('');setNodeFilter('')},[treeId,selected]);
 if(!treeId)return <div className="stack"><button className="button primary fit" onClick={()=>navigate('/trees/new')}><Plus size={18}/>Новое дерево</button><div className="section-grid tree-list">{ws.trees.map(t=><button className="panel tree-tile" key={t.id} onClick={()=>navigate('/trees/'+t.id)}><GitFork size={27}/><h2>{t.title}</h2><p>{t.description||'Карта связей между метриками'}</p><span className="pill">Узлов: {t.nodes.length} · связей: {t.edges.length}</span></button>)}</div>{!ws.trees.length&&<div className="panel empty">Пока нет деревьев. Начни с нескольких связанных метрик.</div>}</div>;
 if(!draft)return <div className="panel empty">Дерево не найдено. <button className="button" onClick={()=>navigate('/trees')}>К списку деревьев</button></div>;
 const canvasW=Math.max(740,...draft.nodes.map(n=>n.x+220));
 const canvasH=Math.max(350,...draft.nodes.map(n=>n.y+90));
 const choices=ws.metrics.filter(m=>!draft.nodes.some(n=>n.metric===m.id)&&(!nodeFilter.trim()||[m.title,m.en,m.abbr].join(' ').toLowerCase().includes(nodeFilter.toLowerCase().trim())));
 function addNode(){
  const choice=choices.find(x=>x.id===nodeToAdd);
  if(!draft||!choice)return;
  const n=draft.nodes.length;
  setDraft({...draft,nodes:[...draft.nodes,{metric:choice.id,x:28+(n%3)*221,y:30+Math.floor(n/3)*120}]});
  setNodeToAdd('');setNodeFilter('');
 }
 function removeNode(id:string){
  if(!draft)return;
  setDraft({...draft,nodes:draft.nodes.filter(n=>n.metric!==id),edges:draft.edges.filter(e=>e.source!==id&&e.target!==id)});
  setEdge(blank());setEditingEdge(null);setAskNode('');
 }
 function saveEdge(e:React.FormEvent){
  e.preventDefault();if(!draft)return;
  if(!edge.source||!edge.target||edge.source===edge.target){setError('Выбери два разных узла.');return}
  if(draft.edges.some(x=>x.id!==editingEdge&&x.kind===edge.kind&&((x.source===edge.source&&x.target===edge.target)||(edge.kind==='together'&&x.target===edge.source&&x.source===edge.target)))){setError('Такая связь уже есть.');return}
  const out:Edge={...edge,id:editingEdge||tinyId('edge')};
  setDraft({...draft,edges:editingEdge?draft.edges.map(x=>x.id===editingEdge?out:x):[...draft.edges,out]});
  setEditingEdge(null);setEdge(blank());setError('');
 }
 async function save(){
  if(!draft||!draft.title.trim()){setError('У дерева должно быть название.');return}
  setBusy(true);setError('');
  try{
   const r=await api<MetricTree>(draft.id?'/trees/'+draft.id:'/trees',draft.id?'PUT':'POST',draft);
   await reload();navigate('/trees/'+r.id);toast('Дерево сохранено');
  }catch(e){setError(asError(e))}finally{setBusy(false)}
 }
 async function deleteTree(){
  if(!draft?.id)return;
  setBusy(true);
  try{await api('/trees/'+draft.id,'DELETE');await reload();navigate('/trees');toast('Дерево удалено')}catch(e){setError(asError(e))}finally{setBusy(false)}
 }
 return <div className="stack"><div className="row between wrap"><button className="text-button" onClick={()=>navigate('/trees')}>← Все деревья</button><div className="row"><button className="button primary" onClick={save} disabled={busy}><Save size={17}/>Сохранить дерево</button>{draft.id&&<button className="button danger" onClick={()=>setRemove(!remove)} aria-label="Удалить дерево"><Trash2 size={16}/></button>}</div></div>
  {error&&<div className="error" role="alert">{error}</div>}
  {remove&&<div className="panel compact row between wrap"><p>Удалить дерево? Сами метрики останутся в каталоге.</p><button className="button danger" onClick={deleteTree} disabled={busy}>Подтвердить удаление</button></div>}
  <div className="panel compact form-grid"><label>Название дерева<input maxLength={160} value={draft.title} onChange={e=>setDraft({...draft,title:e.target.value})}/></label><label>Описание<input value={draft.description} onChange={e=>setDraft({...draft,description:e.target.value})} maxLength={20000}/></label></div>
  <section className="panel graph-panel"><div className="section-title"><h2>Карта связей</h2><span className="pill"><Move size={14}/> Узлы можно двигать</span></div>
   <div className="graph-viewport" ref={planeRef}><div className="graph-canvas" style={{width:canvasW,height:canvasH}}>
    <svg aria-hidden="true" width={canvasW} height={canvasH}>
     <defs><marker id="arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto" markerUnits="strokeWidth"><path d="M0 0 L8 4 L0 8 Z" fill="context-stroke"/></marker></defs>
     {draft.edges.map(edge=>{
      const a=draft.nodes.find(n=>n.metric===edge.source),b=draft.nodes.find(n=>n.metric===edge.target);
      if(!a||!b)return null;
      const ax=a.x+NODE_W/2, ay=a.y+NODE_H/2,bx=b.x+NODE_W/2,by=b.y+NODE_H/2;
      const dx=bx-ax,dy=by-ay;
      const scale=1/Math.max(Math.abs(dx)/(NODE_W/2+5),Math.abs(dy)/(NODE_H/2+5),1);
      const x1=ax+dx*scale,y1=ay+dy*scale,x2=bx-dx*scale,y2=by-dy*scale;
      return <path key={edge.id} d={`M ${x1} ${y1} L ${x2} ${y2}`} className={'edge edge-'+edge.kind} markerEnd={edge.kind==='together'?undefined:'url(#arrow)'}/>;
     })}
    </svg>
    {!draft.nodes.length&&<div className="graph-empty">Добавь первую метрику через список под схемой.</div>}
    {draft.nodes.map(n=><div key={n.metric} className="graph-node" style={{left:n.x,top:n.y,width:NODE_W,height:NODE_H}}>
     <button title="Перетащить узел" className="drag-handle" onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);drag.current={metric:n.metric,x:n.x,y:n.y,sx:e.clientX,sy:e.clientY}}} onPointerMove={e=>{const d=drag.current;if(!d||d.metric!==n.metric)return;const x=Math.max(0,Math.min(2800,Math.round(d.x+e.clientX-d.sx))),y=Math.max(0,Math.min(2800,Math.round(d.y+e.clientY-d.sy)));setDraft(t=>t?{...t,nodes:t.nodes.map(a=>a.metric===n.metric?{...a,x,y}:a)}:t)}} onLostPointerCapture={()=>drag.current=null} onPointerUp={()=>drag.current=null} onKeyDown={e=>{const movements:Record<string,[number,number]>={ArrowUp:[0,-15],ArrowDown:[0,15],ArrowLeft:[-15,0],ArrowRight:[15,0]};const offset=movements[e.key];if(!offset)return;e.preventDefault();setDraft(t=>t?{...t,nodes:t.nodes.map(a=>a.metric===n.metric?{...a,x:Math.min(2800,Math.max(0,a.x+offset[0])),y:Math.min(2800,Math.max(0,a.y+offset[1]))}:a)}:t)}}><Move size={16}/></button>
     <a className="node-label" title={titles[n.metric]} href={'/metrics/'+n.metric}>{titles[n.metric]||n.metric}</a>
     <button className="icon-button node-delete" title="Убрать узел" onClick={()=>setAskNode(n.metric)}><X size={14}/></button>
    </div>)}
   </div></div>
   <div className="row wrap legend">{Object.entries(ws.relations).map(([key,label])=><span key={key}><i className={'swatch edge-'+key}/>{label}</span>)}</div>
   <p className="muted">Пунктир с меткой влияния обозначает гипотезу, а не доказанную причину.</p>
   {askNode&&<div className="row wrap"><p>Убрать узел «{titles[askNode]}» и все его связи?</p><button className="button danger" onClick={()=>removeNode(askNode)}>Убрать</button><button className="button" onClick={()=>setAskNode('')}>Отмена</button></div>}
  </section>
  <div className="home-split">
   <section className="panel compact stack"><h2>Добавить узел</h2><label>Поиск метрики<input value={nodeFilter} onChange={e=>{setNodeFilter(e.target.value);setNodeToAdd('')}} placeholder="Название или аббревиатура"/></label><label>Метрика<select value={nodeToAdd} onChange={e=>setNodeToAdd(e.target.value)}><option value="">Выбери из каталога</option>{choices.map(m=><option key={m.id} value={m.id}>{m.title}</option>)}</select></label><button className="button" disabled={!nodeToAdd} onClick={addNode}><Plus size={17}/>Добавить узел</button></section>
   <form className="panel compact stack" onSubmit={saveEdge}><h2>{editingEdge?'Изменить связь':'Добавить связь'}</h2><div className="form-grid"><label>Откуда<select value={edge.source} onChange={e=>setEdge({...edge,source:e.target.value})} required><option value="">Выбери узел</option>{draft.nodes.map(n=><option key={n.metric} value={n.metric}>{titles[n.metric]}</option>)}</select></label><label>Куда<select value={edge.target} onChange={e=>setEdge({...edge,target:e.target.value})} required><option value="">Выбери узел</option>{draft.nodes.filter(n=>n.metric!==edge.source).map(n=><option key={n.metric} value={n.metric}>{titles[n.metric]}</option>)}</select></label></div><label>Тип связи<select value={edge.kind} onChange={e=>setEdge({...edge,kind:e.target.value})}>{Object.entries(ws.relations).map(([id,label])=><option value={id} key={id}>{label}</option>)}</select></label><label>Пояснение<textarea rows={2} value={edge.description} onChange={e=>setEdge({...edge,description:e.target.value})}/></label><div className="row"><button className="button" disabled={draft.nodes.length<2}>{editingEdge?'Применить':'Добавить связь'}</button>{editingEdge&&<button type="button" className="text-button" onClick={()=>{setEditingEdge(null);setEdge(blank())}}>Отмена</button>}</div></form>
  </div>
  {!!draft.edges.length&&<section className="panel compact stack"><h2>Связи дерева</h2>{draft.edges.map(e=><div className="list-link edge-item row between wrap" key={e.id}><div><b>{titles[e.source]} → {titles[e.target]}</b><small>{ws.relations[e.kind]}{e.description?' · '+e.description:''}</small></div><div className="row"><button className="text-button" onClick={()=>{setEditingEdge(e.id);setEdge({source:e.source,target:e.target,kind:e.kind,description:e.description})}}>Изменить</button><button className="icon-button" aria-label="Удалить связь" onClick={()=>{setDraft({...draft,edges:draft.edges.filter(x=>x.id!==e.id)});if(editingEdge===e.id){setEditingEdge(null);setEdge(blank())}}}><Trash2 size={16}/></button></div></div>)}</section>}
 </div>;
}
