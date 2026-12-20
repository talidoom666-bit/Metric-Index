from typing import Annotated, Literal
from urllib.parse import urlsplit
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

Slug = Annotated[str, Field(min_length=1, max_length=96, pattern=r"^[a-z0-9][a-z0-9-]*$")]
Short = Annotated[str, Field(max_length=280)]
Long = Annotated[str, Field(max_length=20000)]

RELATIONS = {
    "formula": "Входит в формулу",
    "derived": "Является производной метрикой",
    "influence": "Возможный фактор влияния",
    "together": "Используется совместно",
    "guardrail": "Ограничивает",
}

class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

class Section(Strict):
    id: Slug | None = None
    title: Annotated[str, Field(min_length=1, max_length=120)]
    parent: Slug | None = None
    order: Annotated[int, Field(ge=-100000, le=100000)] = 100

class Variable(Strict):
    symbol: Short = ""
    description: Short = ""

class Formula(Strict):
    mode: Literal["plain", "latex", "fraction"] = "plain"
    label: Short = ""
    value: Annotated[str, Field(max_length=3000)] = ""
    numerator: Annotated[str, Field(max_length=1400)] = ""
    denominator: Annotated[str, Field(max_length=1400)] = ""
    suffix: Short = ""
    variables: list[Variable] = Field(default_factory=list, max_length=25)

    @model_validator(mode="after")
    def required_parts(self):
        if self.mode == "fraction" and not (self.numerator and self.denominator):
            raise ValueError("Для дроби нужны числитель и знаменатель")
        if self.mode != "fraction" and not self.value:
            raise ValueError("У формулы нет текста")
        return self

class Snippet(Strict):
    lang: Literal["PostgreSQL", "ClickHouse", "Greenplum", "Oracle", "Hive", "Impala", "SQL", "Python", "DAX"]
    title: Short = ""
    code: Annotated[str, Field(min_length=1, max_length=15000)]

class Link(Strict):
    title: Short = ""
    url: Annotated[str, Field(min_length=1, max_length=2048)]
    kind: Literal["source", "dashboard"] = "source"

    @field_validator("url")
    @classmethod
    def safe_url(cls, value):
        try:
            u = urlsplit(value)
        except ValueError as exc:
            raise ValueError("Неверный URL") from exc
        if u.scheme not in {"https", "http"} or not u.hostname or u.username or u.password:
            raise ValueError("Укажи обычную ссылку HTTP или HTTPS без логина и пароля")
        return value

class CustomField(Strict):
    label: Annotated[str, Field(min_length=1, max_length=120)]
    value: Long = ""

class ImageRef(Strict):
    id: Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]
    name: Short = ""
    alt: Short = ""
    width: Annotated[int, Field(ge=1, le=1600)] = 1
    height: Annotated[int, Field(ge=1, le=1600)] = 1

class Metric(Strict):
    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True)
    id: Slug | None = None
    title: Annotated[str, Field(min_length=1, max_length=180)]
    category: Slug
    summary: Annotated[str, Field(min_length=1, max_length=680)]
    en: Short = ""
    abbr: Short = ""
    description: Long = ""
    business: Long = ""
    unit: Short = ""
    period: Short = ""
    grain: Long = ""
    window: Long = ""
    filters: Long = ""
    edgeCases: Long = ""
    example: Long = ""
    interpretation: Long = ""
    useWhen: Long = ""
    avoidWhen: Long = ""
    pitfalls: Long = ""
    sources: Long = ""
    notes: Long = ""
    formulas: list[Formula] = Field(default_factory=list, max_length=24)
    snippets: list[Snippet] = Field(default_factory=list, max_length=36)
    tags: list[Annotated[str, Field(min_length=1, max_length=64)]] = Field(default_factory=list, max_length=40)
    related: list[Slug] = Field(default_factory=list, max_length=100)
    links: list[Link] = Field(default_factory=list, max_length=40)
    custom: list[CustomField] = Field(default_factory=list, max_length=40)
    images: list[ImageRef] = Field(default_factory=list, max_length=8)

    @field_validator("tags", "related")
    @classmethod
    def unique_items(cls, values):
        return list(dict.fromkeys(values))

class Favorite(Strict):
    favorite: bool

class Node(Strict):
    metric: Slug
    x: Annotated[float, Field(ge=0, le=3000, allow_inf_nan=False)] = 20
    y: Annotated[float, Field(ge=0, le=3000, allow_inf_nan=False)] = 20

class Edge(Strict):
    id: Slug
    source: Slug
    target: Slug
    kind: Literal["formula", "derived", "influence", "together", "guardrail"]
    description: Long = ""

class Tree(Strict):
    id: Slug | None = None
    title: Annotated[str, Field(min_length=1, max_length=160)]
    description: Long = ""
    nodes: list[Node] = Field(default_factory=list, max_length=100)
    edges: list[Edge] = Field(default_factory=list, max_length=300)

    @model_validator(mode="after")
    def graph_integrity(self):
        nodes = {n.metric for n in self.nodes}
        if len(nodes) != len(self.nodes):
            raise ValueError("Узел уже есть в этом дереве")
        if len({e.id for e in self.edges}) != len(self.edges):
            raise ValueError("Идентификаторы связей повторяются")
        pairs = set()
        for edge in self.edges:
            if edge.source not in nodes or edge.target not in nodes or edge.source == edge.target:
                raise ValueError("Связь должна соединять два разных узла дерева")
            left, right = edge.source, edge.target
            if edge.kind == "together":
                left, right = sorted((left, right))
            key = (left, right, edge.kind)
            if key in pairs:
                raise ValueError("Такая связь уже есть")
            pairs.add(key)
        return self

class Pack(Strict):
    version: Literal[1] = 1
    sections: list[Section] = Field(default_factory=list, max_length=1000)
    metrics: list[Metric] = Field(default_factory=list, max_length=10000)
    trees: list[Tree] = Field(default_factory=list, max_length=200)

    @model_validator(mode="after")
    def stable_ids(self):
        for items in (self.sections, self.metrics, self.trees):
            seen = set()
            for item in items:
                if item.id is None:
                    raise ValueError("Каждой записи в файле нужен стабильный id")
                if item.id in seen:
                    raise ValueError(f"id повторяется: {item.id}")
                seen.add(item.id)
        return self
