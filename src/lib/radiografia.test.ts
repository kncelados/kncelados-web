import { describe, expect, test } from "bun:test";
import type { Actual, Cohort, Historico } from "@/lib/nombres";
import { calcularRadiografia, type EntradaRadiografia } from "@/lib/radiografia";

const DECADAS = [1920, 1930, 1940, 1950, 1960, 1970, 1980, 1990, 2000, 2010, 2020];

const historico = (extra: Partial<Historico> = {}): Historico => ({
  name: "ROBERT",
  sex: "M",
  tier: "cohort",
  rank: 251,
  count: 1365,
  permil: 0.413,
  decade: 1980,
  year: 1988,
  total: null,
  ...extra,
});

const actual = (extra: Partial<Actual> = {}): Actual => ({
  tier: "cohort",
  year: null,
  rank: 251,
  name: "YOUNES",
  count: 473,
  permil: 0.538,
  decade: 2020,
  ...extra,
});

/** Cohorte con un único nombre conocido y relleno detrás, para respetar los puestos. */
const cohorte = (nombre: string, permil: number | null, personas = 1000): Cohort => ({
  nombres: [
    [nombre, personas, permil],
    ["RELLENO", 999, 1],
  ],
});

const conSeries = (series: Record<number, number | null>, nombre = "ROBERT"): EntradaRadiografia["cohorts"] =>
  Object.fromEntries(
    Object.entries(series).map(([decada, permil]) => [`${decada}-M`, cohorte(nombre, permil)]),
  );

const annualConTotal = (total: number): EntradaRadiografia["annual"] => {
  const nombres: [string, number][] = [];
  for (let i = 0; i < 100; i += 1) {
    if (i < 10) nombres.push([`T${i + 1}`, 10]);
    else if (i < 50) nombres.push([`N${i + 1}`, 5]);
    else nombres.push([`N${i + 1}`, 2]);
  }
  return { "2025": { M: { total, nombres } } };
};

const entrada = (extra: Partial<EntradaRadiografia> = {}): EntradaRadiografia => ({
  historico: historico(),
  actual: actual(),
  sexo: "M",
  decadas: DECADAS,
  cohorts: conSeries({ 1930: 0.185, 1960: 0.238, 1980: 0.413, 1990: 0.406, 2000: 0.3, 2020: 0.197 }),
  annual: annualConTotal(1000),
  anioActual: 2025,
  ...extra,
});

describe("serie por décadas", () => {
  test("los huecos quedan en null y no se inventan puntos", () => {
    const { series } = calcularRadiografia(entrada());
    const original = series[0];

    expect(original.puntos).toHaveLength(DECADAS.length);
    expect(original.puntos.map((p) => p.decada)).toEqual(DECADAS);
    // 1920 no está en las cohortes, 1940 sí existe pero sin el nombre
    expect(original.puntos[0]).toEqual({ decada: 1920, permil: null, puesto: null, personas: null });
    expect(original.puntos.find((p) => p.decada === 1980)?.permil).toBe(0.413);
    expect(original.puntos.find((p) => p.decada === 1980)?.puesto).toBe(1);
  });

  test("incluye la serie del equivalente actual cuando el nombre cambia", () => {
    const { series } = calcularRadiografia(
      entrada({
        cohorts: {
          "1980-M": cohorte("ROBERT", 0.413),
          "2020-M": cohorte("YOUNES", 0.538),
        },
      }),
    );
    expect(series).toHaveLength(2);
    expect(series[1].nombre).toBe("YOUNES");
    expect(series[1].puntos.find((p) => p.decada === 2020)?.permil).toBe(0.538);
  });
});

