# Nombres INE en Windows

## Uso inmediato (sin instalar Node)

1. Instala **Python 3.12+** (python.org; marca «Add python.exe to PATH»).
2. Doble clic en `iniciar.bat` (o `python web.py` en esta carpeta).
3. Se abre http://127.0.0.1:8790 con la web. `Ctrl+C` en la consola la para.

La web es estática: todo el cálculo ocurre en el navegador con los JSON de
`ui/dist/data/`. El servidor Python solo sirve ficheros (y, opcionalmente, la
API `/api` y el CLI).

CLI equivalente:

    python ask.py "Roberto" 1988 hombre
    python ask.py "Robert" 1988 hombre --estricto --json

## Reconstruir la UI (opcional)

Requiere **Node 20+**. No copies `node_modules` de Linux: trae binarios
(oxide, lightningcss, esbuild) que no funcionan en Windows.

    cd ui
    npm ci
    npm run build

## Actualizar los datos (opcional)

Con red y ~3 minutos:

    python fetch.py all --force        # descarga del INE a data/raw
    python export_static.py            # regenera ui/public/data/*.json
    cd ui && npm run build

`fetch.py` descarga sin verificar TLS (el INE no envía el certificado
intermedio FNMT) y compensa con sha256 + validación estructural:
`python fetch.py verify`.

## Ficheros

    ask.py / logic.py         equivalencia y reglas (fuente de verdad)
    web.py                    servidor local (sirve ui/dist; /api opcional)
    fetch.py                  descarga y verifica datos del INE
    export_static.py          sqlite -> JSON para el sitio estático
    data/nombres.db           base sqlite (7,9 MB): annual, cohort, source, meta
    ui/dist/                  sitio compilado listo para servir
    ui/src/                   fuentes React + Tailwind + shadcn/ui
    tests/                    47 tests (python -m unittest discover -s tests -t .)
