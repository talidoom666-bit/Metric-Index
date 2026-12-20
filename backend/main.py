import json
import os
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Literal

import yaml
from fastapi import BackgroundTasks, FastAPI, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .catalog import (
    MAX_CATALOG, check_metric, check_section_graph, check_tree, ensure_content, fail,
    import_apply, import_plan, pack, portable_bundle, read_document,
)
from .db import ROOT, dump, loads, metric_value, migrate, new_id, section_rows, timestamp, tx, write_metric
from .files import MAX_BACKUP, backup_file, filename_header, markdown, read_bounded, restore_file, save_media, serve_media
from .models import Favorite, Metric, RELATIONS, Section, Tree

@asynccontextmanager
async def startup(app):
    migrate()
    with tx(write=True) as db:
        ensure_content(db)
    yield

app = FastAPI(title="Metric Index API", version="0.1.0", lifespan=startup, docs_url=None, redoc_url=None)
hosts = ["localhost", "127.0.0.1", "[::1]", "testserver"]
hosts.extend(x.strip() for x in os.getenv("METRIC_INDEX_HOSTS", "").split(",") if x.strip())
app.add_middleware(TrustedHostMiddleware, allowed_hosts=hosts)

@app.middleware("http")
async def local_origin(request: Request, call_next):
    if request.method not in {"GET", "HEAD", "OPTIONS"}:
        origin = request.headers.get("origin")
        host = request.headers.get("host")
        if request.headers.get("sec-fetch-site") == "cross-site" or (origin and origin not in {f"http://{host}", f"https://{host}"}):
            return JSONResponse({"detail": "Изменять каталог можно только с адреса Metric Index."}, status_code=403)
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "no-referrer"
    return response

def maybe_metric(db, ref):
    row = db.execute("SELECT * FROM metrics WHERE id=?", (ref,)).fetchone()
    if not row:
        fail("Метрика не найдена", 404)
    return row

def listed_metrics(db, archive=False):
    return [metric_value(row) for row in db.execute(
        f"SELECT * FROM metrics WHERE deleted IS {'NOT ' if archive else ''}NULL ORDER BY updated DESC,id"
    )]

@app.get("/api/health")
def health():
    return {"ok": True}

@app.get("/api/workspace")
def workspace():
    with tx() as db:
        metrics = listed_metrics(db)
        deleted = listed_metrics(db, archive=True)
        sections = section_rows(db)
        trees = [loads(x[0]) for x in db.execute("SELECT body FROM trees ORDER BY id")]
        return {
            "sections": sections, "trees": trees, "relations": RELATIONS,
            "metrics": [_summary(x) for x in metrics], "trash": [_summary(x) for x in deleted],
        }

def _summary(x):
    return {k: x[k] for k in ("id", "category", "title", "en", "abbr", "summary", "unit", "tags",
                              "favorite", "createdAt", "updatedAt", "deletedAt", "revision")} | {"hasCode": bool(x["snippets"])}

@app.get("/api/sections", response_model=list[Section])
def list_sections():
    with tx() as db:
        return section_rows(db)

def section_write(db, value, ref):
    value["id"] = ref
    sections = {x["id"]: x for x in section_rows(db)}
    sections[ref] = value
    check_section_graph(sections)
    db.execute("INSERT INTO sections VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,parent=excluded.parent,sort_order=excluded.sort_order",
               (ref, value["title"], value["parent"], value["order"]))
    return value

@app.post("/api/sections", status_code=201, response_model=Section)
def create_section(item: Section):
    with tx(write=True) as db:
        ref = item.id or new_id("section")
        if db.execute("SELECT 1 FROM sections WHERE id=?", (ref,)).fetchone():
            fail("Такой идентификатор раздела уже занят", 409)
        return section_write(db, item.model_dump(), ref)

@app.put("/api/sections/{ref}", response_model=Section)
def edit_section(ref: str, item: Section):
    with tx(write=True) as db:
        if not db.execute("SELECT 1 FROM sections WHERE id=?", (ref,)).fetchone():
            fail("Раздел не найден", 404)
        return section_write(db, item.model_dump(), ref)

@app.delete("/api/sections/{ref}")
def del_section(ref: str):
    with tx(write=True) as db:
        if db.execute("SELECT 1 FROM sections WHERE parent=?", (ref,)).fetchone():
            fail("Сначала перенеси или удали подразделы.", 409)
        if db.execute("SELECT 1 FROM metrics WHERE category=?", (ref,)).fetchone():
            fail("Сначала перенеси метрики из раздела, включая метрики в корзине.", 409)
        if not db.execute("DELETE FROM sections WHERE id=?", (ref,)).rowcount:
            fail("Раздел не найден", 404)
    return {"ok": True}

