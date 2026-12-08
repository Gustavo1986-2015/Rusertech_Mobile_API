"""Genera docs/referencia_api.html a partir de los documentos fuente del contrato.

Fuentes (la de verdad es openapi.yaml; METODOS_APP.md la explica método por método):
  - docs/METODOS_APP.md   → pestaña Métodos (una tarjeta por método) e índice
  - docs/openapi.yaml     → pestaña Autenticación y errores (info.description) y Swagger
  - docs/TECNOLOGIA.md    → pestaña Tecnología
  - docs/BASE_DE_DATOS.md → pestaña Base de datos

La página es un único archivo que funciona sin conexión. Estilos, Swagger UI y la
lógica de pestañas se toman de la versión actual de docs/referencia_api.html, que
hace de plantilla: este script reemplaza solo el contenido.

Uso, desde la raíz del repo de la API:
    python docs/tools/generar_referencia.py

Requiere Python 3.10+ y PyYAML. No usa red.
"""

from __future__ import annotations

import html
import json
import re
import subprocess
import sys
from datetime import date
from pathlib import Path

import yaml

DOCS = Path(__file__).resolve().parent.parent
SALIDA = DOCS / "referencia_api.html"

# ---------------------------------------------------------------------------
# Markdown → HTML (el subconjunto que usan los documentos del contrato)
# ---------------------------------------------------------------------------

PIPE = re.compile(r"(?<!\\)\|")
LIST_ITEM = re.compile(r"^(\s*)([-*]|\d+\.)\s+(.*)$")


def inline(text: str) -> str:
    """Código, negrita, cursiva y enlaces; todo lo demás se escapa."""
    codes: list[str] = []

    def keep_code(m: re.Match) -> str:
        codes.append(m.group(1))
        return f"\x00{len(codes) - 1}\x00"

    text = re.sub(r"`([^`]+)`", keep_code, text)
    text = html.escape(text, quote=True)
    text = text.replace("\\|", "|")
    text = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", text)
    text = re.sub(r"(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?![\w*])", r"<em>\1</em>", text)
    text = re.sub(
        r"\[([^\]]+)\]\(([^)\s]+)\)",
        lambda m: f'<a href="{m.group(2)}">{m.group(1)}</a>',
        text,
    )

    def put_code(m: re.Match) -> str:
        raw = codes[int(m.group(1))].replace("\\|", "|")
        return f"<code>{html.escape(raw, quote=True)}</code>"

    return re.sub(r"\x00(\d+)\x00", put_code, text)


def table_cells(line: str) -> list[str]:
    return [c.strip() for c in PIPE.split(line.strip())[1:-1]]


def is_separator(line: str) -> bool:
    return bool(re.fullmatch(r"\|?[\s:|-]+\|?", line.strip())) and "-" in line


def render_table(rows: list[str]) -> str:
    head = table_cells(rows[0])
    body = [table_cells(r) for r in rows[2:]]
    out = ['<div class="scroll"><table><thead><tr>']
    out += [f"<th>{inline(c)}</th>" for c in head]
    out.append("</tr></thead><tbody>")
    for r in body:
        r = (r + [""] * len(head))[: max(len(head), len(r))]
        out.append("<tr>" + "".join(f"<td>{inline(c)}</td>" for c in r) + "</tr>")
    out.append("</tbody></table></div>")
    return "".join(out)


def render_list(lines: list[str]) -> str:
    """Listas con anidamiento por sangría y líneas de continuación."""
    items: list[tuple[int, str, str]] = []  # (sangría, tipo ul/ol, texto)
    for line in lines:
        m = LIST_ITEM.match(line)
        if m:
            kind = "ol" if m.group(2)[0].isdigit() else "ul"
            items.append((len(m.group(1)), kind, m.group(3)))
        elif items:
            ind, kind, text = items[-1]
            items[-1] = (ind, kind, text + " " + line.strip())

    out: list[str] = []
    stack: list[tuple[int, str]] = []
    for ind, kind, text in items:
        while stack and ind < stack[-1][0]:
            out.append(f"</li></{stack.pop()[1]}>")
        if stack and ind == stack[-1][0]:
            out.append("</li>")
        if not stack or ind > stack[-1][0]:
            stack.append((ind, kind))
            out.append(f"<{kind}>")
        out.append(f"<li>{inline(text)}")
    while stack:
        out.append(f"</li></{stack.pop()[1]}>")
    return "".join(out)


