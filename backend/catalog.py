import hashlib
import json
from pathlib import Path
import yaml
from fastapi import HTTPException
from .db import ROOT, dump, loads, section_rows, write_metric
from .models import Metric, Pack

MAX_CATALOG = 12 * 1024 * 1024

class DataLoader(yaml.SafeLoader):
    def compose_node(self, parent, index):
        if self.check_event(yaml.AliasEvent):
            raise yaml.YAMLError("YAML aliases are not supported")
        return super().compose_node(parent, index)

    def construct_mapping(self, node, deep=False):
        result = {}
        for key_node, value_node in node.value:
            key = self.construct_object(key_node, deep=deep)
            if not isinstance(key, str) or key in result:
                raise yaml.YAMLError("Keys must be unique strings")
            result[key] = self.construct_object(value_node, deep=deep)
        return result

def fail(message, status=422):
    raise HTTPException(status, message)

def strict_pairs(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"Повторяется ключ: {key}")
        result[key] = value
    return result

def read_document(raw, name):
    if not raw or len(raw) > MAX_CATALOG:
        fail("Выбери непустой JSON или YAML до 12 МБ")
    try:
        text = raw.decode("utf-8-sig")
        if Path(name).suffix.lower() in {".yaml", ".yml"}:
            return yaml.load(text, Loader=DataLoader)
        return json.loads(text, object_pairs_hook=strict_pairs)
    except (ValueError, RecursionError, yaml.YAMLError, TypeError):
        fail("Файл не читается. Проверь синтаксис JSON/YAML, UTF-8 и повторяющиеся ключи.")

def pack(raw):
    if isinstance(raw, list):
        raw = {"metrics": raw}
    if isinstance(raw, dict) and {"title", "category", "summary"} <= raw.keys():
        raw = {"metrics": [raw]}
    if isinstance(raw, dict) and isinstance(raw.get("metrics"), list):
        for metric in raw["metrics"]:
            if isinstance(metric, dict):
                extra = set(metric) - set(Metric.model_fields)
                if extra:
                    fail("Неизвестные поля метрики: " + ", ".join(sorted(extra)))
    try:
        return Pack.model_validate(raw)
    except (ValueError, TypeError) as exc:
        fail(str(exc)[:3000])

def read_catalog(root=None):
    root = root or ROOT / "catalog"
    def documents(file):
        return read_document(file.read_bytes(), file.name)
    sections = documents(root / "sections.json")
    metrics = []
    for file in sorted((root / "metrics").iterdir()):
        if file.suffix.lower() not in {".json", ".yaml", ".yml"}:
            continue
        records = documents(file)
        if not isinstance(records, list):
            fail(f"{file.name}: нужен массив карточек")
        metrics.extend(records)
    trees = documents(root / "trees.json") if (root / "trees.json").exists() else []
    return pack({"version": 1, "sections": sections, "metrics": metrics, "trees": trees})

def check_section_graph(sections):
    for ref, section in sections.items():
        seen = {ref}
        current = section["parent"]
        while current:
            if current in seen:
                fail("Вложенность разделов образует цикл")
            if current not in sections:
                fail(f"Не найден родительский раздел: {current}")
            seen.add(current)
            current = sections[current]["parent"]

def check_metric(db, data, all_ids=None):
    if not db.execute("SELECT 1 FROM sections WHERE id=?", (data["category"],)).fetchone():
        fail(f"Не найден раздел: {data['category']}")
    if data["id"] in data["related"]:
        fail("Метрика не может ссылаться на саму себя")
    if all_ids is None:
        all_ids = {row[0] for row in db.execute("SELECT id FROM metrics")}
    missing = set(data["related"]) - all_ids
    if missing:
        fail("Не найдены связанные метрики: " + ", ".join(sorted(missing)))
    for ref in data["images"]:
        img = db.execute("SELECT width,height FROM media WHERE id=?", (ref["id"],)).fetchone()
        if img is None:
            fail("Изображение не найдено. Загрузите файл заново.")
        ref["width"], ref["height"] = img["width"], img["height"]

def check_tree(db, tree, all_ids=None):
    if all_ids is None:
        all_ids = {row[0] for row in db.execute("SELECT id FROM metrics")}
    missing = {n["metric"] for n in tree["nodes"]} - all_ids
    if missing:
        fail("В дереве есть неизвестные метрики: " + ", ".join(sorted(missing)))

def metric_name(metric):
    return metric["category"], " ".join(metric["title"].casefold().split())

