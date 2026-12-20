import argparse
from pathlib import Path
from fastapi import HTTPException
from .catalog import ensure_content, import_apply, import_plan, read_catalog
from .db import migrate, tx

def main():
    parser = argparse.ArgumentParser(description="Начальный каталог Metric Index")
    parser.add_argument("command", choices=["validate", "preview", "apply"])
    parser.add_argument("--folder", type=Path, default=None)
    parser.add_argument("--replace", action="append", default=[], metavar="metrics:ID")
    opts = parser.parse_args()
    try:
        data = read_catalog(opts.folder)
        if opts.command == "validate":
            from sqlite3 import connect, Row
            from .db import SCHEMA
            with connect(":memory:") as db:
                db.row_factory = Row
                db.execute("PRAGMA foreign_keys=ON")
                db.executescript(SCHEMA)
                import_apply(db, data)
            print(f"Проверено: {len(data.metrics)} метрик, {len(data.sections)} разделов, {len(data.trees)} деревьев.")
            return
        migrate()
        with tx(write=opts.command == "apply") as db:
            if opts.command == "preview":
                plan = import_plan(db, data)
                print("Добавится:", plan["counts"]["new"], "без изменений:", plan["counts"]["same"],
                      "конфликты:", plan["counts"]["conflict"], "дубликаты:", plan["counts"]["duplicate"],
                      "в корзине:", plan["counts"]["archived"])
                for c in plan["changes"]:
                    if c["state"] not in {"same", "new"}:
                        print(c["state"], f'{c["group"]}:{c["id"]}', c["title"], ", ".join(c["changed"]))
            else:
                r = import_apply(db, data, opts.replace, reason="Импорт из файлов")
                db.execute("INSERT OR IGNORE INTO meta VALUES('seeded','1')")
                print("Сохранено:", r["applied"], "пропущено:", r["skipped"])
    except HTTPException as error:
        parser.exit(2, str(error.detail) + "\n")

if __name__ == "__main__":
    main()