def markdown(text: str, shift: int = 0) -> str:
    """Bloques: títulos, párrafos, listas, tablas, código, citas y separadores.

    [shift] baja el nivel de los títulos (por ejemplo, # → h2 con shift=1).
    """
    lines = text.replace("\r\n", "\n").split("\n")
    out: list[str] = []
    i = 0
    while i < len(lines):
        line = lines[i]
        s = line.strip()
        if not s:
            i += 1
            continue
        if s.startswith("```"):
            lang = s[3:].strip()
            j = i + 1
            while j < len(lines) and not lines[j].strip().startswith("```"):
                j += 1
            code = "\n".join(lines[i + 1 : j])
            cls = f' class="lang-{html.escape(lang)}"' if lang else ""
            out.append(f"<pre><code{cls}>{html.escape(code)}</code></pre>")
            i = j + 1
            continue
        m = re.match(r"^(#{1,6})\s+(.*)$", s)
        if m:
            level = min(len(m.group(1)) + shift, 6)
            out.append(f"<h{level}>{inline(m.group(2))}</h{level}>")
            i += 1
            continue
        if re.fullmatch(r"-{3,}|\*{3,}", s):
            out.append("<hr>")
            i += 1
            continue
        if s.startswith("|") and i + 1 < len(lines) and is_separator(lines[i + 1]):
            j = i
            while j < len(lines) and lines[j].strip().startswith("|"):
                j += 1
            out.append(render_table([l for l in lines[i:j]]))
            i = j
            continue
        if s.startswith(">"):
            j = i
            quote = []
            while j < len(lines) and lines[j].strip().startswith(">"):
                quote.append(lines[j].strip()[1:].lstrip())
                j += 1
            out.append(f"<blockquote>{markdown(chr(10).join(quote))}</blockquote>")
            i = j
            continue
        if LIST_ITEM.match(line):
            j = i
            block = []
            while j < len(lines):
                l = lines[j]
                if not l.strip():
                    nxt = lines[j + 1] if j + 1 < len(lines) else ""
                    if LIST_ITEM.match(nxt) and (nxt.startswith(" ") or LIST_ITEM.match(nxt)):
                        j += 1
                        continue
                    break
                if LIST_ITEM.match(l) or l.startswith(" ") or l.startswith("\t"):
                    block.append(l)
                    j += 1
                    continue
                break
            out.append(render_list(block))
            i = j
            continue
        # Párrafo: hasta una línea en blanco o el comienzo de otro bloque.
        para = [s]
        j = i + 1
        while j < len(lines):
            n = lines[j].strip()
            if (
                not n
                or n.startswith(("```", "#", "|", ">"))
                or LIST_ITEM.match(lines[j])
            ):
                break
            para.append(n)
            j += 1
        out.append(f"<p>{inline(chr(10).join(para))}</p>")
        i = j
    return "\n".join(out)


# ---------------------------------------------------------------------------
# Tarjetas de métodos
# ---------------------------------------------------------------------------

STATUS_OK = re.compile(r"^2\d\d$")
STATUS_WARN = {"404", "409", "423", "429"}


def status_class(code: str) -> str:
    if STATUS_OK.match(code):
        return "ok"
    if code in STATUS_WARN:
        return "warn"
    return "err"


def split_sections(body: str) -> tuple[str, list[tuple[str, str]]]:
    """Separa el texto previo al primer ### y cada sección ### (título, contenido)."""
    parts = re.split(r"^### (.+)$", body, flags=re.M)
    intro = parts[0]
    sections = [(parts[k].strip(), parts[k + 1]) for k in range(1, len(parts), 2)]
    return intro, sections


EXAMPLE = re.compile(r"^\*\*(.+?):\*\*\s*$")