@app.get("/api/metrics")
def metrics(q: str = "", category: str = "", unit: str = "", favorite: bool = False,
            code: bool = False, trash: bool = False, limit: Annotated[int, Query(ge=1,le=500)] = 100,
            offset: Annotated[int, Query(ge=0)] = 0):
    with tx() as db:
        matches = []
        categories = {category}
        if category:
            rows = section_rows(db)
            for _ in rows:
                fixed = len(categories)
                categories.update(x["id"] for x in rows if x["parent"] in categories)
                if len(categories) == fixed:
                    break
        words = q.casefold().replace("ё", "е").split()
        for m in listed_metrics(db, trash):
            if category and m["category"] not in categories or unit and m["unit"] != unit:
                continue
            if favorite and not m["favorite"] or code and not m["snippets"]:
                continue
            hay = " ".join([m[k] for k in ("title", "en", "abbr", "summary", "description")] + m["tags"]).casefold().replace("ё", "е")
            if all(word in hay for word in words):
                matches.append(m)
        return {"count": len(matches), "results": matches[offset:offset+limit]}

@app.post("/api/metrics", status_code=201)
def create_metric(item: Metric):
    val = item.model_dump()
    val["id"] = val["id"] or new_id("metric")
    with tx(write=True) as db:
        if db.execute("SELECT 1 FROM metrics WHERE id=?", (val["id"],)).fetchone():
            fail("Этот id уже занят.", 409)
        check_metric(db, val)
        return write_metric(db, val, "Создание")

@app.get("/api/metrics/{ref}")
def one_metric(ref: str):
    with tx() as db:
        return metric_value(maybe_metric(db, ref))

@app.put("/api/metrics/{ref}")
def edit_metric(ref: str, item: Metric, revision: Annotated[int | None, Query(ge=1)] = None):
    val = item.model_dump()
    val["id"] = ref
    with tx(write=True) as db:
        row = maybe_metric(db, ref)
        if row["deleted"]:
            fail("Сначала восстанови метрику из корзины.", 409)
        if revision is not None and row["rev"] != revision:
            fail("Метрика изменена в другом окне. Обнови карточку перед сохранением.", 409)
        check_metric(db, val)
        return write_metric(db, val, "Редактирование")

@app.patch("/api/metrics/{ref}/favorite")
def favorite_metric(ref: str, item: Favorite):
    with tx(write=True) as db:
        maybe_metric(db, ref)
        db.execute("UPDATE metrics SET favorite=? WHERE id=?", (int(item.favorite), ref))
        return metric_value(maybe_metric(db, ref))

@app.delete("/api/metrics/{ref}")
def trash_metric(ref: str):
    with tx(write=True) as db:
        maybe_metric(db, ref)
        now = timestamp()
        db.execute("UPDATE metrics SET deleted=?,updated=? WHERE id=? AND deleted IS NULL", (now, now, ref))
    return {"ok": True}

@app.post("/api/metrics/{ref}/restore")
def restore_metric(ref: str):
    with tx(write=True) as db:
        maybe_metric(db, ref)
        db.execute("UPDATE metrics SET deleted=NULL,updated=? WHERE id=? AND deleted IS NOT NULL", (timestamp(), ref))
        return metric_value(maybe_metric(db, ref))

@app.post("/api/metrics/{ref}/duplicate", status_code=201)
def copy_metric(ref: str):
    with tx(write=True) as db:
        val = loads(maybe_metric(db, ref)["body"])
        base = val["title"][:158]
        title = f"{base} (копия)"
        names = {loads(r[0])["title"].casefold() for r in db.execute("SELECT body FROM metrics WHERE category=?", (val["category"],))}
        n = 2
        while title.casefold() in names:
            title = f"{base} (копия {n})"
            n += 1
        val["title"] = title
        val["id"] = new_id("metric")
        return write_metric(db, val, "Дубликат")

@app.get("/api/metrics/{ref}/history")
def history(ref: str):
    with tx() as db:
        maybe_metric(db, ref)
        rows = db.execute("SELECT * FROM revisions WHERE id=? ORDER BY version DESC", (ref,))
        return [{"version": r["version"], "createdAt": r["created"], "reason": r["reason"], "title": loads(r["body"])["title"]} for r in rows]

@app.get("/api/metrics/{ref}/history/{version}")
def history_record(ref: str, version: int):
    with tx() as db:
        row = db.execute("SELECT body FROM revisions WHERE id=? AND version=?", (ref,version)).fetchone()
        if not row:
            fail("Версия не найдена", 404)
        return loads(row[0])

@app.post("/api/metrics/{ref}/history/{version}/restore")
def restore_version(ref: str, version: int):
    with tx(write=True) as db:
        saved = maybe_metric(db, ref)
        if saved["deleted"]:
            fail("Сначала восстанови метрику из корзины.", 409)
        row = db.execute("SELECT body FROM revisions WHERE id=? AND version=?", (ref,version)).fetchone()
        if not row:
            fail("Версия не найдена", 404)
        value = loads(row["body"])
        if not db.execute("SELECT 1 FROM sections WHERE id=?", (value["category"],)).fetchone():
            value["category"] = saved["category"]
        check_metric(db, value)
        return write_metric(db, value, f"Восстановление версии {version}")

