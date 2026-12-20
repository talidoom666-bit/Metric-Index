import hashlib
import io
import re
import sqlite3
import tempfile
from pathlib import Path
from urllib.parse import quote

from fastapi import BackgroundTasks
from fastapi.responses import FileResponse, Response
from PIL import Image, ImageOps, UnidentifiedImageError
from .catalog import check_section_graph, fail
from .db import PUBLIC_ID, SCHEMA_VERSION, TABLES, loads, open_db, tx
from .models import Metric, Section, Tree

MAX_IMAGE = 12 * 1024 * 1024
MAX_BACKUP = 125 * 1024 * 1024
IMAGE_TYPES = {"PNG", "JPEG", "WEBP"}
IMAGE_MIME = {"image/png", "image/jpeg", "image/webp"}

def filename_header(name, inline=False):
    return {"Content-Disposition": f"{'inline' if inline else 'attachment'}; filename*=UTF-8''{quote(name)}"}

def read_bounded(upload, limit):
    raw = upload.file.read(limit + 1)
    if len(raw) > limit:
        fail(f"Файл превышает лимит {limit // 1024 // 1024} МБ", 413)
    if not raw:
        fail("Файл пуст.")
    return raw

def encode_media(raw):
    try:
        with Image.open(io.BytesIO(raw)) as opened:
            if opened.format not in IMAGE_TYPES or opened.width * opened.height > 32_000_000 or getattr(opened, "n_frames", 1) != 1:
                fail("Нужен обычный PNG, JPG или WebP до 32 мегапикселей.")
            original_format = opened.format
            image = ImageOps.exif_transpose(opened)
            image.thumbnail((1600, 1600), Image.Resampling.LANCZOS)
            target = io.BytesIO()
            if original_format == "PNG":
                image.convert("RGBA" if ("A" in image.getbands() or "transparency" in image.info) else "RGB").save(target, "PNG", optimize=True)
                mime = "image/png"
            else:
                image.convert("RGBA" if "A" in image.getbands() else "RGB").save(target, "WEBP", quality=90, method=5)
                mime = "image/webp"
            data = target.getvalue()
            return hashlib.sha256(data).hexdigest(), mime, image.width, image.height, data
    except (OSError, ValueError, UnidentifiedImageError, Image.DecompressionBombError):
        fail("Не удалось прочитать изображение. Выбери PNG, JPG или WebP.")

def save_media(upload):
    image_id, mime, width, height, payload = encode_media(read_bounded(upload, MAX_IMAGE))
    name = re.sub(r"[\x00-\x1f]", "", (upload.filename or "Изображение").replace("\\", "/").split("/")[-1])[:220]
    with tx(write=True) as db:
        db.execute("INSERT OR IGNORE INTO media VALUES(?,?,?,?,?)", (image_id, mime, width, height, payload))
    return {"id": image_id, "width": width, "height": height, "name": name, "alt": ""}

def serve_media(image_id):
    with tx() as db:
        row = db.execute("SELECT mime,payload FROM media WHERE id=?", (image_id,)).fetchone()
    if not row:
        fail("Изображение не найдено", 404)
    return Response(row["payload"], media_type=row["mime"], headers={"Cache-Control": "private, max-age=86400"})

def backup_file(background: BackgroundTasks):
    fd, filename = tempfile.mkstemp(suffix=".sqlite3")
    import os
    os.close(fd)
    source = open_db()
    target = sqlite3.connect(filename)
    try:
        source.backup(target)
        target.execute("PRAGMA journal_mode=DELETE")
    except Exception:
        Path(filename).unlink(missing_ok=True)
        raise
    finally:
        source.close()
        target.close()
    background.add_task(Path(filename).unlink, missing_ok=True)
    return FileResponse(filename, filename="metric-index-backup.sqlite3", media_type="application/vnd.sqlite3", background=background)

