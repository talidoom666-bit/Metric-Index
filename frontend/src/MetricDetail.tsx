import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import katex from 'katex'
import hljs from 'highlight.js/lib/core'
import sql from 'highlight.js/lib/languages/sql'
import python from 'highlight.js/lib/languages/python'
import 'katex/dist/katex.min.css'
import './MetricDetail.css'

hljs.registerLanguage('sql', sql)
hljs.registerLanguage('python', python)
hljs.registerLanguage('dax', h => ({
  case_insensitive: true,
  keywords: {
    keyword: 'VAR RETURN DEFINE EVALUATE ORDER BY START AT MEASURE COLUMN TABLE',
    literal: 'TRUE FALSE BLANK',
    built_in: 'SUM SUMX COUNT COUNTROWS DISTINCTCOUNT AVERAGE AVERAGEX CALCULATE CALCULATETABLE FILTER ALL ALLEXCEPT ALLSELECTED DIVIDE IF SWITCH VALUES DISTINCT SUMMARIZE SELECTEDVALUE RELATED RELATEDTABLE DATE DATESBETWEEN DATESINPERIOD SAMEPERIODLASTYEAR'
  },
  contains: [h.QUOTE_STRING_MODE, h.NUMBER_MODE, h.C_LINE_COMMENT_MODE, h.C_BLOCK_COMMENT_MODE, { className: 'variable', begin: /\[/, end: /\]/ }]
}))

type Category = { id: string; title: string; parent?: string | null; order?: number }
type FormulaSpec = { mode?: 'plain' | 'latex' | 'fraction'; label?: string; value?: string; numerator?: string; denominator?: string; suffix?: string; variables?: { symbol: string; description: string }[] }
type Snippet = { lang: string; title?: string; code: string }
type Reference = { title: string; url: string; kind?: 'source' | 'dashboard' }
type Media = { id: string; name: string; width: number; height: number; alt?: string }
type Field = { label: string; value: string }
type History = { version: number; createdAt: string; reason?: string; title?: string }
type Context = { categories: Category[]; allMetrics: any[]; navigate: (path: string) => void; toast: (s: string) => void; reload: () => Promise<void> }
type RecordData = {
  id?: string; title: string; category: string; summary: string; en?: string; abbr?: string; description?: string; business?: string;
  unit?: string; period?: string; grain?: string; window?: string; filters?: string; edgeCases?: string; example?: string; interpretation?: string;
  useWhen?: string; avoidWhen?: string; pitfalls?: string; sources?: string; notes?: string; formulas?: FormulaSpec[]; snippets?: Snippet[];
  tags?: string[]; related?: string[]; links?: Reference[]; custom?: Field[]; images?: Media[]; favorite?: boolean;
  deletedAt?: string | null; updatedAt?: string; createdAt?: string; revision?: number
}

const conditions: [keyof RecordData, string][] = [
  ['unit', 'Единица измерения'], ['period', 'Периодичность расчёта'], ['grain', 'Что считаем'], ['window', 'Окно наблюдения'],
  ['filters', 'Фильтры и исключения'], ['edgeCases', 'Пропуски, дубли и нулевой знаменатель'], ['sources', 'Источники данных']
]
const application: [keyof RecordData, string][] = [
  ['interpretation', 'Как интерпретировать'], ['useWhen', 'Когда применять'], ['avoidWhen', 'Когда не применять'], ['pitfalls', 'Ограничения и типичные ошибки']
]
const langs = ['PostgreSQL', 'ClickHouse', 'Greenplum', 'Oracle', 'Hive', 'Impala', 'SQL', 'Python', 'DAX']
const limits = { maxSize: 10, maxExpand: 1000, trust: false as const }

function safeUrl(url?: string) {
  try {
    const target = new URL(url ?? '')
    return ['https:', 'http:'].includes(target.protocol) && !target.username && !target.password ? target.href : undefined
  } catch {
    return undefined
  }
}

function categoryPath(categories: Category[], id: string) {
  const titles: string[] = []
  const seen = new Set<string>()
  let target = categories.find(c => c.id === id)
  while (target && !seen.has(target.id)) {
    seen.add(target.id)
    titles.unshift(target.title)
    const parent = target.parent
    target = categories.find(c => c.id === parent)
  }
  return titles.join(' / ') || id
}

function showDate(value?: string) {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('ru-RU', { dateStyle: 'medium', timeStyle: 'short' })
}

