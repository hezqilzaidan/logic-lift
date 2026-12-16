import type { GeneratedFile } from '@/lib/types';
import { SUPPORT_DIR } from './plan';
import type { SupportInput } from './support-ts';
import { baseName, toSnake } from './util';

// The generated sources below are plain text: they must not contain backticks or `${`.

const RUNTIME = String.raw`"""Runtime helpers for code migrated by LogicLift.

Legacy PHP, JavaScript and Python 2 disagree with Python 3 on rounding, truthiness and number
formatting. Each helper pins one legacy behaviour down so the migrated business rules keep
producing the same results. Replace a helper with the native operation once it is no longer needed.
"""

import ast
import json
import math
import operator
import re
import urllib.parse
import urllib.request
from decimal import ROUND_HALF_UP, Context, Decimal
from typing import Any, Iterable, Optional, Union

from pydantic import BaseModel, ConfigDict

Number = Union[int, float]

_NUMERIC = re.compile(r"\s*[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?")


class ValidationError(ValueError):
    """Raised when submitted input is not what the code expects."""


# ---- database queries ----------------------------------------------------------------------------


class Query:
    """SQL text with placeholders plus the values bound to them. Values never become part of the text."""

    def __init__(self, text: str, params: Iterable[Any] = ()) -> None:
        self.text = text
        self.params = tuple(params)

    def __repr__(self) -> str:
        return f"Query({self.text!r}, {self.params!r})"


# ---- records -------------------------------------------------------------------------------------


class Record(BaseModel):
    """A validated record that still answers to the dictionary-style access legacy code uses."""

    model_config = ConfigDict(extra="allow")

    def _fields(self) -> dict[str, Any]:
        return {**self.__dict__, **(self.__pydantic_extra__ or {})}

    def __getitem__(self, key: str) -> Any:
        try:
            return getattr(self, key)
        except AttributeError:
            raise KeyError(key) from None

    def __setitem__(self, key: str, value: Any) -> None:
        setattr(self, key, value)

    def __contains__(self, key: object) -> bool:
        return key in self._fields()

    def get(self, key: str, default: Any = None) -> Any:
        return self._fields().get(key, default)

    def keys(self) -> list[str]:
        return list(self._fields().keys())

    def values(self) -> list[Any]:
        return list(self._fields().values())

    def items(self) -> list[tuple[str, Any]]:
        return list(self._fields().items())


# ---- request and page output ---------------------------------------------------------------------


def _collect(pairs: Iterable[tuple[str, Any]]) -> dict[str, Any]:
    bag: dict[str, Any] = {}
    for key, value in pairs:
        text = value if isinstance(value, str) else ""
        if key.endswith("[]"):
            bag.setdefault(key[:-2], []).append(text)
        else:
            bag[key] = text
    return bag


class Page:
    """One request: the submitted values going in and the page text going out."""

    def __init__(
        self,
        body: Optional[dict[str, Any]] = None,
        query: Optional[dict[str, Any]] = None,
        cookies: Optional[dict[str, Any]] = None,
        session: Optional[dict[str, Any]] = None,
        server: Optional[dict[str, Any]] = None,
    ) -> None:
        self.body = dict(body or {})
        self.query = dict(query or {})
        self.cookies = dict(cookies or {})
        self.session = session if session is not None else {}
        self.server = dict(server or {})
        self.headers: dict[str, str] = {}
        self._chunks: list[str] = []

    @classmethod
    async def from_request(cls, request: Any, session: Optional[dict[str, Any]] = None) -> "Page":
        """Builds a page from a FastAPI / Starlette request."""
        body: dict[str, Any] = {}
        if request.method not in ("GET", "HEAD"):
            if "application/json" in request.headers.get("content-type", ""):
                body = dict(await request.json())
            else:
                body = _collect((await request.form()).multi_items())
        server = {
            "REQUEST_METHOD": request.method,
            "REQUEST_URI": request.url.path,
            "HTTP_HOST": request.headers.get("host", ""),
            "HTTP_USER_AGENT": request.headers.get("user-agent", ""),
        }
        return cls(body, _collect(request.query_params.multi_items()), dict(request.cookies), session, server)

    def write(self, *parts: Any) -> None:
        self._chunks.extend(php_str(part) for part in parts)

    def render(self) -> str:
        return "".join(self._chunks)

    def header(self, line: str) -> None:
        """Records a response header given as one 'Name: value' line, as PHP's header() took it."""
        name, found, value = line.partition(":")
        if found:
            self.headers[name.strip().lower()] = value.strip()

    def end_session(self) -> None:
        """Forgets everything stored in the session."""
        self.session.clear()


MAX_FIELD_LENGTH = 10000


def _scalar(value: Any, name: str) -> str:
    if value is None:
        return ""
    if isinstance(value, (list, tuple, dict)):
        raise ValidationError(f"{name} must be a single value")
    text = str(value)
    if len(text) > MAX_FIELD_LENGTH:
        raise ValidationError(f"{name} is too long")
    return text


def field(bag: dict[str, Any], name: str) -> str:
    """A submitted value as text. Missing fields read as an empty string; nested values are rejected."""
    return _scalar(bag.get(name), name)


def field_list(bag: dict[str, Any], name: str) -> list[str]:
    """A submitted list such as the values of name="sku[]" inputs."""
    value = bag.get(name)
    if value is None:
        return []
    if not isinstance(value, (list, tuple)):
        raise ValidationError(f"{name} must be a list")
    return [_scalar(item, name) for item in value]


def _encode(data: Any) -> str:
    return data if isinstance(data, str) else urllib.parse.urlencode(data)


def request_json(url: str, options: Optional[dict[str, Any]] = None) -> Any:
    """Calls an HTTP endpoint the way the legacy jQuery code did and decodes a JSON answer."""
    options = options or {}
    target = url
    if options.get("query") is not None:
        target += ("&" if "?" in target else "?") + _encode(options["query"])
    data = _encode(options["body"]).encode("utf-8") if options.get("body") is not None else None
    method = str(options.get("method", "GET")).upper()
    request = urllib.request.Request(target, data=data, method=method, headers={"Accept": "application/json"})
    with urllib.request.urlopen(request, timeout=30) as response:
        text = response.read().decode("utf-8")
    try:
        return json.loads(text)
    except ValueError:
        return text


# ---- numbers -------------------------------------------------------------------------------------


def round_half_up(value: Number, digits: int = 0) -> float:
    """Rounds halves away from zero, like PHP round(). Python 3 rounds 2.5 to 2."""
    if not math.isfinite(value):
        return float(value)
    factor = 10**digits
    # 1.005 * 100 is 100.49999999999999 in binary; fifteen significant digits bring it back to 100.5
    scaled = float(f"{abs(value) * factor:.15g}")
    rounded = math.floor(scaled + 0.5) / factor
    if rounded == 0:
        return 0.0
    return float(-rounded if value < 0 else rounded)


def py2_round(value: Number, digits: int = 0) -> float:
    """Python 2 round(): exact halves move away from zero; Python 3 rounds them to the even digit.

    The decision is made on the value the float really holds, so py2_round(2.675, 2) is 2.67.
    """
    if not math.isfinite(value):
        return float(value)
    step = Decimal(1).scaleb(-digits)
    return float(Decimal(float(value)).quantize(step, rounding=ROUND_HALF_UP, context=Context(prec=400)))


def js_round(value: Number) -> int:
    """JavaScript Math.round(): halves go up, so -2.5 becomes -2."""
    return math.floor(value + 0.5)


def php_int(value: Any) -> int:
    """PHP intval(): the leading whole number of a text, 0 when there is none."""
    if isinstance(value, bool):
        return int(value)
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        return int(value) if math.isfinite(value) else 0
    if isinstance(value, str):
        match = re.match(r"\s*[+-]?\d+", value)
        return int(match.group()) if match else 0
    return 1 if value else 0


def php_float(value: Any) -> float:
    """PHP floatval(): the leading number of a text, 0 when there is none."""
    if isinstance(value, (bool, int, float)):
        return float(value)
    if isinstance(value, str):
        match = _NUMERIC.match(value)
        return float(match.group()) if match else 0.0
    return 1.0 if value else 0.0


def js_parse_int(value: Any) -> Number:
    """JavaScript parseInt(value, 10): the leading whole number, NaN when there is none."""
    match = re.match(r"\s*[+-]?\d+", js_str(value))
    return int(match.group()) if match else math.nan


def js_parse_float(value: Any) -> float:
    """JavaScript parseFloat() / Number(): the leading number, NaN when there is none."""
    match = _NUMERIC.match(js_str(value))
    return float(match.group()) if match else math.nan


def trunc_mod(left: Number, right: Number) -> Number:
    """Remainder with the sign of the dividend (PHP, JavaScript): -7 % 3 is -1, Python gives 2."""
    result = math.fmod(left, right)
    return int(result) if isinstance(left, int) and isinstance(right, int) else result


def is_numeric(value: Any) -> bool:
    if isinstance(value, bool):
        return False
    if isinstance(value, (int, float)):
        return True
    return isinstance(value, str) and _NUMERIC.fullmatch(value) is not None


def js_is_nan(value: Any) -> bool:
    """JavaScript isNaN(): true when the value does not convert to a number. Blank text converts to 0."""
    if value is None or isinstance(value, bool):
        return False
    if isinstance(value, (int, float)):
        return math.isnan(value)
    if isinstance(value, str):
        text = value.strip()
        return text != "" and _NUMERIC.fullmatch(text) is None
    return True


_OPERATORS = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.Mod: math.fmod,
}


def safe_arithmetic(source: Any, python2: bool = False) -> Number:
    """Replaces eval() for calculator-style input.

    Accepts numbers, + - * / % and parentheses, and rejects everything else instead of running it.
    With python2 set, "/" between whole numbers drops the remainder and "%" takes the sign of the
    divisor, the way Python 2 evaluated the same text.
    """
    text = str(source).strip()
    message = "Only numbers and + - * / % ( ) are allowed: " + text[:80]

    def evaluate(node: ast.AST) -> Number:
        if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)) and not isinstance(node.value, bool):
            return node.value
        if isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.UAdd, ast.USub)):
            value = evaluate(node.operand)
            return -value if isinstance(node.op, ast.USub) else value
        if isinstance(node, ast.BinOp) and type(node.op) in _OPERATORS:
            left, right = evaluate(node.left), evaluate(node.right)
            if python2 and isinstance(node.op, ast.Div) and isinstance(left, int) and isinstance(right, int):
                return left // right
            if python2 and isinstance(node.op, ast.Mod):
                return left % right
            return _OPERATORS[type(node.op)](left, right)
        raise ValidationError(message)

    try:
        tree = ast.parse(text, mode="eval")
    except SyntaxError:
        raise ValidationError(message) from None
    return evaluate(tree.body)


# ---- text ----------------------------------------------------------------------------------------


def php_str(value: Any) -> str:
    """PHP string conversion: null and false are empty, true is "1", floats print 14 significant digits."""
    if value is None or value is False:
        return ""
    if value is True:
        return "1"
    if isinstance(value, float):
        if math.isnan(value):
            return "NAN"
        if math.isinf(value):
            return "INF" if value > 0 else "-INF"
        return f"{value:.14g}"
    if isinstance(value, (list, tuple, dict)):
        return "Array"
    return str(value)


def js_str(value: Any) -> str:
    """JavaScript String(): null, true and false in lower case, whole floats without ".0"."""
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, float):
        if math.isnan(value):
            return "NaN"
        if math.isinf(value):
            return "Infinity" if value > 0 else "-Infinity"
        return str(int(value)) if value.is_integer() and abs(value) < 1e21 else repr(value)
    if isinstance(value, (list, tuple)):
        return ",".join("" if item is None else js_str(item) for item in value)
    if isinstance(value, dict):
        return "[object Object]"
    return str(value)


def php_fixed(value: Any, digits: int = 0) -> str:
    """PHP sprintf("%.2f"): rounds halves away from zero before formatting, so 1.005 prints as 1.01."""
    return f"{round_half_up(float(value), digits):.{digits}f}"


def js_fixed(value: Any, digits: int = 0) -> str:
    """JavaScript toFixed(): exact halves round up, where Python formatting rounds them to even."""
    step = Decimal(1).scaleb(-digits)
    return format(Decimal(float(value)).quantize(step, rounding=ROUND_HALF_UP, context=Context(prec=400)), "f")


def format_fixed(value: Any, digits: int = 0) -> str:
    return f"{float(value):.{digits}f}"


def format_number(value: Any, digits: int = 0, dec_point: str = ".", thousands: str = ",") -> str:
    """PHP number_format()."""
    number = float(value)
    fixed = php_fixed(abs(number), digits)
    whole, _, fraction = fixed.partition(".")
    grouped = f"{int(whole):,}".replace(",", thousands)
    sign = "-" if number < 0 and float(fixed) != 0 else ""
    return sign + grouped + (dec_point + fraction if fraction else "")


def escape_html(value: Any) -> str:
    """PHP htmlspecialchars() with ENT_QUOTES: makes a value safe to place inside HTML."""
    text = value if isinstance(value, str) else php_str(value)
    return (
        text.replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
        .replace("'", "&#039;")
    )


def join(separator: str, values: Iterable[Any]) -> str:
    """PHP implode() / JavaScript join(): items that are not text are converted first."""
    return separator.join(item if isinstance(item, str) else php_str(item) for item in values)


# ---- collections and truthiness ------------------------------------------------------------------


def is_set(container: Any, key: Any) -> bool:
    """PHP isset(): the entry exists and is not null."""
    try:
        return container[key] is not None
    except (KeyError, IndexError, TypeError):
        return False


def php_truthy(value: Any) -> bool:
    """PHP truthiness: 0, "", "0", null and empty arrays are false."""
    if value is None or value is False:
        return False
    if isinstance(value, str):
        return value not in ("", "0")
    if isinstance(value, (int, float)):
        return value != 0
    if isinstance(value, (list, tuple, dict)):
        return len(value) > 0
    return True


def js_truthy(value: Any) -> bool:
    """JavaScript truthiness: 0, NaN, "" and null are false; empty arrays and objects are true."""
    if value is None or value is False:
        return False
    if isinstance(value, str):
        return value != ""
    if isinstance(value, (int, float)):
        return value != 0 and not math.isnan(value)
    return True


def index_of(container: Any, needle: Any) -> int:
    """JavaScript indexOf(): the position of the first match, -1 when there is none."""
    if isinstance(container, str):
        return container.find(str(needle))
    try:
        return list(container).index(needle)
    except ValueError:
        return -1


def entries_of(container: Any) -> list[tuple[Any, Any]]:
    if isinstance(container, (dict, Record)):
        return list(container.items())
    if isinstance(container, (list, tuple)):
        return list(enumerate(container))
    return []


def values_of(container: Any) -> list[Any]:
    if isinstance(container, (dict, Record)):
        return list(container.values())
    if isinstance(container, (list, tuple)):
        return list(container)
    return []
`;