def check_backup(source):
    if (source.execute("PRAGMA application_id").fetchone()[0] != PUBLIC_ID or
            source.execute("PRAGMA user_version").fetchone()[0] != SCHEMA_VERSION):
        fail("Это не совместимая резервная копия Metric Index.")
    tables = set()
    for entry in source.execute("SELECT type,name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'"):
        if entry["type"] not in {"table", "index"}:
            fail("Резервная копия содержит неподдерживаемые объекты.")
        if entry["type"] == "table":
            tables.add(entry["name"])
    if tables != TABLES.keys():
        fail("Структура резервной копии не совпадает с форматом Metric Index.")
    for name, columns in TABLES.items():
        if tuple(x["name"] for x in source.execute(f"PRAGMA table_info({name})")) != columns:
            fail("Резервная копия повреждена или несовместима.")
    if source.execute("PRAGMA integrity_check").fetchone()[0] != "ok" or source.execute("PRAGMA foreign_key_check").fetchone():
        fail("Проверка целостности резервной копии не прошла.")
    sections = {}
    for u in source.execute("SELECT * FROM sections"):
        item = Section(id=u["id"], title=u["title"], parent=u["parent"], order=u["sort_order"]).model_dump()
        sections[item["id"]] = item
    check_section_graph(sections)
    metrics = {x[0] for x in source.execute("SELECT id FROM metrics")}
    media = set()
    for row in source.execute("SELECT * FROM media"):
        payload = row["payload"]
        if not isinstance(payload, bytes) or len(payload) > MAX_IMAGE or hashlib.sha256(payload).hexdigest() != row["id"]:
            fail("Резервная копия содержит повреждённое изображение.")
        with Image.open(io.BytesIO(payload)) as img:
            if (row["mime"] not in IMAGE_MIME or Image.MIME.get(img.format) != row["mime"] or
                    img.size != (row["width"], row["height"]) or max(img.size) > 1600):
                fail("В резервной копии найден неподходящий формат изображения.")
            img.verify()
        media.add(row["id"])
    for table in ("metrics", "revisions"):
        for row in source.execute(f"SELECT * FROM {table}"):
            model = Metric.model_validate(loads(row["body"]))
            if (model.id != row["id"] or any(x.id not in media for x in model.images) or
                    (table == "metrics" and (model.category != row["category"] or model.category not in sections
                     or not set(model.related) <= metrics))
                    or (table == "metrics" and (not isinstance(row["rev"], int) or row["rev"] < 1))):
                fail("Резервная копия содержит несогласованные связи.")
    for row in source.execute("SELECT * FROM trees"):
        tree = Tree.model_validate(loads(row["body"]))
        if tree.id != row["id"] or not {node.metric for node in tree.nodes} <= metrics:
            fail("Резервная копия содержит несогласованное дерево.")
    if source.execute("SELECT 1 FROM meta WHERE key='seeded' AND value='1'").fetchone() is None:
        fail("Не найдена версия начального каталога.")
    return len(metrics)

def restore_file(raw):
    if not raw.startswith(b"SQLite format 3\x00"):
        fail("Выбери файл резервной копии .sqlite3")
    with tempfile.TemporaryDirectory() as folder:
        filename = Path(folder) / "incoming.sqlite3"
        filename.write_bytes(raw)
        source = sqlite3.connect(filename.as_uri() + "?mode=ro&immutable=1", uri=True)
        source.row_factory = sqlite3.Row
        source.execute("PRAGMA trusted_schema=OFF")
        try:
            count = check_backup(source)
            with tx(write=True) as db:
                db.execute("PRAGMA defer_foreign_keys=ON")
                for name in reversed(TABLES):
                    db.execute(f"DELETE FROM {name}")
                for name, columns in TABLES.items():
                    names = ",".join(columns)
                    marks = ",".join("?" for _ in columns)
                    db.executemany(f"INSERT INTO {name}({names}) VALUES({marks})",
                                   (tuple(c) for c in source.execute(f"SELECT {names} FROM {name}")))
            return {"metrics": count}
        except (sqlite3.Error, ValueError, OSError, TypeError):
            fail("Не удалось восстановить резервную копию. Текущие данные не затронуты.")
        finally:
            source.close()

FIELDS = {
    "description": "Простыми словами", "business": "Бизнес-смысл", "unit": "Единица измерения",
    "period": "Периодичность", "grain": "Объект подсчёта", "window": "Окно и период",
    "filters": "Фильтры и исключения", "edgeCases": "Спорные случаи", "example": "Пример",
    "interpretation": "Интерпретация", "useWhen": "Когда применять", "avoidWhen": "Когда не применять",
    "pitfalls": "Типичные ошибки", "sources": "Источники данных", "notes": "Заметки",
}

def markdown(metric):
    lines = [f"# {metric['title']}", "", metric["summary"], ""]
    if metric["abbr"] or metric["en"]:
        lines += [" · ".join(x for x in (metric["abbr"], metric["en"]) if x), ""]
    for key, label in FIELDS.items():
        if metric.get(key):
            lines += [f"## {label}", "", metric[key], ""]
    for formula in metric["formulas"]:
        lines += [f"## {formula['label'] or 'Формула'}", ""]
        if formula["mode"] == "latex":
            lines += ["$$", formula["value"], "$$"]
        elif formula["mode"] == "fraction":
            lines += [f"({formula['numerator']}) / ({formula['denominator']}) {formula['suffix']}".rstrip()]
        else:
            lines += [formula["value"]]
        for x in formula["variables"]:
            lines += [f"- {x['symbol']}: {x['description']}"]
        lines += [""]
    for code in metric["snippets"]:
        max_run = max((len(x) for x in re.findall(r"`+", code["code"])), default=0)
        fence = "`" * max(3, max_run + 1)
        lang = "python" if code["lang"] == "Python" else "dax" if code["lang"] == "DAX" else "sql"
        lines += [f"## {code['title'] or code['lang']}", "", fence + lang, code["code"], fence, ""]
    for item in metric["custom"]:
        lines += [f"## {item['label']}", "", item["value"], ""]
    if metric["links"]:
        lines += ["## Ссылки и примеры", ""] + [f"- {x['title']}: {x['url']}" for x in metric["links"]] + [""]
    if metric["tags"]:
        lines += ["Теги: " + ", ".join(metric["tags"])]
    return "\n".join(lines)