def take_examples(text: str) -> tuple[str, list[tuple[str, str, str]]]:
    """Extrae los ejemplos "**Etiqueta:**" seguidos de un bloque de código.

    Devuelve el texto sin ellos y la lista (tipo, etiqueta, código), donde tipo
    es "in" para lo que envía la app o el código HTTP de la respuesta.
    """
    lines = text.split("\n")
    rest: list[str] = []
    examples: list[tuple[str, str, str]] = []
    i = 0
    while i < len(lines):
        m = EXAMPLE.match(lines[i].strip())
        if m:
            j = i + 1
            while j < len(lines) and not lines[j].strip():
                j += 1
            if j < len(lines) and lines[j].strip().startswith("```"):
                k = j + 1
                while k < len(lines) and not lines[k].strip().startswith("```"):
                    k += 1
                code = "\n".join(lines[j + 1 : k])
                label = m.group(1)
                head = re.match(r"^(\d{3})(?:\s*[—-]\s*(.+))?$", label)
                if head:
                    examples.append((head.group(1), head.group(2) or "Respuesta", code))
                else:
                    label = re.sub(r"^Ejemplo\s*[—-]\s*", "", label)
                    examples.append(("in", label, code))
                i = k + 1
                continue
        rest.append(lines[i])
        i += 1
    return "\n".join(rest), examples


def render_examples(examples: list[tuple[str, str, str]]) -> str:
    if not examples:
        return ""
    out = ['<h3>Ejemplos</h3><div class="exs">']
    first_in = first_ok = True
    for kind, label, code in examples:
        if kind == "in":
            tag = '<span class="code in">ENVÍA</span>'
            opened = first_in
            first_in = False
        else:
            tag = f'<span class="code {status_class(kind)}">{kind}</span>'
            opened = first_ok and STATUS_OK.match(kind) is not None
            if opened:
                first_ok = False
        attr = " open" if opened else ""
        out.append(
            f"<details{attr}><summary>{tag}{inline(label)}</summary>"
            f"<pre><code>{html.escape(code)}</code></pre></details>"
        )
    out.append("</div>")
    return "".join(out)


def status_table(md: str) -> str:
    """La tabla Código | Significado con el código coloreado."""
    rows = [l for l in md.split("\n") if l.strip().startswith("|")]
    if len(rows) < 3:
        return markdown(md)
    out = ['<div class="scroll"><table><thead><tr><th>Código</th><th>Significado</th></tr></thead><tbody>']
    for r in rows[2:]:
        c = table_cells(r)
        if len(c) < 2:
            continue
        code = c[0]
        cls = status_class(code) if re.fullmatch(r"\d{3}", code) else "in"
        out.append(f'<tr><td><span class="code {cls}">{html.escape(code)}</span></td><td>{inline(c[1])}</td></tr>')
    out.append("</tbody></table></div>")
    other = "\n".join(l for l in md.split("\n") if not l.strip().startswith("|"))
    return "".join(out) + markdown(other)


def path_name(url: str) -> str:
    """Nombre corto para un endpoint sin método Kotlin: el último tramo de la ruta."""
    return url.rstrip("/").rsplit("/", 1)[-1]


