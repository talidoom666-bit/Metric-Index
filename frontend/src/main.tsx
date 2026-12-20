import React, {useCallback,useEffect,useMemo,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ArrowDownToLine,ArrowLeft,ArrowRight,BookOpen,Boxes,Check,ChevronDown,ChevronRight,CircleHelp,Database,Folder,FolderPlus,GitFork,Home,Menu,Plus,Search,Settings2,Sparkles,Star,X} from 'lucide-react';
import {api,asError,date,type Brief,type Section,type Workspace} from './api';
import MetricDetail,{MetricEditor,Rich,Formula} from './MetricDetail';
import {DataFiles,SectionSettings,TreePage} from './tools';
import './style.css';

const nav=[
  ['/',Home,'Главная'],['/catalog',BookOpen,'Каталог'],['/favorites',Star,'Избранное'],
  ['/trees',GitFork,'Деревья метрик'],['/guide',CircleHelp,'Справочник'],['/files',Database,'Импорт и экспорт'],['/settings',Settings2,'Настройки'],
] as const;
type Navigate=(path:string)=>void;
type Toast=(message:string)=>void;

function PageHead({title,sub,eyebrow,action}:{title:string;sub:string;eyebrow:string;action?:React.ReactNode}){
 return <header className="page-head"><div className="stack head-copy"><span className="eyebrow">{eyebrow}</span><div className="heading-with-icon"><h1>{title}</h1><img src="/archivist.svg" alt="" width="58" height="58"/></div><p>{sub}</p></div>{action&&<div className="page-action">{action}</div>}</header>;
}

function Dashboard({ws,navigate}:{ws:Workspace;navigate:Navigate}){
 const names=Object.fromEntries(ws.sections.map(x=>[x.id,x.title]));
 const roots=ws.sections.filter(x=>!x.parent);
 const revenue=ws.metrics.find(x=>x.id==='revenue');
 const favorites=ws.metrics.filter(x=>x.favorite);
 function belongs(ref:string,root:string){
  const seen=new Set<string>();
  while(ref&&!seen.has(ref)){
   if(ref===root)return true;
   seen.add(ref);ref=ws.sections.find(x=>x.id===ref)?.parent??'';
  }
  return false;
 }
 return <>
  <PageHead eyebrow="ЛОКАЛЬНАЯ БАЗА ЗНАНИЙ" title="Справочник метрик" sub="Определения, формулы и примеры расчёта. В одном месте и на твоих условиях."
   action={<button className="button primary" onClick={()=>navigate('/metrics/new')}><Plus size={18}/>Новая метрика</button>}/>
  <div className="stat-grid" aria-label="Сводка каталога">
   {[[ws.metrics.length,'Метрик в каталоге',BookOpen],[ws.sections.length,'Разделов',Folder],[favorites.length,'В избранном',Star],[ws.trees.length,'Деревьев метрик',GitFork]].map(([n,caption,Icon])=>{
    const Draw=Icon as typeof BookOpen;return <article className="panel stat" key={String(caption)}><div className="stat-icon"><Draw size={19}/></div><b>{String(n)}</b><span>{String(caption)}</span></article>;
   })}
  </div>
  <div className="home-split">
   <section className="panel feature"><span className="eyebrow accent"><Sparkles size={16}/> ДЕМО-СЦЕНАРИЙ</span><h2>Из чего складывается выручка?</h2>
    <p>Открой дерево, чтобы увидеть модель расчёта и отдельно отметить возможные факторы влияния.</p>
    <div className="mini-tree" aria-hidden="true"><div>Выручка</div><div><span>Заказы</span><i>×</i><span>Средний чек</span></div></div>
    <div className="row"><button className="button primary" onClick={()=>navigate(ws.trees.find(t=>t.id==='revenue-tree')?'/trees/revenue-tree':'/trees')}>Открыть дерево <ArrowRight size={16}/></button>{revenue&&<button className="text-button" onClick={()=>navigate('/metrics/revenue')}>Карточка выручки</button>}</div>
   </section>
   <section className="panel about"><span className="eyebrow"><BookOpen size={16}/> О ПЛАТФОРМЕ</span><h2>Договорись о смысле метрики</h2><p>«Конверсия» у двух команд может означать разные вещи. Metric Index помогает зафиксировать, кого считаем, за какой период и с какими исключениями.</p><p>Найди карточку в каталоге или создай свою. Добавь формулу, пример SQL, ссылку на дашборд или скриншот. Все материалы хранятся локально. Платформа ничего не вычисляет и не запускает код.</p><button className="text-button" onClick={()=>navigate('/guide')}>Как пользоваться <ArrowRight size={16}/></button></section>
  </div>
  <section className="lower-home"><div className="section-title"><h2>Разделы каталога</h2><button className="text-button" onClick={()=>navigate('/catalog')}>Весь каталог <ArrowRight size={16}/></button></div>
   <div className="section-grid">{roots.map((x,i)=><button key={x.id} className="panel section-tile" onClick={()=>navigate('/catalog?section='+encodeURIComponent(x.id))}><span className={'section-icon tint-'+i%4}><Folder size={17}/></span><b>{x.title}</b><span className="pill">{ws.metrics.filter(m=>belongs(m.category,x.id)).length}</span></button>)}</div>
  </section>
  <div className="home-split lower-home">
   <section className="panel compact"><h2>Недавно изменённые</h2>{ws.metrics.slice(0,5).map(m=><button className="list-link" key={m.id} onClick={()=>navigate('/metrics/'+m.id)}><span><b>{m.title}</b><small>{names[m.category]}</small></span><ChevronRight size={16}/></button>)}</section>
   <section className="panel compact"><h2>Избранное</h2>{favorites.length?favorites.slice(0,5).map(m=><button className="list-link" key={m.id} onClick={()=>navigate('/metrics/'+m.id)}><span><b>{m.title}</b><small>{names[m.category]}</small></span><Star size={16}/></button>):<p className="muted">Отметь звёздочкой карточки, к которым возвращаешься чаще всего.</p>}<h3>Последние добавленные</h3>{[...ws.metrics].sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).slice(0,3).map(m=><button className="list-link" key={m.id} onClick={()=>navigate('/metrics/'+m.id)}><span><b>{m.title}</b><small>{date(m.createdAt)}</small></span><ChevronRight size={16}/></button>)}</section>
  </div>
 </>;
}