function errorMessage(value: unknown): string {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map(item => typeof item?.msg === 'string' ? item.msg : '').filter(Boolean).join('; ')
  return ''
}

async function request<T = any>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const upload = body instanceof FormData
  const response = await fetch(path, {
    method,
    headers: body === undefined || upload ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : upload ? body : JSON.stringify(body)
  })
  if (!response.ok) {
    const data = await response.json().catch(() => null)
    throw new Error(errorMessage(data?.detail) || errorMessage(data?.error) || `Не удалось выполнить запрос (${response.status})`)
  }
  if (response.status === 204) return undefined as T
  return response.json().catch(() => undefined) as Promise<T>
}

async function copyText(value: string) {
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(value)
  const area = document.createElement('textarea')
  area.value = value
  area.style.position = 'fixed'
  area.style.left = '-9999px'
  document.body.append(area)
  area.select()
  const success = document.execCommand('copy')
  area.remove()
  if (!success) throw new Error('Буфер обмена недоступен')
}

export function Rich({ text }: { text?: string }) {
  if (!text?.trim()) return null
  return <div className="mi-rich">
    <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[[rehypeKatex, limits]]} skipHtml
      components={{
        a: ({ href, children }) => safeUrl(href) ? <a href={safeUrl(href)} rel="noreferrer noopener" target="_blank">{children}</a> : <span>{children}</span>,
        img: ({ alt }) => <span className="muted">{alt ? `[Изображение: ${alt}]` : '[Изображение]'}</span>,
        table: ({ children }) => <div className="mi-table-wrap"><table>{children}</table></div>
      }}>{text}</ReactMarkdown>
  </div>
}

export function Formula({ formula }: { formula: FormulaSpec }) {
  const mode = formula.mode ?? 'plain'
  let latexMarkup = ''
  if (mode === 'latex' && formula.value) {
    try {
      latexMarkup = katex.renderToString(formula.value.trim(), { ...limits, displayMode: true, throwOnError: false, output: 'htmlAndMathml' })
    } catch { latexMarkup = '' }
  }
  return <div className="mi-formula">
    {formula.label && <strong className="mi-formula-label">{formula.label}</strong>}
    {mode === 'fraction' ? <div className="mi-fraction-wrap">
      <span className="mi-fraction"><span>{formula.numerator || 'Числитель'}</span><span>{formula.denominator || 'Знаменатель'}</span></span>
      {formula.suffix && <span>{formula.suffix}</span>}
    </div> : latexMarkup ? <div className="mi-latex" dangerouslySetInnerHTML={{ __html: latexMarkup }} /> :
      <div className="mi-formula-plain">{formula.value || 'Формула пока не заполнена'}</div>}
    {!!formula.variables?.length && <dl className="mi-variables">
      {formula.variables.map((item, index) => <div key={index}><dt>{item.symbol}</dt><dd>{item.description}</dd></div>)}
    </dl>}
  </div>
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="panel mi-detail-section detail-section"><h2>{title}</h2>{children}</section>
}

function CodeBlock({ snippet, toast }: { snippet: Snippet; toast: (s: string) => void }) {
  const lang = snippet.lang.toLowerCase()
  const syntax = ['python', 'dax'].includes(lang) ? lang : langs.slice(0, 7).some(l => l.toLowerCase() === lang) ? 'sql' : null
  const marked = syntax ? hljs.highlight(snippet.code, { language: syntax, ignoreIllegals: true }).value : null
  return <div className="mi-code">
    <div className="mi-code-head"><span className="pill">{snippet.lang}</span><strong>{snippet.title}</strong>
      <button type="button" className="button mi-small print-hide" onClick={() => void copyText(snippet.code).then(() => toast('Код скопирован')).catch(() => toast('Не удалось скопировать код'))}>Копировать</button>
    </div>
    <pre>{marked ? <code dangerouslySetInnerHTML={{ __html: marked }} /> : <code>{snippet.code}</code>}</pre>
  </div>
}