const DB = String.raw`"""Database access for migrated code.

Every statement is sent with bound parameters: the SQL text is fixed, and the values travel
separately so they cannot change it. The connection is configured through DATABASE_URL.
"""

import os
from typing import Any, Optional, Union
from urllib.parse import unquote, urlparse

import pymysql
import pymysql.cursors

from .runtime import Query

Row = dict[str, Any]


class Rows(list):
    """Query result: a list of rows that also remembers how far fetch_row() has read."""

    cursor = 0


_connection: Optional[pymysql.connections.Connection] = None
_last_id = 0
_affected = 0


def _connect() -> pymysql.connections.Connection:
    global _connection
    if _connection is None or not _connection.open:
        url = urlparse(os.environ["DATABASE_URL"])
        _connection = pymysql.connect(
            host=url.hostname or "localhost",
            port=url.port or 3306,
            user=unquote(url.username or ""),
            password=unquote(url.password or ""),
            database=url.path.lstrip("/"),
            charset="utf8mb4",
            cursorclass=pymysql.cursors.DictCursor,
            autocommit=True,
        )
    return _connection


def db_query(query: Union[Query, str]) -> Rows:
    global _last_id, _affected
    text, params = (query, ()) if isinstance(query, str) else (query.text, query.params)
    with _connect().cursor() as cursor:
        _affected = cursor.execute(text, params or None)
        _last_id = cursor.lastrowid or _last_id
        return Rows(cursor.fetchall() if cursor.description else [])


def last_insert_id() -> int:
    return _last_id


def affected_rows() -> int:
    return _affected


def fetch_row(rows: Rows) -> Optional[Row]:
    """Reads a result one row at a time, like mysql_fetch_assoc(); None when there are no rows left."""
    if rows.cursor >= len(rows):
        return None
    row = rows[rows.cursor]
    rows.cursor += 1
    return row
`;

