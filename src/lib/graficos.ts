import type { Banda, Comparacion, PuntoDecada, SerieNombre } from "@/lib/radiografia";

const ROJO = "var(--color-knc-600)";
const ROJO_CLARO = "var(--color-knc-400)";
const GRIS = "var(--color-dark-300)";
const GRIS_APAGADO = "var(--color-dark-600)";
/** Los dos últimos valores de una paleta de 4: las bandas grandes van en gris, no en azul. */
const GRIS_CLARO = "var(--color-dark-400)";
const GRIS_OSCURO = "var(--color-dark-700)";

const mil = (n: number) => n.toFixed(2).replace(".", ",");

const esc = (s: unknown) =>
  String(s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c,
  );

const etiquetaDecada = (decada: number) => `${String(decada).slice(2)}s`;

/** Serie temporal: una línea por nombre, sin inventar los huecos. */
export function lineaEvolucion(series: SerieNombre[], altoUtil = 160): string {
  const ancho = 620;
  const margen = { arriba: 12, derecha: 12, abajo: 26, izquierda: 34 };
  const puntos = series.flatMap((s) => s.puntos);
  const valores = puntos.map((p) => p.permil).filter((v): v is number => v != null);
  const maximo = Math.max(...valores, 0.1) * 1.15;
  const decadas = series[0]?.puntos.map((p) => p.decada) ?? [];

  const x = (i: number) =>
    margen.izquierda + (i * (ancho - margen.izquierda - margen.derecha)) / Math.max(1, decadas.length - 1);
  const y = (v: number) => margen.arriba + altoUtil - (v / maximo) * altoUtil;

  const rejilla = [0, 0.5, 1]
    .map((f) => {
      const vy = y(maximo * f);
      return `<line x1="${margen.izquierda}" y1="${vy}" x2="${ancho - margen.derecha}" y2="${vy}" stroke="${GRIS_APAGADO}" stroke-width="1" stroke-dasharray="2 4" opacity="0.5" />
        <text x="${margen.izquierda - 6}" y="${vy + 3}" text-anchor="end" font-size="9" fill="${GRIS}" opacity="0.7">${mil(maximo * f)}</text>`;
    })
    .join("");

  /** Trozos continuos: un salto corta la línea en vez de atravesar el hueco. */
  const trazos = (serie: SerieNombre, color: string, grosor: number) =>
    serie.puntos
      .reduce<{ d: string; abierto: boolean }[]>(
        (tramos, punto, i) => {
          if (punto.permil == null) {
            if (tramos.length && tramos[tramos.length - 1].abierto) tramos[tramos.length - 1].abierto = false;
            return tramos;
          }
          const comando = `${x(i).toFixed(1)},${y(punto.permil).toFixed(1)}`;
          const ultimo = tramos[tramos.length - 1];
          if (ultimo?.abierto) ultimo.d += ` L ${comando}`;
          else tramos.push({ d: `M ${comando}`, abierto: true });
          return tramos;
        },
        [],
      )
      .map((t) => `<path d="${t.d}" fill="none" stroke="${color}" stroke-width="${grosor}" stroke-linecap="round" />`)
      .join("");

  const circulos = (serie: SerieNombre, color: string) =>
    serie.puntos
      .map((p, i) =>
        p.permil == null
          ? ""
          : `<circle cx="${x(i).toFixed(1)}" cy="${y(p.permil).toFixed(1)}" r="2.6" fill="${color}" />`,
      )
      .join("");

  const marcasX = decadas
    .map(
      (d, i) =>
        `<text x="${x(i).toFixed(1)}" y="${margen.arriba + altoUtil + 16}" text-anchor="middle" font-size="9" fill="${GRIS}" opacity="0.75">${etiquetaDecada(d)}</text>`,
    )
    .join("");

  const primero = series[0];
  const segundo = series[1];

  return `<svg viewBox="0 0 ${ancho} ${margen.arriba + altoUtil + margen.abajo}" class="h-auto w-full" role="img" aria-label="Evolución del peso por mil nacimientos por década">
    ${rejilla}
    ${primero ? trazos(primero, ROJO, 2.4) : ""}
    ${segundo ? trazos(segundo, ROJO_CLARO, 1.8) : ""}
    ${primero ? circulos(primero, ROJO) : ""}
    ${segundo ? circulos(segundo, ROJO_CLARO) : ""}
    ${marcasX}
  </svg>`;
}

