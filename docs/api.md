# REST API

Обращайся к `http://127.0.0.1:8092/api`, если порт не менялся. Машиночитаемая спецификация: [OpenAPI](http://127.0.0.1:8092/openapi.json). Форматы запросов: JSON и multipart. API не запускает SQL, Python или DAX из карточек. Сервер по умолчанию предназначен для одного локального пользователя, без входа; не выставляй этот порт в интернет.

| Метод | Путь | Назначение |
|---|---|---|
| GET | /api/workspace | Сводка разделов, метрик, корзины, деревьев и типов связей |
| GET | /api/metrics?q=retention&limit=100 | Поиск; параметры category, unit, favorite, code, trash, limit, offset |
| POST | /api/metrics | Создать карточку |
| GET / PUT / DELETE | /api/metrics/{id} | Прочитать, изменить или убрать карточку в корзину |
| POST | /api/metrics/{id}/restore | Восстановить из корзины |
| POST | /api/metrics/{id}/duplicate | Сделать копию |
| GET | /api/metrics/{id}/history | Список версий |
| GET | /api/metrics/{id}/history/{version} | Данные конкретной версии |
| POST | /api/metrics/{id}/history/{version}/restore | Восстановить как новую версию |
| PATCH | /api/metrics/{id}/favorite | Передать `{"favorite": true}` |
| GET | /api/metrics/{id}/export?format=md | Экспорт карточки в Markdown, JSON или YAML |
| GET / POST | /api/sections | Разделы |
| PUT / DELETE | /api/sections/{id} | Переместить, переименовать или удалить пустой раздел |
| GET / POST | /api/trees | Деревья и связи |
| PUT / DELETE | /api/trees/{id} | Изменить или удалить дерево |
| POST | /api/media | Вложение, multipart поле `file` |
| GET | /api/media/{id} | Изображение |
| POST | /api/catalog/preview | Проверить файл каталога, получить статус записей и токен |
| POST | /api/catalog/import | Передать тот же `file`, `token` и при необходимости повторяющиеся поля `replace` вида `metrics:ID` |
| GET | /api/catalog/export?format=yaml | Снимок каталога; необязательный `section` включает подразделы |
| GET | /api/backup | Скачать SQLite-копию |
| POST | /api/backup/restore | Восстановить, multipart поля `file` и `confirm=RESTORE` |
| GET | /api/health | Проверить доступность API |

Тело PUT можно получить через GET и передать с изменениями. Параметр `revision` у PUT позволяет не перезаписать более свежую редакцию из другого окна. Идентификатор записи не меняется. При некорректной операции возвращается `detail` и код 4xx. На уровне HTTP формулы и сниппеты остаются текстом; KaTeX выполняет только отрисовку в браузере.

## Подключить к другому проекту

Сошлись из своего интерфейса на `http://127.0.0.1:8092/metrics/revenue` или получи карточку из Python:

```python
import json
from urllib.request import urlopen

with urlopen("http://127.0.0.1:8092/api/metrics/revenue", timeout=5) as response:
    card = json.load(response)

print(card["title"], card["summary"])
```

Вызов со стороны сервера или CLI не требует браузерных разрешений. Для фронтенда на другом origin используй серверный прокси или ссылку на карточку: кросс-доменные записи не открыты.