const LEGACY_HEAD = String.raw`"""Stand-ins for functions the legacy runtime provided and the migration could not replace.

Each one fails loudly when used, so nothing silently does the wrong thing. Port them one by one.
"""

from typing import Any


class _LegacyStub:
    def __init__(self, name: str) -> None:
        self._name = name

    def _fail(self, *args: Any, **kwargs: Any) -> Any:
        raise NotImplementedError(f"{self._name} comes from the legacy runtime and has not been ported yet.")

    __call__ = _fail

    def __getattr__(self, attribute: str) -> Any:
        return self._fail()
`;

export function pyRuntime(): string {
  return RUNTIME;
}

export function pyDb(): string {
  return DB;
}

export function pyLegacy(names: string[]): string {
  return `${LEGACY_HEAD}\n\n${names.map((name) => `${name} = _LegacyStub("${name}")`).join('\n')}\n`;
}

function mainModule(input: SupportInput): string {
  const pages = input.modules.filter((m) => m.handler);
  const lines = [`"""FastAPI entry point for the migrated project."""`, ''];
  lines.push(pages.length ? 'from fastapi import FastAPI, HTTPException, Request' : 'from fastapi import FastAPI');
  if (pages.length) {
    lines.push('from fastapi.responses import HTMLResponse', '');
    for (const m of pages) lines.push(`from .${m.name} import ${m.handler}`);
    lines.push(`from .${SUPPORT_DIR}.runtime import Page, ValidationError`);
  }
  lines.push('', `app = FastAPI(title=${JSON.stringify(input.projectName)})`, '', '', '@app.get("/health")', 'def health() -> dict[str, str]:', '    return {"status": "ok"}');
  for (const m of pages) {
    lines.push(
      '',
      '',
      `@app.api_route("/${m.name.replace(/_/g, '-')}", methods=["GET", "POST"], response_class=HTMLResponse)`,
      `async def serve_${m.name}(request: Request) -> HTMLResponse:`,
      `    """Serves what ${baseName(m.source)} used to serve."""`,
      '    page = await Page.from_request(request)',
      '    try:',
      `        html = ${m.handler}(page)`,
      '    except ValidationError as error:',
      '        raise HTTPException(status_code=400, detail=str(error)) from error',
      '    return HTMLResponse(html, status_code=302 if "location" in page.headers else 200, headers=page.headers)',
    );
  }
  if (!pages.length) lines.push('', '', '# Import the migrated functions from this package and expose them as endpoints here.');
  return `${lines.join('\n')}\n`;
}