function sectionOrder(items:Section[]){
 const result:{section:Section;level:number}[]=[];
 const visit=(p:string|null,level:number)=>{
  items.filter(x=>x.parent===p).forEach(section=>{result.push({section,level});visit(section.id,level+1)});
 };
 visit(null,0);return result;
}
function CatalogPage({ws,location,navigate,reload,toast,mode}:{ws:Workspace;location:string;navigate:Navigate;reload:()=>Promise<void>;toast:Toast;mode:'catalog'|'favorites'|'trash'}){
 const params=new URLSearchParams(location.split('?')[1]||'');
 const section=params.get('section')||'';
 const [q,setQ]=useState(params.get('q')||'');
 const [deep,setDeep]=useState<Brief[]|null>(null);
 const [unit,setUnit]=useState('');
 const [code,setCode]=useState(false);
 const [star,setStar]=useState(false);
 const [page,setPage]=useState(1);
 const records=mode==='trash'?ws.trash:ws.metrics;
 const activated=mode==='favorites';
 const sections=sectionOrder(ws.sections);
 const units=[...new Set(records.map(x=>x.unit).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ru'));
 const desc=new Set<string>([section]);
 for(let i=0;i<ws.sections.length;i++){
  const before=desc.size;
  ws.sections.forEach(x=>{if(x.parent&&desc.has(x.parent))desc.add(x.id)});
  if(desc.size===before)break;
 }
 useEffect(()=>{setQ(params.get('q')||'');setPage(1)},[location]);
 useEffect(()=>{
  let cancelled=false;
  setDeep(null);
  if(!q.trim())return;
  const timer=window.setTimeout(()=>{
   const search=new URLSearchParams({q,limit:'500',trash:String(mode==='trash')});
   api<{results:any[]}>('/metrics?'+search).then(data=>{
    if(!cancelled)setDeep(data.results.map(x=>({...x,hasCode:!!x.snippets?.length})));
   }).catch(()=>{});
  },140);
  return()=>{cancelled=true;clearTimeout(timer)};
 },[q,mode,ws]);
 const normalized=(input:string)=>input.toLocaleLowerCase('ru').replaceAll('ё','е');
 const words=normalized(q.trim()).split(/\s+/).filter(Boolean);
 const matches=(q.trim()&&deep?deep:records.filter(m=>words.every(w=>normalized([m.title,m.en,m.abbr,m.summary,...m.tags].join(' ')).includes(w)))).filter(m=>
  (!section||desc.has(m.category))&&(!unit||m.unit===unit)&&(!code||m.hasCode)&&(!(star||activated)||m.favorite)
 );
 const total=matches.length;
 const items=matches.slice(0,page*18);
 const title=activated?'Избранное':mode==='trash'?'Корзина':'Каталог метрик';
 const categoryJump=(id:string)=>navigate((mode==='catalog'?'/catalog':mode==='trash'?'/trash':'/favorites')+(id?'?section='+id:''));
 async function toggle(m:Brief){try{await api('/metrics/'+m.id+'/favorite','PATCH',{favorite:!m.favorite});await reload()}catch(e){toast(asError(e))}}
 return <>
  <PageHead title={title} eyebrow="КАТАЛОГ" sub={mode==='trash'?'Удалённые карточки можно восстановить.':activated?'Твои часто используемые определения под рукой.':'Поиск по названию, аббревиатуре, описанию или тегам.'} action={mode!=='trash'&&<button className="button primary" onClick={()=>navigate('/metrics/new'+(section?'?section='+section:''))}><Plus size={18}/>Новая метрика</button>}/>
  <div className="catalog-layout">
   <aside className="panel category-nav"><strong>Разделы</strong><button className={!section?'active':''} onClick={()=>categoryJump('')}>Все разделы</button>{sections.map(({section:x,level})=><button style={{paddingLeft:12+Math.min(level,5)*11}} className={section===x.id?'active':''} title={x.title} key={x.id} onClick={()=>categoryJump(x.id)}>{x.title}</button>)}<button className="text-button" onClick={()=>navigate('/settings')}><FolderPlus size={15}/>Управлять разделами</button></aside>
   <section className="stack">
    <div className="panel filter-bar">
     <label className="search-field"><Search size={18}/><input aria-label="Поиск метрик" placeholder="Например, Retention или выручка" value={q} onChange={e=>{setQ(e.target.value);setPage(1)}}/>{q&&<button title="Очистить поиск" onClick={()=>{setQ('');setDeep(null)}}><X size={17}/></button>}</label>
     <div className="row wrap"><select aria-label="Единица измерения" value={unit} onChange={e=>{setUnit(e.target.value);setPage(1)}}><option value="">Любая единица</option>{units.map(x=><option key={x}>{x}</option>)}</select><label className="check"><input type="checkbox" checked={code} onChange={e=>{setCode(e.target.checked);setPage(1)}}/>С примерами кода</label>{mode==='catalog'&&<label className="check"><input type="checkbox" checked={star} onChange={e=>{setStar(e.target.checked);setPage(1)}}/>В избранном</label>}</div>
    </div>
    <div className="section-title result-count"><span>Найдено: <b>{total}</b></span>{section&&<span className="pill">{ws.sections.find(x=>x.id===section)?.title}</span>}</div>
    {!total&&<div className="panel empty"><BookOpen size={28}/><h2>Ничего не найдено</h2><p>Попробуй уточнить запрос или снять фильтры.</p><button className="button" onClick={()=>{setQ('');setUnit('');setCode(false);setStar(false);categoryJump('')}}>Сбросить фильтры</button></div>}
    <div className="catalog-cards">{items.map(m=><article className="panel metric-card" key={m.id}>
     <div className="row between"><span className="eyebrow">{ws.sections.find(x=>x.id===m.category)?.title||'Метрика'}</span>{mode!=='trash'&&<button className={'icon-button star '+(m.favorite?'selected':'')} title={m.favorite?'Убрать из избранного':'В избранное'} aria-label={m.favorite?'Убрать из избранного':'В избранное'} onClick={()=>toggle(m)}><Star size={18} fill={m.favorite?'currentColor':'none'}/></button>}</div>
     <button className="metric-title" onClick={()=>navigate('/metrics/'+m.id)}>{m.title}</button><small>{[m.abbr,m.en].filter(Boolean).join(' · ')||'Определение'}</small><p>{m.summary}</p>
     <div className="row wrap">{m.unit&&<span className="pill">{m.unit}</span>}{m.hasCode&&<span className="pill">Код</span>}</div>
    </article>)}</div>
    {items.length<total&&<button className="button load-more" onClick={()=>setPage(page+1)}>Показать ещё <ChevronDown size={16}/></button>}
   </section>
  </div>
 </>;
}

function Guide({navigate}:{navigate:Navigate}){
 const [mode,setMode]=useState<'plain'|'fraction'|'latex'>('fraction');
 const [num,setNum]=useState('Пользователи с покупкой');
 const [den,setDen]=useState('Все пользователи в группе');
 const [plain,setPlain]=useState('Выручка − расходы');
 const [latex,setLatex]=useState(String.raw`\frac{CR_B-CR_A}{CR_A}\times 100\%`);
 const [suffix,setSuffix]=useState('× 100%');
 const [copied,setCopied]=useState(false);
 const samples=[['Дробь',String.raw`\frac{a}{b}`],['Индекс',String.raw`CR_{B}`],['Степень',String.raw`x^2`],['Корень',String.raw`\sqrt{n}`]];
 const current={mode,label:'',value:mode==='plain'?plain:latex,numerator:num,denominator:den,suffix};
 async function copy(s:string){try{await navigator.clipboard.writeText(s);setCopied(true);setTimeout(()=>setCopied(false),1500)}catch{setCopied(false)}}
 return <>
  <PageHead title="Как писать формулы" eyebrow="СПРАВОЧНИК" sub="От обычной строки до аккуратной дроби. Вычислять формулы платформа не будет." action={<button className="button" onClick={()=>navigate('/metrics/new')}><Plus size={17}/>Записать метрику</button>}/>
  <section className="panel guide-callout"><span className="eyebrow accent">ПРИМЕР</span><h2>Конверсия в покупку</h2><p>Из 800 пользователей 120 сделали хотя бы одну покупку. Конверсия равна 15%. Берём людей, а не количество заказов.</p><Formula formula={{mode:'fraction',label:'',value:'',numerator:'120 покупателей',denominator:'800 пользователей',suffix:'× 100% = 15%'}}/><p className="muted">При нулевом знаменателе конверсия не определена. Ноль посетителей не означает нулевую конверсию.</p></section>
  <section className="panel form-panel lower-home"><div className="section-title"><h2>Попробовать оформление</h2><span className="pill">Без вычислений</span></div>
   <div className="segmented">{([['plain','Обычный текст'],['fraction','Дробь'],['latex','LaTeX']] as const).map(([key,title])=><button className={mode===key?'active':''} type="button" key={key} onClick={()=>setMode(key)}>{title}</button>)}</div>
   <div className="form-grid guide-inputs">{mode==='fraction'?<><label>Числитель<input value={num} onChange={e=>setNum(e.target.value)} maxLength={140}/></label><label>Знаменатель<input value={den} onChange={e=>setDen(e.target.value)} maxLength={140}/></label><label>После дроби<input value={suffix} onChange={e=>setSuffix(e.target.value)} maxLength={70}/></label></>:<label>{mode==='latex'?'Выражение LaTeX':'Формула текстом'}<textarea value={mode==='latex'?latex:plain} onChange={e=>mode==='latex'?setLatex(e.target.value):setPlain(e.target.value)} rows={2} maxLength={300}/></label>}<div className="guide-preview"><span className="eyebrow">ПРЕДПРОСМОТР</span><Formula formula={current}/></div></div>
  </section>
  <div className="home-split lower-home"><section className="panel compact"><h2>Шпаргалка LaTeX</h2><div className="formula-table">{samples.map(([n,s])=><div key={n}><b>{n}</b><code>{s}</code><button className="text-button" onClick={()=>copy(s)}>Копировать</button></div>)}</div><span aria-live="polite">{copied?'Скопировано.':''}</span></section><section className="panel compact"><h2>Markdown в описании</h2><p>Используй списки, <strong>жирный текст</strong>, таблицы и ссылки. Формулу внутри строки оберни в один знак доллара, на своей строке — в два.</p><pre><code>{'Сравниваем группы по $CR_B - CR_A$.\n\n$$\n\\frac{120}{800} \\times 100\\%\n$$'}</code></pre><Rich text={'Сравниваем группы по $CR_B - CR_A$.'}/></section></div>
  <section className="panel compact lower-home"><h2>Что ещё записать в карточке</h2><ol className="checklist"><li><b>Кого или что считаем.</b> Одного пользователя один раз, даже если покупок несколько.</li><li><b>Окно и период.</b> Например, не позже семи дней с первого визита; часовой пояс указан отдельно.</li><li><b>Исключения.</b> Тестовые аккаунты, дубли, возвраты и неполные данные могут менять цифры.</li><li><b>Пример и интерпретацию.</b> Какой результат ожидаем и какие сравнения будут корректны.</li></ol></section>
 </>;
}

function App(){
 const [location,setLocation]=useState(window.location.pathname+window.location.search);
 const [ws,setWs]=useState<Workspace|null>(null);
 const [failure,setFailure]=useState('');
 const [notice,setNotice]=useState('');
 const [theme,setTheme]=useState(localStorage.getItem('metric-index-theme')||'light');
 const [menu,setMenu]=useState(false);
 const [globalSearch,setGlobalSearch]=useState('');
 const [detail,setDetail]=useState<any>(null);
 const [detailError,setDetailError]=useState('');
 const pathname=location.split('?')[0];
 const id=pathname.match(/^\/metrics\/([a-z0-9-]+)(?:\/edit)?$/)?.[1];
 const detailId=id&&id!=='new'?id:null;
 const navigate=useCallback<Navigate>((to)=>{if(window.location.pathname+window.location.search!==to)window.history.pushState(null,'',to);setLocation(to);setMenu(false);window.scrollTo(0,0)},[]);
 const reload=useCallback(async()=>{try{setWs(await api<Workspace>('/workspace'));setFailure('')}catch(e){setFailure(asError(e));throw e}},[]);
 const toast=useCallback((text:string)=>setNotice(text),[]);
 useEffect(()=>{reload().catch(()=>{});const p=()=>{setLocation(window.location.pathname+window.location.search);setMenu(false)};window.addEventListener('popstate',p);return()=>window.removeEventListener('popstate',p)},[reload]);
 useEffect(()=>{document.documentElement.dataset.theme=theme;localStorage.setItem('metric-index-theme',theme)},[theme]);
 useEffect(()=>{if(!notice)return;const t=setTimeout(()=>setNotice(''),4000);return()=>clearTimeout(t)},[notice]);
 useEffect(()=>{
  let ignore=false;
  setDetailError('');
  if(!detailId){setDetail(null);return}
  api('/metrics/'+detailId).then(x=>{if(!ignore)setDetail(x)}).catch(e=>{if(!ignore)setDetailError(asError(e))});
  return()=>{ignore=true};
 },[detailId,location,ws]);
 const editing=pathname.endsWith('/edit')||pathname==='/metrics/new';
 const sectionParam=new URLSearchParams(location.split('?')[1]||'').get('section');
 const common=useMemo(()=>({navigate,reload,toast}),[navigate,reload,toast]);
 const view=!ws?<div className="panel empty">{failure?<><h2>Каталог не загрузился</h2><p>{failure}</p><button className="button" onClick={()=>reload().catch(()=>{})}>Повторить</button></>:<p>Открываю каталог…</p>}</div>:
 pathname==='/'?<Dashboard ws={ws} navigate={navigate}/>:
 ['/catalog','/favorites','/trash'].includes(pathname)?<CatalogPage key={pathname} ws={ws} location={location} {...common} mode={pathname.slice(1) as 'catalog'|'favorites'|'trash'}/>:
 pathname==='/guide'?<Guide navigate={navigate}/>:
 pathname==='/files'?<><PageHead title="Импорт и экспорт" eyebrow="ДАННЫЕ" sub="Обновляй каталог из файлов, экспортируй выбранное и делай резервные копии."/><DataFiles ws={ws} {...common}/></>:
 pathname==='/settings'?<><PageHead title="Настройки" eyebrow="РАБОЧЕЕ ПРОСТРАНСТВО" sub="Оформление, вложенные разделы и корзина."/><SectionSettings ws={ws} theme={theme} setTheme={setTheme} {...common}/></>:
 pathname.startsWith('/trees')?<><PageHead title="Деревья метрик" eyebrow="СВЯЗИ" sub="Разделяй состав формулы, совместное использование и возможные факторы влияния."/><TreePage ws={ws} treeId={pathname.split('/')[2]} {...common}/></>:
 id?<>{detailError?<div className="panel empty">{detailError}</div>:editing&&(!detailId||detail?.id===detailId)?<MetricEditor key={pathname} initial={detailId?detail:sectionParam?{category:sectionParam}:undefined} categories={ws.sections} allMetrics={ws.metrics} {...common}/>:detail?.id===detailId?<MetricDetail key={detailId??''} metric={detail} categories={ws.sections} allMetrics={ws.metrics} archived={!!detail.deletedAt} {...common}/>:<p className="muted">Загрузка карточки…</p>}</>:
 <div className="panel empty"><h2>Такой страницы нет</h2><button className="button" onClick={()=>navigate('/')}>На главную</button></div>;
 return <div className="app-shell">
  <aside className={'sidebar print-hide '+(menu?'mobile-open':'')} aria-label="Меню">
   <button className="brand" onClick={()=>navigate('/')}><div><Boxes size={25}/></div><span><strong>Metric Index</strong><small>ANALYTICS WORKSPACE</small></span></button>
   <span className="nav-caption">ПРОСТРАНСТВО</span>
   <nav>{nav.map(([route,Icon,label])=>{const active=route==='/'?pathname==='/':pathname.startsWith(route)||(route==='/catalog'&&pathname.startsWith('/metrics/'))||(route==='/settings'&&pathname==='/trash');return <a key={route} href={route} onClick={e=>{if(e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;e.preventDefault();navigate(route)}} className={active?'active':''} aria-current={active?'page':undefined}><Icon size={19}/>{label}</a>})}</nav>
   <div className="sidebar-bottom"><span className="local-dot"/>Локальное хранилище<span>v0.1.0</span></div>
  </aside>
  {menu&&<button className="menu-scrim print-hide" aria-label="Закрыть меню" onClick={()=>setMenu(false)}/>}
  <div className="content-shell">
   <header className="topline print-hide"><button className="icon-button mobile-menu" aria-label="Меню" onClick={()=>setMenu(!menu)}>{menu?<X size={22}/>:<Menu size={22}/>}</button>
    <div className="breadcrumb">Рабочее пространство <ChevronRight size={15}/> <b>{nav.find(x=>x[0]===pathname||x[0]!=='/'&&pathname.startsWith(x[0]+'/'))?.[2]||(pathname.startsWith('/metrics')?'Карточка метрики':'Metric Index')}</b></div>
    <form className="global-search" onSubmit={e=>{e.preventDefault();navigate('/catalog'+(globalSearch.trim()?'?q='+encodeURIComponent(globalSearch.trim()):''))}}><Search size={17}/><input aria-label="Быстрый поиск в каталоге" value={globalSearch} onChange={e=>setGlobalSearch(e.target.value)} placeholder="Быстрый поиск"/></form>
    <button className="icon-button top-settings" aria-label="Настройки" onClick={()=>navigate('/settings')}><Settings2 size={20}/></button>
   </header>
   <main className="workspace">{view}</main>
   <footer className="footer print-hide"><span>Metric Index</span><span>Локальный справочник аналитика</span></footer>
  </div>
  {notice&&<div role="status" className="toast"><Check size={18}/>{notice}<button className="icon-button" aria-label="Закрыть уведомление" onClick={()=>setNotice('')}><X size={17}/></button></div>}
 </div>;
}

createRoot(document.getElementById('root')!).render(<App/>);