describe("pico y clasificación", () => {
  test("el pico es la década de mayor peso", () => {
    const { pico } = calcularRadiografia(entrada());
    expect(pico).toEqual({ decada: 1980, permil: 0.413 });
  });

  test("emergente cuando el pico es la última década con dato", () => {
    const { clasificacion } = calcularRadiografia(
      entrada({ cohorts: conSeries({ 1960: 0.03, 1980: 0.29, 2000: 0.37, 2020: 0.54 }) }),
    );
    expect(clasificacion).toBe("emergente");
  });

  test("en declive cuando el último valor es menos de la mitad del pico", () => {
    const { clasificacion } = calcularRadiografia(
      entrada({ cohorts: conSeries({ 1930: 2.1, 1950: 3.4, 1970: 2.9, 1990: 1.2, 2010: 1.1 }) }),
    );
    expect(clasificacion).toBe("en declive");
  });

  test("generacional cuando la ratio pico/mínimo es alta sin pico final", () => {
    const { clasificacion } = calcularRadiografia(
      entrada({ cohorts: conSeries({ 1930: 0.5, 1960: 2, 1980: 1.5, 2010: 1.3 }) }),
    );
    expect(clasificacion).toBe("generacional");
  });

  test("clásico cuando aparece en muchas décadas con ratio contenida", () => {
    const { clasificacion } = calcularRadiografia(
      entrada({
        cohorts: conSeries({
          1930: 1, 1940: 1.1, 1950: 1.05, 1960: 1.2, 1970: 1.1, 1980: 1, 1990: 0.95, 2000: 0.9,
        }),
      }),
    );
    expect(clasificacion).toBe("clásico");
  });

  test("sin clasificación con menos de cuatro décadas, y avisa", () => {
    const resultado = calcularRadiografia(entrada({ cohorts: conSeries({ 1970: 0.3, 1980: 0.4, 2020: 0.2 }) }));
    expect(resultado.clasificacion).toBeNull();
    expect(resultado.avisos.some((a) => a.includes("4"))).toBe(true);
  });
});

describe("distribución por bandas", () => {
  test("calcula las cuatro bandas sobre el total y usa el resto real", () => {
    const { distribucion } = calcularRadiografia(entrada({ annual: annualConTotal(1000) }));
    expect(distribucion).not.toBeNull();
    const bandas = distribucion ?? [];
    expect(bandas.map((b) => b.etiqueta)).toEqual(["Top 10", "11 – 50", "51 – 100", "Resto"]);
    expect(bandas.map((b) => b.nacimientos)).toEqual([100, 200, 100, 600]);
    expect(bandas.map((b) => b.porcentaje)).toEqual([10, 20, 10, 60]);
    expect(bandas.reduce((t, b) => t + b.porcentaje, 0)).toBeCloseTo(100, 1);
  });

  test("sin total no hay distribución y se avisa", () => {
    const resultado = calcularRadiografia(entrada({ annual: {} }));
    expect(resultado.distribucion).toBeNull();
    expect(resultado.avisos.some((a) => a.includes("distribución"))).toBe(true);
  });
});

describe("comparación, uno de cada N y frecuencia", () => {
  test("diferencia absoluta y porcentual entre el histórico y el equivalente", () => {
    const { comparacion } = calcularRadiografia(entrada());
    expect(comparacion?.entonces).toBe(0.413);
    expect(comparacion?.hoy).toBe(0.538);
    expect(comparacion?.diferenciaAbsoluta).toBe(0.1);
    expect(comparacion?.diferenciaPorcentual).toBe(30.3);
  });

  test("sin equivalente la comparación queda a null sin romper", () => {
    const { comparacion } = calcularRadiografia(entrada({ actual: null }));
    expect(comparacion?.entonces).toBe(0.413);
    expect(comparacion?.hoy).toBeNull();
    expect(comparacion?.diferenciaPorcentual).toBeNull();
  });

  test("uno de cada N sale del peso por mil", () => {
    const { unoDeCada } = calcularRadiografia(entrada());
    expect(unoDeCada).toBe(2421);
  });

  test("frecuencia de hoy en sus tres estados", () => {
    const menos = calcularRadiografia(entrada({ cohorts: conSeries({ 1980: 0.413, 1990: 0.4, 2000: 0.3, 2020: 0.197 }) }));
    expect(menos.frecuenciaHoy).toBe("menos frecuente");

    const igual = calcularRadiografia(entrada({ cohorts: conSeries({ 1980: 0.413, 1990: 0.4, 2000: 0.3, 2020: 0.41 }) }));
    expect(igual.frecuenciaHoy).toBe("igual");

    const mas = calcularRadiografia(entrada({ cohorts: conSeries({ 1980: 0.2, 1990: 0.3, 2000: 0.4, 2020: 0.5 }) }));
    expect(mas.frecuenciaHoy).toBe("más frecuente");
  });
});
