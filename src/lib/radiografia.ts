import type { Sex, Historico, Actual, Cohort, AnnualSex } from "@/lib/nombres";

/** Punto de la serie por década. `null` = la cohorte no da ese dato (hueco real). */
export interface PuntoDecada {
  decada: number;
  permil: number | null;
  puesto: number | null;
  personas: number | null;
}

export interface SerieNombre {
  nombre: string;
  puntos: PuntoDecada[];
}

export type EtiquetaBanda = "Top 10" | "11 – 50" | "51 – 100" | "Resto";

export interface Banda {
  etiqueta: EtiquetaBanda;
  nacimientos: number;
  porcentaje: number;
}

export interface Comparacion {
  entonces: number | null;
  hoy: number | null;
  diferenciaAbsoluta: number | null;
  diferenciaPorcentual: number | null;
}

export type Clasificacion = "clásico" | "generacional" | "emergente" | "en declive";

export interface Radiografia {
  series: SerieNombre[];
  pico: { decada: number; permil: number } | null;
  clasificacion: Clasificacion | null;
  distribucion: Banda[] | null;
  comparacion: Comparacion | null;
  unoDeCada: number | null;
  frecuenciaHoy: "más frecuente" | "menos frecuente" | "igual" | null;
  avisos: string[];
}

export interface EntradaRadiografia {
  historico: Historico;
  actual: Actual | null;
  sexo: Sex;
  decadas: number[];
  cohorts: Record<string, Cohort | undefined>;
  annual: Record<string, Partial<Record<Sex, AnnualSex>>>;
  anioActual: number;
}

const SIN_DATO = { permil: null, puesto: null, personas: null } as const;

const redondear1 = (n: number) => Math.round(n * 10) / 10;

/** Serie del nombre en cada década. Un hueco no se rellena nunca: queda en null. */
function serieDe(nombre: string, sexo: Sex, decadas: number[], cohorts: EntradaRadiografia["cohorts"]): SerieNombre {
  const puntos = decadas.map<PuntoDecada>((decada) => {
    const cohorte = cohorts[`${decada}-${sexo}`];
    if (!cohorte) return { decada, ...SIN_DATO };
    const indice = cohorte.nombres.findIndex(([n]) => n === nombre);
    if (indice < 0) return { decada, ...SIN_DATO };
    const [, personas, permil] = cohorte.nombres[indice];
    return { decada, permil: permil ?? null, puesto: indice + 1, personas };
  });
  return { nombre, puntos };
}

const conDato = (puntos: PuntoDecada[]) => puntos.filter((p) => p.permil != null);

function clasificar(puntos: PuntoDecada[]): Clasificacion | null {
  const validos = conDato(puntos);
  if (validos.length < 4) return null;

  const valores = validos.map((p) => p.permil as number);
  const maximo = Math.max(...valores);
  const minimo = Math.min(...valores.filter((v) => v > 0));
  const ultimo = validos[validos.length - 1];
  const penultimo = validos[validos.length - 2];
  const esPicoFinal = ultimo.permil === maximo;
  const subeAlFinal = (ultimo.permil as number) > (penultimo.permil as number);
  const ultimasDos = validos.slice(-2).map((p) => p.decada);
  const picoEnUltimasDos = validos.some((p) => p.permil === maximo && ultimasDos.includes(p.decada));

  if (esPicoFinal || subeAlFinal) return "emergente";
  if (!picoEnUltimasDos && (ultimo.permil as number) < maximo * 0.5) return "en declive";
  if (minimo > 0 && maximo / minimo >= 1.8) return "generacional";
  if (validos.length >= 6) return "clásico";
  return null;
}