/** Everything the FastAPI target needs around the migrated modules to be a runnable project. */
export function pySupportFiles(input: SupportInput, packages: string[]): GeneratedFile[] {
  const dir = `app/${SUPPORT_DIR}`;
  const title = toSnake(input.projectName).replace(/\W+/g, '_') || 'legacy';
  const files: GeneratedFile[] = [
    { path: 'app/__init__.py', content: `"""${title}: migrated by LogicLift."""\n` },
    { path: `${dir}/__init__.py`, content: '' },
    { path: `${dir}/runtime.py`, content: pyRuntime() },
  ];
  if (input.usesDb) files.push({ path: `${dir}/db.py`, content: pyDb() });
  if (input.legacy.length) files.push({ path: `${dir}/legacy.py`, content: pyLegacy(input.legacy) });
  files.push({ path: 'app/main.py', content: mainModule(input) });
  const requirements = ['fastapi>=0.115', 'pydantic>=2.7', 'uvicorn[standard]>=0.30'];
  if (input.modules.some((m) => m.handler)) requirements.push('python-multipart>=0.0.9');
  if (input.usesDb && !packages.includes('pymysql')) requirements.push('pymysql>=1.1');
  requirements.push(...packages.map((name) => (name === 'pymysql' ? 'pymysql>=1.1' : name)));
  files.push({ path: 'requirements.txt', content: `${requirements.sort().join('\n')}\n` });
  const env = [...(input.usesDb ? ['DATABASE_URL=mysql://user:password@localhost:3306/database'] : []), ...input.envNames.map((n) => `${n}=`)];
  if (env.length) files.push({ path: '.env.example', content: `${env.join('\n')}\n` });
  return files;
}