def import_plan(db, data):
    existing_sections = {x["id"]: x for x in section_rows(db)}
    existing_metrics = {x["id"]: x for x in db.execute("SELECT id,body,deleted,favorite FROM metrics")}
    existing_trees = {x["id"]: x["body"] for x in db.execute("SELECT id,body FROM trees")}
    available = dict(existing_sections)
    available.update({x.id: x.model_dump() for x in data.sections})
    check_section_graph(available)
    names = {metric_name(loads(row["body"])): ref for ref, row in existing_metrics.items()}
    for k in data.metrics:
        if k.category not in available:
            fail(f"Раздел «{k.category}» для «{k.title}» ещё не создан.")
    changes = []
    def add(group, item, before, state=None, note=None):
        value = item.model_dump()
        if group == "metrics":
            value["images"] = []
        if state is None:
            state = "new" if before is None else "same" if value == before else "conflict"
        changed = sorted(k for k in value if before and k != "images" and before.get(k) != value[k])
        changes.append({"group": group, "id": item.id, "title": item.title, "state": state,
                        "changed": changed, "note": note, "before": before, "after": value})
    for x in data.sections:
        add("sections", x, existing_sections.get(x.id))
    for x in data.metrics:
        row = existing_metrics.get(x.id)
        before = loads(row["body"]) if row else None
        if before is not None:
            before["images"] = []
        name = metric_name(x.model_dump())
        other = names.get(name)
        if other and other != x.id:
            add("metrics", x, before, "duplicate", f"Такое название уже есть в разделе ({other}).")
        elif row and row["deleted"]:
            add("metrics", x, before, "archived", "Запись в корзине. Восстанови её вручную.")
        else:
            add("metrics", x, before)
            names[name] = x.id
    for x in data.trees:
        add("trees", x, loads(existing_trees[x.id]) if x.id in existing_trees else None)
    all_metric_ids = set(existing_metrics) | {c["id"] for c in changes if c["group"] == "metrics" and c["state"] == "new"}
    for c in changes:
        record = c["after"]
        if c["state"] in {"new", "conflict"} and c["group"] == "metrics":
            missing = set(record["related"]) - all_metric_ids
            if missing or record["id"] in record["related"]:
                fail(f"Метрика {record['id']}: проверь связи ({', '.join(sorted(missing)) or 'ссылка на себя'}).")
        if c["state"] in {"new", "conflict"} and c["group"] == "trees":
            check_tree(db, record, all_metric_ids)
    fingerprint = hashlib.sha256(dump({
        "rows": changes,
        "sections": existing_sections,
        "metrics": {rid: [r["body"], r["deleted"]] for rid, r in existing_metrics.items()},
        "trees": existing_trees,
    }).encode()).hexdigest()
    return {"changes": changes, "token": fingerprint,
            "counts": {s: sum(c["state"] == s for c in changes)
                       for s in ("new", "same", "conflict", "duplicate", "archived")}}

def import_apply(db, data, replace=(), expected=None, reason="Импорт"):
    plan = import_plan(db, data)
    if expected is not None and expected != plan["token"]:
        fail("Каталог изменился после предпросмотра. Проверь файл ещё раз.", 409)
    selection = set(replace)
    take = [c for c in plan["changes"] if c["state"] == "new" or
            (c["state"] == "conflict" and (c["group"] + ":" + c["id"]) in selection)]
    picked_sections = {x["id"]: x for x in section_rows(db)}
    picked_sections.update({c["id"]: c["after"] for c in take if c["group"] == "sections"})
    check_section_graph(picked_sections)
    db.execute("PRAGMA defer_foreign_keys=ON")
    for c in take:
        if c["group"] == "sections":
            x = c["after"]
            db.execute("INSERT INTO sections VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,parent=excluded.parent,sort_order=excluded.sort_order",
                       (x["id"], x["title"], x["parent"], x["order"]))
    all_ids = {row[0] for row in db.execute("SELECT id FROM metrics")}
    all_ids.update(c["id"] for c in take if c["group"] == "metrics")
    for c in take:
        x = c["after"]
        if c["group"] == "metrics":
            if c["state"] == "conflict":
                saved = db.execute("SELECT body FROM metrics WHERE id=?", (x["id"],)).fetchone()
                x["images"] = loads(saved[0])["images"]
            check_metric(db, x, all_ids)
            write_metric(db, x, reason)
        elif c["group"] == "trees":
            check_tree(db, x, all_ids)
            db.execute("INSERT INTO trees VALUES(?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body", (x["id"], dump(x)))
    return {"applied": len(take), "skipped": len(plan["changes"]) - len(take)}

def portable_bundle(db, requested=None):
    sections = section_rows(db)
    metrics = [loads(x[0]) for x in db.execute("SELECT body FROM metrics WHERE deleted IS NULL ORDER BY id")]
    trees = [loads(x[0]) for x in db.execute("SELECT body FROM trees ORDER BY id")]
    if requested:
        ids = {x["id"] for x in sections if x["id"] == requested}
        if not ids:
            fail("Раздел не найден", 404)
        for _ in sections:
            ids.update(x["id"] for x in sections if x["parent"] in ids)
        sections = [{**x, "parent": x["parent"] if x["parent"] in ids else None}
                    for x in sections if x["id"] in ids]
        metrics = [x for x in metrics if x["category"] in ids]
        trees = []
    active = {x["id"] for x in metrics}
    for metric in metrics:
        metric["images"] = []
        metric["related"] = [ref for ref in metric["related"] if ref in active]
    trees = [
        {**tree, "nodes": [n for n in tree["nodes"] if n["metric"] in active],
         "edges": [e for e in tree["edges"] if {e["source"], e["target"]} <= active]}
        for tree in trees
    ]
    return {"version": 1, "sections": sections, "metrics": metrics, "trees": trees}

def ensure_content(db):
    if not db.execute("SELECT 1 FROM meta WHERE key='seeded'").fetchone():
        import_apply(db, read_catalog(), reason="Начальный каталог")
        db.execute("INSERT INTO meta VALUES('seeded','1')")