@app.get("/api/metrics/{ref}/export")
def export_metric(ref: str, format: Literal["md","json","yaml"] = "md"):
    with tx() as db:
        data = loads(maybe_metric(db, ref)["body"])
        if format == "md":
            return Response(markdown(data), media_type="text/markdown", headers=filename_header(ref + ".md"))
        data["images"] = []
        data["related"] = []
        sections = section_rows(db)
        by_id = {x["id"]: x for x in sections}
        parents = []
        section = by_id.get(data["category"])
        while section:
            parents.append(section)
            section = by_id.get(section["parent"])
        return catalog_response({"version": 1, "sections": list(reversed(parents)), "metrics": [data]}, format, ref)

@app.get("/api/trees")
def all_trees():
    with tx() as db:
        return [loads(x[0]) for x in db.execute("SELECT body FROM trees ORDER BY id")]

@app.post("/api/trees", status_code=201, response_model=Tree)
def create_tree(item: Tree):
    x = item.model_dump()
    x["id"] = x["id"] or new_id("tree")
    with tx(write=True) as db:
        check_tree(db, x)
        if db.execute("SELECT 1 FROM trees WHERE id=?", (x["id"],)).fetchone():
            fail("Идентификатор дерева уже занят.", 409)
        db.execute("INSERT INTO trees VALUES(?,?)",(x["id"],dump(x)))
    return x

@app.put("/api/trees/{ref}", response_model=Tree)
def update_tree(ref: str, item: Tree):
    x = item.model_dump()
    x["id"] = ref
    with tx(write=True) as db:
        check_tree(db, x)
        if not db.execute("UPDATE trees SET body=? WHERE id=?", (dump(x), ref)).rowcount:
            fail("Дерево не найдено", 404)
    return x

@app.delete("/api/trees/{ref}")
def delete_tree(ref: str):
    with tx(write=True) as db:
        if not db.execute("DELETE FROM trees WHERE id=?", (ref,)).rowcount:
            fail("Дерево не найдено", 404)
    return {"ok": True}

@app.post("/api/media", status_code=201)
def upload_image(file: Annotated[UploadFile, File()]):
    return save_media(file)

@app.get("/api/media/{ref}")
def get_image(ref: str):
    return serve_media(ref)

@app.post("/api/catalog/preview")
def preview_import(file: Annotated[UploadFile, File()]):
    data = pack(read_document(read_bounded(file, MAX_CATALOG), file.filename or "catalog.json"))
    with tx() as db:
        plan = import_plan(db, data)
        for change in plan["changes"]:
            change.pop("before", None)
            change.pop("after", None)
        return plan

@app.post("/api/catalog/import")
def apply_import(file: Annotated[UploadFile, File()], token: Annotated[str, Form()], replace: Annotated[list[str], Form()] = []):
    data = pack(read_document(read_bounded(file, MAX_CATALOG), file.filename or "catalog.json"))
    with tx(write=True) as db:
        return import_apply(db, data, replace, token)

def catalog_response(value, format, stem):
    body = yaml.safe_dump(value, allow_unicode=True, sort_keys=False) if format == "yaml" else json.dumps(value, ensure_ascii=False, indent=2) + "\n"
    media = "application/yaml" if format == "yaml" else "application/json"
    return Response(body, media_type=media, headers=filename_header(stem + "." + format))

@app.get("/api/catalog/export")
def export_catalog(format: Literal["json","yaml"] = "json", section: str | None = None):
    with tx() as db:
        return catalog_response(portable_bundle(db, section),format, section or "metric-index-catalog")

@app.get("/api/backup")
def download_backup(background: BackgroundTasks):
    return backup_file(background)

@app.post("/api/backup/restore")
def restore_backup(file: Annotated[UploadFile, File()], confirm: Annotated[Literal["RESTORE"], Form()]):
    return restore_file(read_bounded(file, MAX_BACKUP))

dist = Path(os.getenv("METRIC_INDEX_FRONTEND", str(ROOT / "frontend" / "dist")))
if (dist / "assets").is_dir():
    app.mount("/assets", StaticFiles(directory=dist / "assets"), name="assets")

@app.get("/{route:path}", include_in_schema=False)
def frontend(route: str):
    if route.startswith(("api/", "assets/")) or route == "api":
        raise HTTPException(404)
    built = dist / "index.html"
    if not built.is_file():
        return Response("Интерфейс не собран. Выполни npm ci и npm run build в папке frontend.", status_code=503, media_type="text/plain")
    if route in {"archivist.svg", "favicon.svg"} and (dist / route).is_file():
        return FileResponse(dist / route)
    return FileResponse(built)