function distribuir(
  annual: EntradaRadiografia["annual"],
  anioActual: number,
  sexo: Sex,
): { bandas: Banda[] | null; aviso: string | null } {
  const delAnio = annual[String(anioActual)]?.[sexo];
  if (!delAnio || !(delAnio.total > 0)) {
    return { bandas: null, aviso: `No se pudo calcular la distribución de ${anioActual}: falta el total de nacimientos.` };
  }
  const nombres = delAnio.nombres ?? [];
  if (nombres.length < 100) {
    return { bandas: null, aviso: `No se pudo calcular la distribución de ${anioActual}: el año no trae el top 100 completo.` };
  }
  const sumar = (desde: number, hasta: number) =>
    nombres.slice(desde, hasta).reduce((total, [, cuenta]) => total + cuenta, 0);

  const top10 = sumar(0, 10);
  const de11a50 = sumar(10, 50);
  const de51a100 = sumar(50, 100);
  const resto = delAnio.total - (top10 + de11a50 + de51a100);

  const bandas: Banda[] = [
    { etiqueta: "Top 10", nacimientos: top10, porcentaje: redondear1((100 * top10) / delAnio.total) },
    { etiqueta: "11 – 50", nacimientos: de11a50, porcentaje: redondear1((100 * de11a50) / delAnio.total) },
    { etiqueta: "51 – 100", nacimientos: de51a100, porcentaje: redondear1((100 * de51a100) / delAnio.total) },
    { etiqueta: "Resto", nacimientos: resto, porcentaje: redondear1((100 * resto) / delAnio.total) },
  ];
  return { bandas, aviso: null };
}

export function calcularRadiografia(entrada: EntradaRadiografia): Radiografia {
  const { historico, actual, sexo, decadas, cohorts, annual, anioActual } = entrada;
  const avisos: string[] = [];

  const series: SerieNombre[] = [serieDe(historico.name, sexo, decadas, cohorts)];
  if (actual && actual.name !== historico.name) {
    series.push(serieDe(actual.name, sexo, decadas, cohorts));
  }

  const original = series[0].puntos;
  const validos = conDato(original);

  const pico = validos.length
    ? validos.reduce((mejor, p) => ((p.permil as number) > (mejor.permil as number) ? p : mejor))
    : null;

  if (validos.length === 0) {
    avisos.push("Sin serie histórica: este nombre no aparece en ninguna cohorte publicada por el INE.");
  } else if (validos.length < 4) {
    avisos.push(
      `Solo hay ${validos.length} décadas con dato, así que no se clasifica el nombre (hacen falta 4).`,
    );
  }

  const huecos = original.length - validos.length;
  if (huecos > 0 && validos.length > 0) {
    avisos.push(
      `Sin dato en ${huecos} ${huecos === 1 ? "década" : "décadas"}: el nombre no llega a la frecuencia mínima que publica el INE.`,
    );
  }
  if (decadas.includes(2020)) {
    avisos.push("La cohorte de 2020 en realidad son 2020-2024, no una década completa.");
  }

  const clasificacion = clasificar(original);

  const { bandas, aviso: avisoDistribucion } = distribuir(annual, anioActual, sexo);
  if (avisoDistribucion) avisos.push(avisoDistribucion);

  const entonces = historico.permil ?? null;
  const hoy = actual?.permil ?? null;
  const comparacion: Comparacion =
    entonces != null && hoy != null && entonces !== 0
      ? {
          entonces,
          hoy,
          diferenciaAbsoluta: redondear1(hoy - entonces),
          diferenciaPorcentual: redondear1(((hoy - entonces) / entonces) * 100),
        }
      : {
          entonces,
          hoy,
          diferenciaAbsoluta: entonces != null && hoy != null ? redondear1(hoy - entonces) : null,
          diferenciaPorcentual: null,
        };

  const unoDeCada = entonces != null && entonces > 0 ? Math.round(1000 / entonces) : null;

  let frecuenciaHoy: Radiografia["frecuenciaHoy"] = null;
  if (entonces != null && validos.length > 1) {
    const hoyMismoNombre = validos[validos.length - 1].permil as number;
    const diferencia = hoyMismoNombre - entonces;
    frecuenciaHoy = Math.abs(diferencia) < 0.02 ? "igual" : diferencia > 0 ? "más frecuente" : "menos frecuente";
  }

  return {
    series,
    pico: pico ? { decada: pico.decada, permil: pico.permil as number } : null,
    clasificacion,
    distribucion: bandas,
    comparacion,
    unoDeCada,
    frecuenciaHoy,
    avisos,
  };
}
