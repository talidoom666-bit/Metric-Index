import json
import os
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
SCHEMA_VERSION = 1
PUBLIC_ID = 0x4D494458

SCHEMA = """
CREATE TABLE IF NOT EXISTS sections (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, parent TEXT REFERENCES sections(id),
    sort_order INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS media (
    id TEXT PRIMARY KEY, mime TEXT NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL,
    payload BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS metrics (
    id TEXT PRIMARY KEY, category TEXT NOT NULL REFERENCES sections(id), body TEXT NOT NULL,
    created TEXT NOT NULL, updated TEXT NOT NULL, deleted TEXT, favorite INTEGER NOT NULL DEFAULT 0,
    rev INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_metric_section ON metrics(category);
CREATE INDEX IF NOT EXISTS idx_metric_updated ON metrics(updated);
CREATE TABLE IF NOT EXISTS revisions (
    id TEXT NOT NULL REFERENCES metrics(id) ON DELETE CASCADE,
    version INTEGER NOT NULL, body TEXT NOT NULL, created TEXT NOT NULL, reason TEXT NOT NULL,
    PRIMARY KEY (id, version)
);
CREATE TABLE IF NOT EXISTS trees (
    id TEXT PRIMARY KEY, body TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY, value TEXT NOT NULL
);
"""

TABLES = {
    "sections": ("id", "title", "parent", "sort_order"),
    "media": ("id", "mime", "width", "height", "payload"),
    "metrics": ("id", "category", "body", "created", "updated", "deleted", "favorite", "rev"),
    "revisions": ("id", "version", "body", "created", "reason"),
    "trees": ("id", "body"),
    "meta": ("key", "value"),
}

def path():
    return Path(os.getenv("METRIC_INDEX_DB", str(ROOT / "data" / "metric-index.sqlite3"))).resolve()

def open_db(target=None):
    target = target or path()
    target.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(target, timeout=10)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    return db

@contextmanager
def tx(write=False):
    db = open_db()
    try:
        db.execute("BEGIN IMMEDIATE" if write else "BEGIN")
        yield db
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()

def migrate():
    db = open_db()
    try:
        version = db.execute("PRAGMA user_version").fetchone()[0]
        if version > SCHEMA_VERSION:
            raise RuntimeError("Эта версия приложения не может открыть более новую базу")
        if version == 0:
            db.executescript(f"BEGIN IMMEDIATE;\n{SCHEMA}\nPRAGMA application_id={PUBLIC_ID}; PRAGMA user_version={SCHEMA_VERSION}; COMMIT;")
        elif db.execute("PRAGMA application_id").fetchone()[0] != PUBLIC_ID:
            raise RuntimeError("Неизвестный формат базы данных")
        db.execute("PRAGMA journal_mode=WAL")
    finally:
        db.close()

def timestamp():
    return datetime.now(timezone.utc).isoformat(timespec="microseconds")

def new_id(prefix):
    return prefix + "-" + uuid4().hex[:16]

def dump(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)

def loads(value):
    return json.loads(value)

def section_rows(db):
    return [
        {"id": a["id"], "title": a["title"], "parent": a["parent"], "order": a["sort_order"]}
        for a in db.execute("SELECT * FROM sections ORDER BY sort_order, title")
    ]

def metric_value(row):
    return {
        **loads(row["body"]), "id": row["id"], "category": row["category"],
        "favorite": bool(row["favorite"]), "createdAt": row["created"],
        "updatedAt": row["updated"], "deletedAt": row["deleted"], "revision": row["rev"],
    }

def write_metric(db, metric, reason):
    prior = db.execute("SELECT * FROM metrics WHERE id=?", (metric["id"],)).fetchone()
    text = dump(metric)
    if prior and prior["body"] == text:
        return metric_value(prior)
    now = timestamp()
    rev = prior["rev"] + 1 if prior else 1
    db.execute(
        """INSERT INTO metrics(id,category,body,created,updated,rev)
        VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET category=excluded.category,
        body=excluded.body,updated=excluded.updated,rev=excluded.rev""",
        (metric["id"], metric["category"], text, now, now, rev),
    )
    db.execute("INSERT INTO revisions VALUES(?,?,?,?,?)", (metric["id"], rev, text, now, reason))
    return metric_value(db.execute("SELECT * FROM metrics WHERE id=?", (metric["id"],)).fetchone())