def method_card(num: str, title: str, body: str) -> tuple[str, str]:
    """Devuelve (entrada del índice, tarjeta)."""
    intro, sections = split_sections(body)

    route = re.search(r"^`(GET|POST|PUT|PATCH|DELETE) (\S+)`(.*)$", intro, flags=re.M)
    verb, url, after = route.group(1), route.group(2), route.group(3)
    intro = intro.replace(route.group(0), "", 1)

    sig = re.search(r"^\*\*Método Kotlin:\*\* `(.+)`\s*$", intro, flags=re.M)
    if sig:
        intro = intro.replace(sig.group(0), "", 1)
    auth = re.search(r"^\*\*Autenticación:\*\* (.+)$", intro, flags=re.M)
    if auth:
        intro = intro.replace(auth.group(0), "", 1)

    external = "servicio externo" in after
    deprecated = bool(re.search(r"^>\s*\*\*Deprecado", intro, flags=re.M))
    new = "desde 1.2.0" in title.lower()
    not_app = "no la usa la app" in title

    tags = []
    if external:
        tags.append('<span class="ext">externo</span>')
    if not_app:
        tags.append('<span class="ext">no la usa la app</span>')
    if deprecated:
        tags.append('<span class="ext dep">deprecado</span>')
    if new and "/mobile/activate" in url:
        tags.append('<span class="ext new">1.2.0 · en producción</span>')
    elif new:
        tags.append('<span class="ext new">1.2.0 · acordado</span>')
    tag_html = "".join(tags)

    clean_title = re.sub(r"\s*\((desde 1\.2\.0[^)]*|no la usa la app)\)", "", title).strip()
    if new and "idempotente" in title:
        clean_title += " (idempotente)"

    method_name = sig.group(1).split("(")[0] if sig else path_name(url)
    path = re.sub(r"^https?://[^/]+", "", url)
    # Anclas estables (#m-authapi-login, #m-health): se usan en enlaces externos.
    anchor = "m-" + method_name.lower().replace(".", "-") if sig else "m-health"

    index = (
        f'<a class="ix" href="#{anchor}"><span class="n">{num}</span>'
        f'<span class="verb {verb.lower()}">{verb}</span>'
        f'<span class="ixp"><b>{html.escape(method_name)}</b><small>{html.escape(path)}</small></span>'
        f"{tag_html}</a>"
    )

    entrada = salida = curl = ""
    extras: list[str] = []
    examples: list[tuple[str, str, str]] = []
    for name, content in sections:
        text, ex = take_examples(content)
        examples += ex
        low = name.lower()
        if low.startswith("entrada"):
            note = re.search(r"\(`(.+?)`(.*?)\)", name)
            label = f'<p class="note">Body: <code>{html.escape(note.group(1))}</code>{inline(note.group(2))}</p>' if note else ""
            entrada = f"<section><h3>Entrada</h3>{label}{markdown(text)}</section>"
        elif low.startswith("parámetros"):
            entrada = f"<section><h3>Entrada</h3>{markdown(text)}</section>"
        elif low.startswith("salida"):
            salida = f"<section><h3>Salida</h3>{status_table(text)}</section>"
        elif low.startswith("probar con curl"):
            curl = f"<h3>Probar con curl</h3>{markdown(text)}"
        else:
            extras.append(f"<h3>{inline(name)}</h3>{markdown(text)}")

    if not entrada:
        entrada = '<section><h3>Entrada</h3><p class="note">Sin parámetros ni body.</p></section>'

    card = (
        f'<article class="card" id="{anchor}"><header><span class="n">{num}</span><div>'
        f"<h2>{inline(clean_title)}</h2>"
        f'<p class="route"><span class="verb {verb.lower()}">{verb}</span><code>{html.escape(url)}</code>{tag_html}</p>'
        f"</div></header>"
        + (f'<p class="sig"><span>Kotlin</span><code>{html.escape(sig.group(1))}</code></p>' if sig else "")
        + (f'<p class="auth"><b>Autenticación:</b> {inline(auth.group(1))}</p>' if auth else "")
        + f'<div class="desc">{markdown(intro)}</div>'
        + f'<div class="io">{entrada}{salida}</div>'
        + "".join(extras)
        + render_examples(examples)
        + curl
        + "</article>"
    )
    return index, card


def methods_panel(md: str) -> tuple[str, str, int]:
    """Devuelve (índice, panel de métodos, cantidad de métodos)."""
    parts = re.split(r"^## (\d+)\. (.+)$", md, flags=re.M)
    preface = parts[0]
    # El prefacio sin el título (# ...) ni la tabla de métodos (la reemplaza el índice).
    preface = re.sub(r"^# .*$", "", preface, count=1, flags=re.M)
    preface = re.sub(r"^\| # \|.*?(?=\n\n|\Z)", "", preface, flags=re.M | re.S)
    indexes, cards = [], []
    for k in range(1, len(parts), 3):
        ix, card = method_card(parts[k], parts[k + 1].strip(), parts[k + 2])
        indexes.append(ix)
        cards.append(card)
    panel = f'<div class="md intro">{markdown(preface)}</div>' + "".join(cards)
    return '<div class="index">' + "".join(indexes) + "</div>", panel, len(cards)


# ---------------------------------------------------------------------------
# Ensamblado sobre la plantilla
# ---------------------------------------------------------------------------

HEAD_META = (
    "<!DOCTYPE html>\n<html lang=\"es\">\n<meta charset=\"utf-8\">\n"
    "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n"
)

EXTRA_CSS = """
.ext.dep{color:var(--r);border-color:color-mix(in srgb,var(--r) 45%,transparent)}
.ext.new{color:var(--b);border-color:color-mix(in srgb,var(--b) 45%,transparent)}
blockquote{margin:12px 0;padding:8px 14px;border-left:4px solid var(--a);background:color-mix(in srgb,var(--a) 8%,transparent);border-radius:0 8px 8px 0}
blockquote p{margin:6px 0}
.intro{margin-top:18px}
.intro table{max-width:920px}
.meta{font-size:13px;color:var(--mute);margin:14px 0 0}
"""


