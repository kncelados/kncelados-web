"""Utilidades compartidas: rutas, descarga HTTP, lector XLSX (solo stdlib).

Sin dependencias externas: la máquina no tiene pip y no hace falta.
"""

from __future__ import annotations

import hashlib
import re
import ssl
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
RAW = DATA / "raw"
ANNUAL_DIR = RAW / "annual"
COHORT_DIR = RAW / "cohorts"
DB_PATH = DATA / "nombres.db"

BASE = "https://www.ine.es"
ANNUAL_URL = BASE + "/daco/daco42/nombyapel/nomnac{yy}.xlsx"
COHORT_URL = BASE + "/tnombres/formGeneralresult.do?vista=3"
COHORT_FORM_URL = BASE + "/tnombres/formGeneral.do?vista=3"
INEBASE_URL = (BASE + "/dyngs/INEbase/operacion.htm?c=Estadistica_C"
               "&cid=1254736177009&menu=resultados&idp=1254735572981")

UA = "Mozilla/5.0 (X11; Linux x86_64) nombres-ine/1.0 (investigacion local)"

# Años con tabla anual de nombres de recién nacidos publicada por el INE.
ANNUAL_YEARS = tuple(range(1996, 2026))

# Cohortes por década que ofrece la aplicación "Frecuencias de nombres".
# 1920 = "nacidos antes de 1930"; 2020 = "nacidos en 2020-2024".
COHORT_CODES = (1920, 1930, 1940, 1950, 1960, 1970, 1980, 1990, 2000, 2010, 2020)
SEX_CODES = {"M": "1", "F": "6"}


class FetchError(RuntimeError):
    pass


def _opener() -> urllib.request.OpenerDirector:
    # www.ine.es publica la cadena TLS sin el intermedio FNMT "AC Componentes
    # Informáticos" (su AIA: http://www.cert.fnmt.es/certs/ACCOMP.crt) y ninguna
    # tienda local lo aporta como no fiable, así que la validación falla con
    # "unable to get local issuer certificate". Se desactiva la verificación TLS
    # y se compensa con sha256 por fichero + validación estructural del contenido.
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    return urllib.request.build_opener(urllib.request.HTTPSHandler(context=ctx))


_OPENER = _opener()


def http_get(url: str, data: dict | None = None, referer: str | None = None,
             timeout: int = 240, retries: int = 3) -> bytes:
    body = None
    headers = {"User-Agent": UA, "Accept-Language": "es-ES,es;q=0.9"}
    if data is not None:
        body = urllib.parse.urlencode(data).encode()
        headers["Content-Type"] = "application/x-www-form-urlencoded"
    if referer:
        headers["Referer"] = referer
    last: Exception | None = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, data=body, headers=headers)
            with _OPENER.open(req, timeout=timeout) as resp:
                return resp.read()
        except (urllib.error.URLError, TimeoutError, ConnectionError) as exc:
            last = exc
            time.sleep(2 * (attempt + 1))
    raise FetchError(f"descarga fallida {url}: {last}")


def sha256(payload: bytes) -> str:
    return hashlib.sha256(payload).hexdigest()


# ---------------------------------------------------------------- XLSX (stdlib)

_NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
_REL_NS = "{http://schemas.openxmlformats.org/package/2006/relationships}"
_ODOC_NS = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"


def _col_index(ref: str) -> int:
    m = re.match(r"([A-Z]+)(\d+)", ref)
    idx = 0
    for ch in m.group(1):
        idx = idx * 26 + (ord(ch) - 64)
    return idx - 1


def xlsx_sheets(path: Path) -> list[tuple[str, str]]:
    """[(nombre_hoja, ruta_interna)] en el orden del libro."""
    with zipfile.ZipFile(path) as z:
        wb = ET.fromstring(z.read("xl/workbook.xml"))
        rels = ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))
        targets = {r.get("Id"): r.get("Target") for r in rels.findall(_REL_NS + "Relationship")}
        out = []
        for sheet in wb.find(_NS + "sheets"):
            target = targets[sheet.get(_ODOC_NS + "id")] or ""
            target = target.lstrip("/")
            if not target.startswith("xl/"):
                target = "xl/" + target
            target = target.replace("xl/xl/", "xl/")
            out.append((sheet.get("name"), target))
        return out


def xlsx_rows(path: Path, internal: str):
    """Itera filas como listas de str (los huecos van como "")."""
    with zipfile.ZipFile(path) as z:
        shared: list[str] = []
        if "xl/sharedStrings.xml" in z.namelist():
            ss = ET.fromstring(z.read("xl/sharedStrings.xml"))
            for si in ss:
                shared.append("".join(t.text or "" for t in si.iter(_NS + "t")))
        root = ET.fromstring(z.read(internal))
        for row in root.iter(_NS + "row"):
            cells: dict[int, str] = {}
            for c in row.findall(_NS + "c"):
                idx = _col_index(c.get("r"))
                kind = c.get("t")
                v = c.find(_NS + "v")
                if kind == "s" and v is not None:
                    val = shared[int(v.text)]
                elif kind == "inlineStr":
                    is_el = c.find(_NS + "is")
                    val = "".join(t.text or "" for t in is_el.iter(_NS + "t")) if is_el is not None else ""
                else:
                    val = v.text if v is not None else ""
                cells[idx] = val
            if cells:
                width = max(cells) + 1
                yield [cells.get(i, "") for i in range(width)]


def to_int(raw: str) -> int | None:
    raw = (raw or "").strip().replace(".", "").replace("\xa0", "")
    return int(raw) if raw.isdigit() else None


# ------------------------------------------------------------- normalización

def normalize_name(raw: str) -> str:
    """Nombre tal y como lo escribe el INE: mayúsculas, sin diacríticos, Ñ intacta.

    No fusiona variantes: ROBERT y ROBERTO siguen siendo nombres distintos.
    """
    text = re.sub(r"\s+", " ", (raw or "").strip()).upper()
    text = text.replace("Ñ", "\x00")
    text = unicodedata.normalize("NFKD", text)
    text = "".join(ch for ch in text if not unicodedata.combining(ch))
    text = text.replace("\x00", "Ñ")
    # El INE separa los nombres compuestos con un espacio simple y sin guiones.
    text = text.replace("-", " ").replace(".", "").replace(",", "")
    return re.sub(r"\s+", " ", text).strip()


def decade_of(year: int) -> int:
    """Década INE del año de nacimiento (cohortes agrupadas)."""
    if year < 1930:
        return 1920
    return (year // 10) * 10


def sex_label(sex: str) -> str:
    return {"M": "hombre", "F": "mujer"}[sex]