/** Anillo de distribución por bandas de puesto. */
export function anilloBandas(bandas: Banda[], centro: string, pie: string): string {
  const tam = 220;
  const radio = 82;
  const grosor = 26;
  const circunferencia = 2 * Math.PI * radio;
  const colores = [ROJO, ROJO_CLARO, GRIS_CLARO, GRIS_OSCURO];

  let acumulado = 0;
  const arcos = bandas
    .map((banda, i) => {
      const proporcion = banda.porcentaje / 100;
      const trazo = circunferencia * proporcion;
      const hueco = circunferencia - trazo;
      const desfase = -circunferencia * acumulado;
      acumulado += proporcion;
      return `<circle cx="${tam / 2}" cy="${tam / 2}" r="${radio}" fill="none" stroke="${colores[i % colores.length]}"
        stroke-width="${grosor}" stroke-dasharray="${trazo.toFixed(2)} ${hueco.toFixed(2)}"
        stroke-dashoffset="${desfase.toFixed(2)}" transform="rotate(-90 ${tam / 2} ${tam / 2})" />`;
    })
    .join("");

  return `<svg viewBox="0 0 ${tam} ${tam}" class="h-auto w-full max-w-[220px]" role="img" aria-label="Distribución de nacimientos por bandas de puesto">
    <circle cx="${tam / 2}" cy="${tam / 2}" r="${radio}" fill="none" stroke="${GRIS_APAGADO}" stroke-width="${grosor}" opacity="0.25" />
    ${arcos}
    <text x="${tam / 2}" y="${tam / 2 - 2}" text-anchor="middle" font-size="26" font-weight="700" fill="var(--color-dark-50)" font-family="var(--font-sans)" font-weight="700">${centro}</text>
    <text x="${tam / 2}" y="${tam / 2 + 16}" text-anchor="middle" font-size="9" fill="${GRIS}" letter-spacing="1">${pie}</text>
  </svg>`;
}

/** Dos barras horizontales comparando el peso por mil. */
export function barrasComparacion(comparacion: Comparacion, etiquetas?: string[]): string {
  const valores = [comparacion.entonces ?? 0, comparacion.hoy ?? 0];
  const maximo = Math.max(...valores, 0.01);
  const nombre = (i: number, defecto: string) => (etiquetas?.[i] ? esc(etiquetas[i]) : defecto);
  const barra = (etiqueta: string, valor: number | null, color: string) => {
    const ancho = valor == null ? 0 : Math.max(3, (valor / maximo) * 100);
    return `<div class="flex flex-col gap-1">
      <div class="flex items-baseline justify-between gap-3">
        <span class="font-sans text-[10px] uppercase tracking-widest text-dark-50/40">${etiqueta}</span>
        <span class="font-title text-base tabular-nums">${valor == null ? "—" : mil(valor)}</span>
      </div>
      <div class="h-3 w-full overflow-hidden rounded-full bg-white/10">
        <div class="h-full rounded-full" style="width:${ancho}%;background-color:${color}"></div>
      </div>
    </div>`;
  };
  return `${barra(nombre(0, "Entonces"), comparacion.entonces, ROJO)}
    ${barra(nombre(1, "Hoy"), comparacion.hoy, ROJO_CLARO)}`;
}

/** Punto de la serie con dato, para leyendas y textos. */
export const puntosConDato = (puntos: PuntoDecada[]) => puntos.filter((p) => p.permil != null);
