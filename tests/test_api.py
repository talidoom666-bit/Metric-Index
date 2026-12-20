import io
import json
import os
import sqlite3
import tempfile
import unittest
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient
from PIL import Image

from backend.main import app

@contextmanager
def temporary_db():
    with tempfile.TemporaryDirectory() as folder:
        with patch.dict(os.environ, {"METRIC_INDEX_DB": str(Path(folder) / "tests.sqlite3")}):
            yield Path(folder)

def data(**changes):
    return {"title": "Проверка рабочего процесса", "category": "quality",
            "summary": "Описание для проверки редактора", **changes}

def multipart(value, filename="catalog.json"):
    payload = json.dumps(value, ensure_ascii=False).encode() if not isinstance(value, bytes) else value
    return {"file": (filename, payload)}

def graphic():
    payload = io.BytesIO()
    Image.new("RGB", (2400, 900), "#527DAA").save(payload, "PNG")
    return payload.getvalue()

class ServiceTests(unittest.TestCase):
    def setUp(self):
        self.home = self.enterContext(temporary_db())
        self.c = self.enterContext(TestClient(app))

    def test_seed_search_and_doc(self):
        w = self.c.get("/api/workspace").json()
        self.assertEqual(len(w["sections"]), 12)
        self.assertGreaterEqual(len(w["metrics"]), 100)
        self.assertIn("revenue-tree", {t["id"] for t in w["trees"]})
        for query in ("retention","Выручка","aov","семь"):
            r = self.c.get("/api/metrics", params={"q": query}).json()
            self.assertGreater(r["count"], 0, query)
        self.assertEqual(self.c.get("/api/metrics", params={"q":"выручка","category":"quality"}).json()["count"],0)
        self.assertIn("/api/catalog/preview", self.c.get("/openapi.json").json()["paths"])

    def test_crud_favorite_duplicate_archive_and_history(self):
        r = self.c.post("/api/metrics",json=data(formulas=[{"mode":"fraction","numerator":"120","denominator":"800","suffix":"× 100%"}]))
        self.assertEqual(r.status_code,201,r.text)
        m=r.json(); ref="/api/metrics/"+m["id"]
        self.assertEqual(self.c.patch(ref+"/favorite",json={"favorite":True}).json()["favorite"],True)
        changed = self.c.put(ref+"?revision=1",json={**m,"title":"Новое название"}).json()
        self.assertEqual(changed["revision"],2)
        self.assertEqual(self.c.put(ref+"?revision=1",json=m).status_code,409)
        self.assertEqual(self.c.get(ref+"/history/1").json()["title"],m["title"])
        self.assertEqual(self.c.post(ref+"/history/1/restore").json()["revision"],3)
        copy=self.c.post(ref+"/duplicate").json()
        self.assertIn("копия",copy["title"])
        self.assertNotEqual(copy["id"],m["id"])
        self.assertEqual(self.c.delete(ref).status_code,200)
        self.assertIn(m["id"],[x["id"] for x in self.c.get("/api/workspace").json()["trash"]])
        self.assertEqual(self.c.put(ref,json=m).status_code,409)
        self.assertIsNone(self.c.post(ref+"/restore").json()["deletedAt"])
        self.assertEqual(self.c.get(ref+"/export?format=md").status_code,200)
        self.assertIn("120",self.c.get(ref+"/export?format=md").text)

    def test_validation(self):
        for body in (data(title=""),data(category="missing"),data(formulas=[{"mode":"fraction","numerator":"1"}]),
                     data(links=[{"title":"x","url":"file:///not-allowed"}]),data(related=["missing"])):
            self.assertEqual(self.c.post("/api/metrics",json=body).status_code,422,body)

    def test_sections_and_tree_constraints(self):
        a=self.c.post("/api/sections",json={"id":"test-top","title":"Мой блок","order":4})
        self.assertEqual(a.status_code,201)
        b=self.c.post("/api/sections",json={"id":"test-child","title":"Внутри","parent":"test-top"})
        self.assertEqual(b.status_code,201)
        self.assertEqual(self.c.put("/api/sections/test-top",json={"title":"Мой блок","parent":"test-child"}).status_code,422)
        self.assertEqual(self.c.delete("/api/sections/test-top").status_code,409)
        new=self.c.post("/api/metrics",json=data(category="test-child")).json()
        self.assertIn(new["id"],[m["id"] for m in self.c.get("/api/metrics?category=test-top").json()["results"]])
        self.assertEqual(self.c.delete("/api/sections/test-child").status_code,409)
        tree={"title":"Карта","nodes":[{"metric":"revenue","x":10,"y":20},{"metric":new["id"],"x":20,"y":130}],
              "edges":[{"id":"test-edge","source":new["id"],"target":"revenue","kind":"together","description":"Не причинность"}]}
        r=self.c.post("/api/trees",json=tree)
        self.assertEqual(r.status_code,201,r.text)
        t=r.json(); self.assertEqual(self.c.put("/api/trees/"+t["id"],json={**t,"title":"Карта 2"}).json()["title"],"Карта 2")
        self.assertEqual(self.c.post("/api/trees",json={**tree,"nodes":[]}).status_code,422)
        self.assertEqual(self.c.delete("/api/trees/"+t["id"]).status_code,200)

    def test_catalog_preview_keep_and_explicit_replace(self):
        personal = self.c.get("/api/metrics/revenue").json()
        self.c.put("/api/metrics/revenue",json={**personal,"title":"Моя редакция выручки"})
        portable = json.loads(self.c.get("/api/metrics/revenue/export?format=json").text)
        new=portable["metrics"][0]
        record={"version":1,"sections":[{"id":"my-parent","title":"Мой новый раздел"}],"metrics":[
           {**new,"title":"Определение из файла"},{"id":"from-file","title":"Отдельная карточка","category":"my-parent","summary":"Проверка импорта"}]}
        f=multipart(record)
        p=self.c.post("/api/catalog/preview",files=f)
        self.assertEqual(p.status_code,200,p.text)
        self.assertEqual(p.json()["counts"]["conflict"],1)
        self.assertEqual(self.c.get("/api/metrics/from-file").status_code,404)
        saved=self.c.post("/api/catalog/import",files=f,data={"token":p.json()["token"]})
        self.assertEqual(saved.json()["applied"],2)
        self.assertEqual(self.c.get("/api/metrics/revenue").json()["title"],"Моя редакция выручки")
        stale=self.c.post("/api/catalog/import",files=f,data={"token":p.json()["token"],"replace":"metrics:revenue"})
        self.assertEqual(stale.status_code,409)
        p2=self.c.post("/api/catalog/preview",files=f).json()
        self.assertEqual(self.c.post("/api/catalog/import",files=f,data={"token":p2["token"],"replace":"metrics:revenue"}).json()["applied"],1)
        self.assertEqual(self.c.get("/api/metrics/revenue").json()["title"],"Определение из файла")

    def test_yaml_export_import_and_no_duplicate(self):
        f={"file":("catalog.yaml",self.c.get("/api/catalog/export?format=yaml&section=finance").content)}
        p=self.c.post("/api/catalog/preview",files=f).json()
        self.assertEqual(p["counts"]["conflict"],0)
        self.assertGreaterEqual(p["counts"]["same"],10)
        d={"metrics":[{"id":"duplicate-name","title":"Выручка","category":"finance","summary":"Проверка защиты от дубля"}]}
        self.assertEqual(self.c.post("/api/catalog/preview",files=multipart(d)).json()["counts"]["duplicate"],1)
        bads=[(b'{"version":1,"version":1}',"a.json"),(b'a: &one {x: 1}\nb: *one',"a.yml"),(b'{"metrics":13}',"a.json"),
              (b'{"metrics":[{"id":"abc","title":"A","category":"finance","summary":"description","mystery":42}]}',"a.json")]
        for raw,name in bads:
            self.assertEqual(self.c.post("/api/catalog/preview",files=multipart(raw,name)).status_code,422)

    def test_image_caps_backup_rollback_and_restoration(self):
        f={"file":("report.png",graphic(),"image/png")}
        media=self.c.post("/api/media",files=f).json()
        self.assertEqual((media["width"],media["height"]),(1600,600))
        self.assertEqual(self.c.get("/api/media/"+media["id"]).headers["content-type"],"image/png")
        r=self.c.post("/api/metrics",json=data(images=[media],title="В копии"))
        self.assertEqual(r.status_code,201,r.text)
        ref="/api/metrics/"+r.json()["id"]
        backup=self.c.get("/api/backup")
        self.assertEqual(backup.status_code,200)
        self.c.put(ref,json={**r.json(),"title":"После копии"})
        bad=self.c.post("/api/backup/restore",files={"file":("backup.sqlite3",b"bad")},data={"confirm":"RESTORE"})
        self.assertEqual(bad.status_code,422)
        self.assertEqual(self.c.get(ref).json()["title"],"После копии")
        restore=self.c.post("/api/backup/restore",files={"file":("backup.sqlite3",backup.content)},data={"confirm":"RESTORE"})
        self.assertEqual(restore.status_code,200,restore.text)
        self.assertEqual(self.c.get(ref).json()["title"],"В копии")
        self.assertEqual(self.c.get(ref).json()["images"][0]["id"],media["id"])

    def test_restart_keeps_changes_and_no_runtime_execution(self):
        r=self.c.post("/api/metrics",json=data(snippets=[{"lang":"Python","code":"raise RuntimeError('not executed')"}]))
        ref="/api/metrics/"+r.json()["id"]
        self.c.put("/api/metrics/revenue",json=data(title="Пользовательская версия"))
        self.c.delete(ref)
        with TestClient(app) as restart:
            self.assertEqual(restart.get("/api/metrics/revenue").json()["title"],"Пользовательская версия")
            self.assertIsNotNone(restart.get(ref).json()["deletedAt"])
            self.assertIn("not executed",restart.get(ref).json()["snippets"][0]["code"])

    def test_external_origin_cannot_modify_local_data(self):
        r=self.c.post("/api/metrics",json=data(),headers={"origin":"https://external.example"})
        self.assertEqual(r.status_code,403)
        self.assertEqual(self.c.get("/api/health",headers={"Host":"external.example"}).status_code,400)

if __name__=="__main__":
    unittest.main()