function Gallery({ images }: { images: Media[] }) {
  const [selected, setSelected] = useState<Media | null>(null)
  const modal = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (selected && modal.current && !modal.current.open) modal.current.showModal()
  }, [selected])
  return <>
    <div className="mi-media-grid media-grid">{images.map(img =>
      <figure key={img.id}>
        <button type="button" className="mi-image-button" onClick={() => setSelected(img)} aria-label={`Увеличить: ${img.alt || img.name}`}>
          <img src={`/api/media/${encodeURIComponent(img.id)}`} alt={img.alt || img.name} loading="lazy" decoding="async" />
        </button>
        {(img.alt || img.name) && <figcaption>{img.alt || img.name}</figcaption>}
      </figure>
    )}</div>
    {selected && <dialog ref={modal} className="mi-media-dialog print-hide" aria-label="Просмотр изображения" onClose={() => setSelected(null)}>
      <div className="mi-dialog-toolbar"><strong>{selected.alt || selected.name}</strong><button autoFocus type="button" className="button" onClick={() => modal.current?.close()}>Закрыть</button></div>
      <img src={`/api/media/${encodeURIComponent(selected.id)}`} alt={selected.alt || selected.name} />
    </dialog>}
  </>
}

function Content({ metric, allMetrics, navigate, toast }: { metric: RecordData; allMetrics: any[]; navigate: Context['navigate']; toast: Context['toast'] }) {
  const terms = conditions.filter(([key]) => metric[key])
  const advice = application.filter(([key]) => metric[key])
  const references = (metric.links ?? []).filter(l => !!safeUrl(l.url))
  const dashboards = references.filter(l => l.kind === 'dashboard')
  const sources = references.filter(l => l.kind !== 'dashboard')
  const related = (metric.related ?? []).map(id => allMetrics.find(item => item.id === id && !item.deletedAt)).filter(Boolean)
  return <div className="mi-content">
    {(metric.description || metric.business) && <Section title="Что измеряет">
      <Rich text={metric.description} />
      {metric.business && <div className="mi-callout"><strong>Зачем это бизнесу</strong><Rich text={metric.business} /></div>}
    </Section>}
    {!!metric.formulas?.length && <Section title="Формулы">
      <div className="mi-stack">{metric.formulas.map((formula, index) => <Formula key={index} formula={formula} />)}</div>
    </Section>}
    {metric.example && <Section title="Пример расчёта"><Rich text={metric.example} /></Section>}
    {!!terms.length && <Section title="Правила расчёта">
      <dl className="mi-metadata">{terms.map(([key, label]) => <div key={key}><dt>{label}</dt><dd><Rich text={String(metric[key])} /></dd></div>)}</dl>
    </Section>}
    {!!advice.length && <Section title="Как использовать">
      <div className="mi-stack">{advice.map(([key, label]) => <div key={key}><h3>{label}</h3><Rich text={String(metric[key])} /></div>)}</div>
    </Section>}
    {!!metric.snippets?.length && <Section title="Примеры кода">
      <div className="mi-stack">{metric.snippets.map((snippet, index) => <CodeBlock key={index} snippet={snippet} toast={toast} />)}</div>
    </Section>}
    {(!!dashboards.length || !!metric.images?.length) && <Section title="Как выглядит на практике">
      {!!dashboards.length && <ul className="mi-links">{dashboards.map((link, index) => <li key={index}><a href={safeUrl(link.url)} rel="noopener noreferrer" target="_blank">{link.title || link.url} ↗</a></li>)}</ul>}
      {!!metric.images?.length && <Gallery images={metric.images} />}
    </Section>}
    {(!!sources.length || !!related.length) && <Section title="Источники и связанные метрики">
      {!!sources.length && <ul className="mi-links">{sources.map((link, index) => <li key={index}><a href={safeUrl(link.url)} rel="noopener noreferrer" target="_blank">{link.title || link.url} ↗</a></li>)}</ul>}
      {!!related.length && <div className="mi-button-row">{related.map(item => <button key={item.id} type="button" className="button" onClick={() => navigate(`/metrics/${encodeURIComponent(item.id)}`)}>{item.title}</button>)}</div>}
    </Section>}
    {(metric.notes || !!metric.custom?.length) && <Section title="Заметки">
      <Rich text={metric.notes} />
      {!!metric.custom?.length && <dl className="mi-metadata">{metric.custom.map((item, index) => <div key={index}><dt>{item.label}</dt><dd><Rich text={item.value} /></dd></div>)}</dl>}
    </Section>}
  </div>
}

function TitleBlock({ metric, categories }: { metric: RecordData; categories: Category[] }) {
  return <header className="panel mi-record-title">
    <div>
      <div className="muted mi-crumb">{categoryPath(categories, metric.category) || 'Карточка метрики'}</div>
      <h1>{metric.title || 'Без названия'}</h1>
      {(metric.abbr || metric.en) && <p className="mi-alias muted">{[metric.abbr, metric.en].filter(Boolean).join(' · ')}</p>}
      <p className="mi-summary">{metric.summary}</p>
      {!!metric.tags?.length && <div className="mi-button-row">{metric.tags.map((tag, i) => <span className="pill" key={i}>{tag}</span>)}</div>}
    </div>
    <img className="mi-archivist" src="/archivist.svg" alt="" width="58" height="58" />
  </header>
}