def git_head() -> str:
    try:
        return subprocess.run(
            ["git", "rev-parse", "--short", "HEAD"], cwd=DOCS, capture_output=True, text=True, check=True
        ).stdout.strip()
    except Exception:
        return "sin git"


def replace_between(doc: str, start: str, end: str, new: str) -> str:
    a = doc.index(start)
    b = doc.index(end, a)
    return doc[:a] + new + doc[b:]


def main() -> int:
    template = SALIDA.read_text(encoding="utf-8")
    metodos = (DOCS / "METODOS_APP.md").read_text(encoding="utf-8")
    spec_text = (DOCS / "openapi.yaml").read_text(encoding="utf-8")
    spec = yaml.safe_load(spec_text)
    tecnologia = (DOCS / "TECNOLOGIA.md").read_text(encoding="utf-8")
    base = (DOCS / "BASE_DE_DATOS.md").read_text(encoding="utf-8")

    version = spec["info"]["version"]
    index, panel_metodos, count = methods_panel(metodos)

    desc = spec["info"]["description"]
    reglas = desc[desc.index("## Autenticación") :]

    head = git_head()
    hoy = date.today().strftime("%d/%m/%Y")
    header = (
        '<header class="band">\n <div class="wrap">\n  <h1>Rusertech Mobile API</h1>\n'
        f'  <p class="lead">Referencia del contrato {version} entre la app Android y su API: '
        f"los {count} métodos (qué manda la app, qué recibe y qué hace con cada respuesta), "
        "la autenticación, la tecnología, la especificación OpenAPI y el modelo de datos. "
        "La activación por teléfono (métodos 12 y 13, <b>1.2.0 · en producción</b>) ya responde; "
        "la autorización por viaje (<b>1.2.0 · acordado</b>) está acordada y todavía no implementada.</p>\n"
        f"  {index}\n"
        f'  <p class="meta">Generado el {hoy} a partir de <code>docs/</code> del repo de la API (base: commit <code>{head}</code>) '
        "con <code>docs/tools/generar_referencia.py</code>. La fuente de verdad es <code>docs/openapi.yaml</code>.</p>\n"
        " </div>\n</header>\n"
    )

    doc = template
    # Sin la declaración, un servidor que no manda charset muestra mal los acentos.
    if '<meta charset="utf-8">' not in doc:
        doc = HEAD_META + re.sub(r"^\s*(<!DOCTYPE html>\s*)?(<html[^>]*>\s*)?", "", doc, count=1, flags=re.I)
    if ".ext.new" not in doc:
        doc = doc.replace("</style>", EXTRA_CSS + "</style>", 1)
    doc = replace_between(doc, '<header class="band">', '<div class="band" style="padding-top:0">', header + "\n")
    doc = replace_between(
        doc,
        '<section class="panel" id="p-metodos">',
        '<section class="panel md" id="p-reglas"',
        f'<section class="panel" id="p-metodos">{panel_metodos}</section>\n  ',
    )
    doc = replace_between(
        doc,
        '<section class="panel md" id="p-reglas"',
        '<section class="panel md" id="p-tecnologia"',
        f'<section class="panel md" id="p-reglas" hidden>{markdown(reglas)}</section>\n  ',
    )
    doc = replace_between(
        doc,
        '<section class="panel md" id="p-tecnologia"',
        '<section class="panel" id="p-swagger"',
        f'<section class="panel md" id="p-tecnologia" hidden>{markdown(tecnologia)}</section>\n  ',
    )
    doc = replace_between(
        doc,
        '<section class="panel md" id="p-base"',
        '<script type="application/json" id="src-spec">',
        f'<section class="panel md" id="p-base" hidden>{markdown(base)}</section>\n </div>\n</div>\n',
    )
    # Spec embebida para Swagger UI: JSON con "</" escapado para no cerrar el <script>.
    spec_json = json.dumps(spec, ensure_ascii=False, default=str).replace("</", "<\\/")
    start = doc.index('<script type="application/json" id="src-spec">')
    end = doc.index("</script>", start)
    doc = doc[:start] + '<script type="application/json" id="src-spec">' + spec_json + doc[end:]
    doc = re.sub(r"<title>.*?</title>", f"<title>Rusertech Mobile API · contrato {version}</title>", doc, count=1)

    SALIDA.write_text(doc, encoding="utf-8", newline="\n")
    print(f"{SALIDA.name}: contrato {version}, {count} métodos, {len(doc) // 1024} KB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