export default function MetricDetail({ metric, categories, allMetrics, navigate, toast, reload, archived = false }: Context & { metric: RecordData; archived?: boolean }) {
  const [history, setHistory] = useState<History[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [snapshot, setSnapshot] = useState<{ version: number; record: RecordData } | null>(null)
  const id = encodeURIComponent(metric.id ?? '')
  const base = `/api/metrics/${id}`
  const removed = archived || !!metric.deletedAt

  async function loadHistory() {
    try { setHistory(await request<History[]>(`${base}/history`)) }
    catch (error) { setHistory(null); toast((error as Error).message) }
  }

  async function previewVersion(version: number) {
    try { setSnapshot({ version, record: await request<RecordData>(`${base}/history/${version}`) }) }
    catch (error) { toast((error as Error).message) }
  }

  async function change(path: string, method: string, body: unknown, message: string, go?: (value: any) => void) {
    setBusy(true)
    try {
      const result = await request(path, method, body)
      await reload()
      if (historyOpen && !go) { setSnapshot(null); await loadHistory() }
      toast(message)
      go?.(result)
    } catch (error) {
      toast((error as Error).message)
    } finally { setBusy(false) }
  }

  return <article className="mi-detail-page">
    <div className="mi-button-row print-hide">
      <button type="button" className="button" onClick={() => navigate('/catalog')}>← Каталог</button>
      {removed ? <button type="button" className="button primary" disabled={busy} onClick={() => void change(`${base}/restore`, 'POST', {}, 'Метрика восстановлена', () => navigate(`/metrics/${id}`))}>Восстановить</button> : <>
        <button type="button" className="button primary" onClick={() => navigate(`/metrics/${id}/edit`)}>Редактировать</button>
        <button type="button" className="button" disabled={busy} aria-pressed={!!metric.favorite} onClick={() => void change(`${base}/favorite`, 'PATCH', { favorite: !metric.favorite }, metric.favorite ? 'Удалено из избранного' : 'Добавлено в избранное')}>{metric.favorite ? '★ В избранном' : '☆ В избранное'}</button>
        <button type="button" className="button" disabled={busy} onClick={() => void change(`${base}/duplicate`, 'POST', {}, 'Копия создана', result => navigate(`/metrics/${encodeURIComponent(result.id)}`))}>Дублировать</button>
      </>}
      <a className="button" href={`${base}/export?format=md`} download>Markdown</a>
      <button type="button" className="button" onClick={() => window.print()}>Сохранить в PDF</button>
      <button type="button" className="button" aria-expanded={historyOpen} onClick={() => { setHistoryOpen(!historyOpen); if (!historyOpen) void loadHistory() }}>История версий</button>
      {!removed && <button type="button" className="button danger" disabled={busy} onClick={() => {
        if (window.confirm('Переместить метрику в корзину? Её можно будет восстановить.')) void change(base, 'DELETE', undefined, 'Метрика перемещена в корзину', () => navigate('/catalog'))
      }}>Удалить</button>}
    </div>
    <TitleBlock metric={metric} categories={categories} />
    {removed && <div className="mi-callout print-hide">Эта карточка в корзине. Восстанови её, чтобы снова редактировать.</div>}
    {historyOpen && <div className="panel mi-detail-section print-hide">
      <h2>История версий</h2>
      {history === null ? <p className="muted">Загружаем историю…</p> : !history.length ? <p className="muted">Пока нет сохранённых версий.</p> :
        <ul className="mi-history">{history.map(item => <li key={item.version}>
          <div><strong>Версия {item.version}{item.title && item.title !== metric.title ? ` · ${item.title}` : ''}</strong><p className="muted">{[showDate(item.createdAt), ({ create: 'Создание', update: 'Редактирование', import: 'Импорт', restore: 'Восстановление', seed: 'Начальный каталог', delete: 'Перемещение в корзину' } as Record<string, string>)[item.reason ?? ''] || item.reason].filter(Boolean).join(' · ')}</p></div>
          <div className="mi-button-row">
            <button type="button" className="button mi-small" onClick={() => void previewVersion(item.version)}>Посмотреть</button>
            {item.version === metric.revision ? <span className="pill">Текущая</span> : !removed && <button type="button" className="button mi-small" disabled={busy} onClick={() => {
              if (window.confirm(`Восстановить версию ${item.version}? Текущая версия останется в истории.`)) void change(`${base}/history/${item.version}/restore`, 'POST', {}, `Восстановлена версия ${item.version}`)
            }}>Восстановить</button>}
          </div>
        </li>)}</ul>}
      {snapshot && <div className="mi-snapshot">
        <div className="mi-editor-actions"><strong>Просмотр версии {snapshot.version}</strong><button type="button" className="button mi-small" onClick={() => setSnapshot(null)}>Закрыть версию</button></div>
        <TitleBlock metric={snapshot.record} categories={categories} />
        <Content metric={snapshot.record} allMetrics={allMetrics} navigate={navigate} toast={toast} />
      </div>}
    </div>}
    <Content metric={metric} allMetrics={allMetrics} navigate={navigate} toast={toast} />
    {(metric.updatedAt || metric.createdAt) && <footer className="muted mi-record-footer">{[metric.createdAt && `Создана ${showDate(metric.createdAt)}`, metric.updatedAt && `Обновлена ${showDate(metric.updatedAt)}`].filter(Boolean).join(' · ')}</footer>}
  </article>
}

type Input = { label: string; value?: string; change: (value: string) => void; placeholder?: string; required?: boolean; area?: boolean; mono?: boolean; type?: string }
function InputField({ label, value, change, placeholder, required, area, mono, type }: Input) {
  return <label className="mi-input"><span>{label}{required && <span className="mi-required"> *</span>}</span>
    {area ? <textarea rows={3} value={value ?? ''} required={required} placeholder={placeholder} className={mono ? 'mi-mono' : undefined} onChange={e => change(e.target.value)} />
      : <input type={type ?? 'text'} value={value ?? ''} required={required} placeholder={placeholder} className={mono ? 'mi-mono' : undefined} onChange={e => change(e.target.value)} />}
  </label>
}

function Group({ title, caption, children, open }: { title: string; caption?: string; children: ReactNode; open?: boolean }) {
  return <details className="panel mi-form-group" open={open}>
    <summary><span><strong>{title}</strong>{caption && <small className="muted">{caption}</small>}</span><span className="mi-chevron" aria-hidden="true">⌄</span></summary>
    <div className="mi-group-body mi-stack">{children}</div>
  </details>
}

function NewLine({ text, action }: { text: string; action: () => void }) {
  return <button type="button" className="button mi-add" onClick={action}>+ {text}</button>
}

function EditCard({ children, title, remove }: { children: ReactNode; title: string; remove: () => void }) {
  return <div className="mi-edit-card mi-stack"><div className="mi-edit-card-head"><strong>{title}</strong><button type="button" className="button danger mi-small" aria-label={`Убрать: ${title}`} onClick={remove}>Убрать</button></div>{children}</div>
}

function normalized(draft: RecordData): RecordData {
  return {
    ...draft, title: draft.title.trim(), summary: draft.summary.trim(), category: draft.category.trim(),
    tags: [...new Set((draft.tags ?? []).map(x => x.trim()).filter(Boolean))],
    formulas: (draft.formulas ?? []).filter(item => item.mode === 'fraction' ? item.numerator?.trim() || item.denominator?.trim() : item.value?.trim())
      .map(item => ({ ...item, variables: item.variables?.filter(v => v.symbol.trim() || v.description.trim()) ?? [] })),
    snippets: (draft.snippets ?? []).filter(item => item.code.trim()),
    links: (draft.links ?? []).filter(item => item.title.trim() || item.url.trim()).map(item => ({ ...item, title: item.title.trim(), url: item.url.trim() })),
    custom: (draft.custom ?? []).filter(item => item.label.trim() || item.value.trim())
  }
}

export function MetricEditor({ initial, categories, allMetrics, navigate, toast, reload }: Context & { initial?: RecordData }) {
  const [draft, setDraft] = useState<RecordData>(() => initial ? { ...initial } : { title: '', category: '', summary: '' })
  const [tagLine, setTagLine] = useState((initial?.tags ?? []).join(', '))
  const [preview, setPreview] = useState(false)
  const [busy, setBusy] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')
  const [relatedQuery, setRelatedQuery] = useState('')
  const change = <K extends keyof RecordData>(key: K, value: RecordData[K]) => setDraft(old => ({ ...old, [key]: value }))
  const replace = <T,>(list: T[], index: number, value: T) => list.map((item, i) => index === i ? value : item)
  const remove = <T,>(list: T[], index: number) => list.filter((_, i) => i !== index)
  const { formulas = [], snippets = [], links = [], custom = [], images = [], related = [] } = draft
  const dashboardLinks = links.filter(item => item.kind === 'dashboard')
  const sourceLinks = links.filter(item => item.kind !== 'dashboard')
  const categoryChoices = categories.slice().sort((a, b) => categoryPath(categories, a.id).localeCompare(categoryPath(categories, b.id), 'ru'))
  const mediaPath = (image: Media) => `/api/media/${encodeURIComponent(image.id)}`
  const cancel = () => navigate(initial?.id ? `/metrics/${encodeURIComponent(initial.id)}` : '/catalog')
  const readyDraft = () => normalized({ ...draft, tags: tagLine.split(',') })

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const value = readyDraft()
    setError('')
    if (!value.title || !value.summary || !value.category) { setError('Заполни название, раздел и краткое описание.'); return }
    if (value.links?.some(item => !safeUrl(item.url))) { setError('У каждой ссылки должен быть корректный адрес http:// или https://.'); return }
    if (value.formulas?.some(item => item.mode === 'fraction' && (!item.numerator?.trim() || !item.denominator?.trim()))) {
      setError('Заполни числитель и знаменатель каждой дроби.'); return
    }
    for (const [index, item] of (value.formulas ?? []).entries()) {
      if (item.mode !== 'latex') continue
      try {
        katex.renderToString(item.value?.trim() ?? '', { ...limits, strict: 'ignore', throwOnError: true })
      } catch {
        setError(`Проверь LaTeX в формуле ${item.label || index + 1}. Попробуй убрать внешние знаки $ или открой подсказку.`)
        return
      }
    }
    if (value.custom?.some(item => !item.label.trim())) { setError('Укажи название каждого пользовательского поля.'); return }
    const { deletedAt, updatedAt, createdAt, revision, ...body } = value
    setBusy(true)
    try {
      const record = initial?.id
        ? await request<RecordData>(`/api/metrics/${encodeURIComponent(initial.id)}${initial.revision ? `?revision=${initial.revision}` : ''}`, 'PUT', body)
        : await request<RecordData>('/api/metrics', 'POST', body)
      await reload()
      toast('Метрика сохранена')
      navigate(`/metrics/${encodeURIComponent(record?.id ?? initial?.id ?? '')}`)
    } catch (cause) {
      setError((cause as Error).message)
    } finally { setBusy(false) }
  }

  async function addImages(files: FileList | null) {
    if (!files?.length) return
    setUploading(true)
    setError('')
    for (const file of Array.from(files)) {
      try {
        const data = new FormData()
        data.append('file', file)
        const image = await request<Media>('/api/media', 'POST', data)
        setDraft(old => ({ ...old, images: (old.images ?? []).some(item => item.id === image.id) ? old.images : [...(old.images ?? []), image] }))
      } catch (cause) { setError(`${file.name}: ${(cause as Error).message}`) }
    }
    setUploading(false)
  }

  function linkFields(items: Reference[], kind: 'source' | 'dashboard') {
    const other = kind === 'source' ? dashboardLinks : sourceLinks
    const update = (result: Reference[]) => change('links', [...other, ...result])
    return <>
      {items.map((item, index) => <EditCard key={index} title={`Ссылка ${index + 1}`} remove={() => update(remove(items, index))}>
        <div className="mi-form-grid">
          <InputField label="Подпись ссылки" value={item.title} change={title => update(replace(items, index, { ...item, title }))} />
          <InputField label="URL" type="url" value={item.url} placeholder="https://…" change={url => update(replace(items, index, { ...item, url }))} />
        </div>
      </EditCard>)}
      <NewLine text={kind === 'dashboard' ? 'Добавить дашборд' : 'Добавить источник'} action={() => update([...items, { title: '', url: '', kind }])} />
    </>
  }

  return <form className="mi-editor" onSubmit={submit} noValidate>
    <header className="mi-editor-heading">
      <div><button type="button" className="button" onClick={cancel}>← Назад</button><h1>{initial?.id ? 'Редактировать метрику' : 'Новая метрика'}</h1></div>
      <img className="mi-archivist" src="/archivist.svg" alt="" width="58" height="58" />
    </header>
    <div className="mi-editor-actions">
      <button type="button" className="button" onClick={() => setPreview(!preview)}>{preview ? 'Вернуться к редактированию' : 'Предпросмотр'}</button>
      <button type="submit" className="button primary" disabled={busy || uploading}>{busy ? 'Сохраняем…' : 'Сохранить метрику'}</button>
    </div>
    {error && <div className="mi-form-error" role="alert">{error}</div>}
    {preview && <article className="mi-preview" aria-label="Предпросмотр карточки"><TitleBlock metric={readyDraft()} categories={categories} /><Content metric={readyDraft()} allMetrics={allMetrics} navigate={() => {}} toast={toast} /></article>}
    <div className="mi-stack" hidden={preview}>
      <Group title="Основное" caption="Название, раздел, описание" open>
        <div className="mi-form-grid">
          <InputField label="Название метрики" value={draft.title} required change={v => change('title', v)} placeholder="Конверсия в покупку" />
          <label className="mi-input"><span>Раздел <span className="mi-required">*</span></span>
            <select value={draft.category} required onChange={e => change('category', e.target.value)}>
              <option value="">Выбери раздел</option>{categoryChoices.map(item => <option key={item.id} value={item.id}>{categoryPath(categories, item.id)}</option>)}
            </select>
          </label>
          <InputField label="Английское название" value={draft.en} change={v => change('en', v)} />
          <InputField label="Аббревиатура" value={draft.abbr} change={v => change('abbr', v)} />
        </div>
        <InputField label="Краткое описание" value={draft.summary} required area change={v => change('summary', v)} placeholder="Доля посетителей, совершивших хотя бы одну покупку." />
        <InputField label="Подробное объяснение (Markdown)" value={draft.description} area change={v => change('description', v)} />
        <InputField label="Бизнес-смысл" value={draft.business} area change={v => change('business', v)} />
        <InputField label="Теги через запятую" value={tagLine} change={setTagLine} />
      </Group>
      <Group title="Формулы и примеры" caption="Текст, дробь без разметки или LaTeX" open>
        <a className="button mi-add" href="/guide" target="_blank" rel="noopener noreferrer">Как писать формулы ↗</a>
        {formulas.map((formula, index) => {
          const update = (patch: Partial<FormulaSpec>) => change('formulas', replace(formulas, index, { ...formula, ...patch }))
          const vars = formula.variables ?? []
          return <EditCard key={index} title={`Формула ${index + 1}`} remove={() => change('formulas', remove(formulas, index))}>
            <div className="mi-form-grid">
              <InputField label="Название варианта" value={formula.label} change={label => update({ label })} placeholder="По уникальным пользователям" />
              <label className="mi-input"><span>Режим формулы</span><select value={formula.mode ?? 'plain'} onChange={e => update({ mode: e.target.value as FormulaSpec['mode'] })}>
                <option value="plain">Обычный текст</option><option value="fraction">Дробь</option><option value="latex">LaTeX</option>
              </select></label>
            </div>
            {formula.mode === 'fraction' ? <div className="mi-form-grid">
              <InputField label="Числитель" value={formula.numerator} change={numerator => update({ numerator })} />
              <InputField label="Знаменатель" value={formula.denominator} change={denominator => update({ denominator })} />
              <InputField label="После дроби" value={formula.suffix} change={suffix => update({ suffix })} placeholder="× 100%" />
            </div> : <InputField label={formula.mode === 'latex' ? 'LaTeX без внешних знаков $' : 'Текст формулы'} value={formula.value} change={value => update({ value })} mono={formula.mode === 'latex'} />}
            {vars.map((entry, idx) => <div key={idx} className="mi-variable-row">
              <InputField label="Переменная" value={entry.symbol} change={symbol => update({ variables: replace(vars, idx, { ...entry, symbol }) })} />
              <InputField label="Что означает" value={entry.description} change={description => update({ variables: replace(vars, idx, { ...entry, description }) })} />
              <button type="button" className="button mi-small" aria-label="Убрать переменную" onClick={() => update({ variables: remove(vars, idx) })}>×</button>
            </div>)}
            <NewLine text="Добавить переменную" action={() => update({ variables: [...vars, { symbol: '', description: '' }] })} />
            <Formula formula={formula} />
          </EditCard>
        })}
        <NewLine text="Добавить формулу" action={() => change('formulas', [...formulas, { mode: 'plain', label: '', value: '' }])} />
        <InputField label="Пример расчёта (Markdown)" value={draft.example} area change={v => change('example', v)} />
      </Group>
      <Group title="Правила расчёта" caption="Выборка, период, ограничения">
        <div className="mi-form-grid">{conditions.map(([field, label], index) =>
          <InputField key={field} label={label} value={String(draft[field] ?? '')} area={index > 3} change={v => change(field, v)} />)}</div>
      </Group>
      <Group title="Как применять" caption="Интерпретация, практические случаи и ошибки">
        <div className="mi-form-grid">{application.map(([field, label]) =>
          <InputField key={field} label={label} value={String(draft[field] ?? '')} area change={v => change(field, v)} />)}</div>
      </Group>
      <Group title="Примеры кода" caption="SQL, Python и DAX">
        {snippets.map((item, index) => {
          const update = (patch: Partial<Snippet>) => change('snippets', replace(snippets, index, { ...item, ...patch }))
          return <EditCard key={index} title={`Пример ${index + 1}`} remove={() => change('snippets', remove(snippets, index))}>
            <div className="mi-form-grid">
              <label className="mi-input"><span>Язык или диалект</span><select value={item.lang} onChange={e => update({ lang: e.target.value })}>
                {[...new Set([...langs, item.lang])].map(lang => <option key={lang}>{lang}</option>)}
              </select></label>
              <InputField label="Название примера" value={item.title} change={title => update({ title })} />
            </div>
            <InputField label="Код" value={item.code} area mono change={code => update({ code })} />
          </EditCard>
        })}
        <NewLine text="Добавить пример кода" action={() => change('snippets', [...snippets, { lang: 'PostgreSQL', title: '', code: '' }])} />
      </Group>
      <Group title="Как выглядит на практике" caption="Дашборды и изображения">
        {linkFields(dashboardLinks, 'dashboard')}
        <label className="mi-input"><span>{uploading ? 'Загружаем изображения…' : 'Прикрепить изображение'}</span><input type="file" accept="image/png,image/jpeg,image/webp" multiple disabled={uploading}
          onChange={e => { void addImages(e.target.files); e.target.value = '' }} /><small className="muted">PNG, JPEG или WebP. Изображения сохраняются в локальной базе.</small></label>
        {images.map((image, index) => <EditCard key={image.id} title={image.name} remove={() => change('images', remove(images, index))}>
          <img className="mi-editor-thumb" src={mediaPath(image)} alt={image.alt || image.name} />
          <InputField label="Подпись к изображению" value={image.alt} change={alt => change('images', replace(images, index, { ...image, alt }))} />
        </EditCard>)}
      </Group>
      <Group title="Источники и связи" caption="Документация и похожие метрики">
        {linkFields(sourceLinks, 'source')}
        <InputField label="Найти связанную метрику" value={relatedQuery} change={setRelatedQuery} placeholder="Название или аббревиатура" />
        {related.length > 0 && <div className="mi-button-row">{related.map(id => <button type="button" className="button mi-small" key={id}
          aria-label={`Убрать связь: ${allMetrics.find(m => m.id === id)?.title ?? id}`} onClick={() => change('related', related.filter(value => value !== id))}>{allMetrics.find(m => m.id === id)?.title ?? id} ×</button>)}</div>}
        {relatedQuery.trim() && <div className="mi-related-options">{allMetrics.filter(m => !m.deletedAt && m.id !== initial?.id && !related.includes(m.id) && `${m.title} ${m.en ?? ''} ${m.abbr ?? ''}`.toLowerCase().includes(relatedQuery.trim().toLowerCase())).slice(0, 8).map(item =>
          <button type="button" className="button mi-small" key={item.id} onClick={() => { change('related', [...related, item.id]); setRelatedQuery('') }}>+ {item.title}</button>)}</div>}
      </Group>
      <Group title="Заметки и свои поля" caption="Материалы, которые не вошли в основные блоки">
        <InputField label="Личные заметки (Markdown)" value={draft.notes} area change={v => change('notes', v)} />
        {custom.map((item, index) => <EditCard key={index} title={`Поле ${index + 1}`} remove={() => change('custom', remove(custom, index))}>
          <InputField label="Название поля" value={item.label} change={label => change('custom', replace(custom, index, { ...item, label }))} />
          <InputField label="Значение поля" value={item.value} area change={value => change('custom', replace(custom, index, { ...item, value }))} />
        </EditCard>)}
        <NewLine text="Добавить своё поле" action={() => change('custom', [...custom, { label: '', value: '' }])} />
      </Group>
    </div>
  </form>
}
