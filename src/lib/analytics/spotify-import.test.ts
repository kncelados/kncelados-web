import { describe, expect, test } from "bun:test";
import {
  parseCsv,
  parseEpisodeUri,
  parseSpanishDate,
  parseSpotifyCsvFiles,
  type SpotifyCsvFile,
} from "./spotify-import";

const TODAY = "2026-01-10";

const PERFORMANCE_HEADER =
  "Fecha,Escuchas y descargas,Escuchas (en Spotify),Descargas (en otros sitios),Audiencia,Audiencia (en Spotify),Audiencia (en otros sitios)";
const ENGAGEMENT_HEADER =
  "Fecha,Tiempo de consumo (horas),Media de tiempo de consumo (horas),Comentarios,Seguidores";
const SEGMENTS_HEADER = "Fecha,Total,Recurrente,Nueva";
const IMPRESSIONS_HEADER = "Fecha,Impresiones";
const GENDER_HEADER = "Género,Porcentaje";
const AGE_HEADER =
  "Edad,Porcentaje total,Porcentaje de hombres,Porcentaje de mujeres,Porcentaje de personas no binarias,Porcentaje no especificado";
const GEO_HEADER = "Ubicación,Porcentaje";
const COMPLETION_HEADER =
  "Título del episodio,Tasa de finalización (%),Fecha de publicación,URI del episodio";
const CONSUMPTION_HEADER =
  "Título del episodio,Tiempo de consumo (horas),Fecha de publicación,URI del episodio";
const EPISODE_IMPRESSIONS_HEADER =
  "Título del episodio,Impresiones totales,Inicio,Buscar,Biblioteca,Otras funciones de Spotify,Fecha de publicación,URI del episodio";
const TRENDS_HEADER =
  "Título del episodio,Fecha de publicación,Rendimiento,Escuchas y descargas";
const RETENTION_HEADER = "Semana que empieza,Tasa de retención (%)";

const csv = (header: string, rows: string, bom = false): string =>
  `${bom ? "\uFEFF" : ""}${header}\n${rows}\n`;

function dmy(iso: string): string {
  const [year, month, day] = iso.split("-");
  return `${Number(day)}/${Number(month)}/${year}`;
}

describe("CSV parsing helpers", () => {
  test("parseCsv soporta BOM, CRLF, comillas, comas y comillas escapadas", () => {
    const rows = parseCsv(
      '\uFEFF"Cabecera, con coma","Dice ""hola"""\r\n1,"dos, tres"\r\n"multilínea\na",4',
    );
    expect(rows).toEqual([
      ["Cabecera, con coma", 'Dice "hola"'],
      ["1", "dos, tres"],
      ["multilínea\na", "4"],
    ]);
  });

  test("parseSpanishDate entiende d/m/yyyy y rechaza fechas imposibles", () => {
    expect(parseSpanishDate("1/1/2026")).toBe("2026-01-01");
    expect(parseSpanishDate("28/11/2023")).toBe("2023-11-28");
    expect(parseSpanishDate("14/12/2026")).toBe("2026-12-14");
    expect(parseSpanishDate("2026-01-01")).toBe("2026-01-01");
    expect(parseSpanishDate("31/2/2026")).toBeNull();
    expect(parseSpanishDate("")).toBeNull();
    expect(parseSpanishDate("hola")).toBeNull();
  });

  test("parseEpisodeUri extrae solo el id de spotify:episode:<id>", () => {
    expect(parseEpisodeUri("spotify:episode:4Hq2xB7rCIMA119my2FIEA")).toBe(
      "4Hq2xB7rCIMA119my2FIEA",
    );
    expect(parseEpisodeUri("https://open.spotify.com/episode/abc")).toBeNull();
    expect(parseEpisodeUri("")).toBeNull();
  });
});

describe("rendimiento y engagement diarios", () => {
  test("escuchas diarias, audiencia y seguidores acumulados desde la primera fecha", () => {
    const performance = csv(
      PERFORMANCE_HEADER,
      [
        "28/11/2023,8,7,1,6,5,1",
        "29/11/2023,16,16,0,7,7,0",
        "30/11/2023,7,7,0,6,6,0",
      ].join("\n"),
      true,
    ).replace(/\n/g, "\r\n");
    const engagement = csv(
      ENGAGEMENT_HEADER,
      [
        "28/11/2023,1.17,0.23399999999999999,1,9",
        "29/11/2023,1.9,0.2714285714285714,0,14",
        "30/11/2023,2,0.3333333333333334,0,16",
      ].join("\n"),
    );

    const result = parseSpotifyCsvFiles(
      [
        { name: "Performance.csv", text: performance },
        { name: "Engagement.csv", text: engagement },
      ],
      { today: "2023-12-10" },
    );

    expect(result.daily.map((row) => row.day)).toEqual([
      "2023-11-28",
      "2023-11-29",
      "2023-11-30",
    ]);
    expect(result.daily.map((row) => row.views)).toEqual([7, 16, 7]);
    expect(result.daily.map((row) => row.followers)).toEqual([9, 14, 16]);
    expect(result.daily.map((row) => row.posts)).toEqual([0, 0, 0]);
    expect(result.daily.every((row) => row.platform === "spotify")).toBe(true);
    expect(result.daily.every((row) => row.reach === null)).toBe(true);
    expect(result.daily[0].extras).toEqual({
      listeners: 6,
      impressions: null,
      consumptionHours: 1.17,
    });
    expect(result.daily[1].extras.listeners).toBe(7);
    expect(result.daily[1].extras.consumptionHours).toBe(1.9);
    expect(result.files).toEqual([
      { name: "Performance.csv", kind: "performance", rows: 3 },
      { name: "Engagement.csv", kind: "engagement", rows: 3 },
    ]);
  });

  test("si falta la columna de escuchas en Spotify usa Escuchas y descargas; sin ninguna queda null", () => {
    const fallback = parseSpotifyCsvFiles([
      {
        name: "performance-sin-spotify.csv",
        text: csv(
          "Fecha,Escuchas y descargas,Audiencia",
          "1/1/2026,100,50",
        ),
      },
    ]);
    expect(fallback.daily[0].day).toBe("2026-01-01");
    expect(fallback.daily[0].views).toBe(100);
    expect(fallback.daily[0].extras.listeners).toBe(50);
    expect(fallback.daily[0].followers).toBeNull();

    const noPlays = parseSpotifyCsvFiles([
      {
        name: "performance-solo-audiencia.csv",
        text: csv("Fecha,Audiencia", "1/1/2026,50"),
      },
    ]);
    expect(noPlays.daily[0].views).toBeNull();
    expect(noPlays.daily[0].extras.listeners).toBe(50);
  });

  test("audiencia diaria, impresiones y horas de consumo se mapean a extras diarios", () => {
    const result = parseSpotifyCsvFiles([
      {
        name: "DailyImpressions.csv",
        text: csv(IMPRESSIONS_HEADER, "16/9/2026,9909\n17/9/2026,8091", true),
      },
      {
        name: "Performance.csv",
        text: csv(
          PERFORMANCE_HEADER,
          "16/9/2026,10,5,5,8,4,4",
        ),
      },
      {
        name: "Engagement.csv",
        text: csv(ENGAGEMENT_HEADER, "16/9/2026,3.5,0.1,0,2"),
      },
    ]);
    expect(result.daily).toHaveLength(2);
    expect(result.daily[0]).toMatchObject({
      day: "2026-09-16",
      views: 5,
      followers: 2,
      extras: { listeners: 8, impressions: 9909, consumptionHours: 3.5 },
    });
    expect(result.daily[1]).toMatchObject({
      day: "2026-09-17",
      views: null,
      followers: 2,
      extras: { listeners: null, impressions: 8091, consumptionHours: null },
    });
  });
});

describe("ventanas de periodo (7/30/90 y anteriores)", () => {
  function dailyRows(startIso: string, count: number, audience: number, hours: number): {
    performance: string;
    engagement: string;
  } {
    const perfRows: string[] = [];
    const engRows: string[] = [];
    const start = Date.parse(`${startIso}T00:00:00.000Z`);
    for (let index = 0; index < count; index += 1) {
      const iso = new Date(start + index * 86_400_000).toISOString().slice(0, 10);
      perfRows.push(`${dmy(iso)},${audience},${audience},0,${audience},${audience},0`);
      engRows.push(`${dmy(iso)},${hours},0.1,0,1`);
    }
    return {
      performance: csv(PERFORMANCE_HEADER, perfRows.join("\n")),
      engagement: csv(ENGAGEMENT_HEADER, engRows.join("\n")),
    };
  }

  test("oyentes es media diaria (nunca suma), retención media semanal y tendencia vs ventana anterior", () => {
    const previous = dailyRows("2025-12-28", 7, 10, 1);
    const current = dailyRows("2026-01-04", 7, 20, 2);
    const performanceText =
      PERFORMANCE_HEADER +
      "\n" +
      previous.performance.split("\n").slice(1).join("\n").trimEnd() +
      "\n" +
      current.performance.split("\n").slice(1).join("\n").trimEnd() +
      "\n";
    const engagementText =
      ENGAGEMENT_HEADER +
      "\n" +
      previous.engagement.split("\n").slice(1).join("\n").trimEnd() +
      "\n" +
      current.engagement.split("\n").slice(1).join("\n").trimEnd() +
      "\n";
    const retention = csv(
      RETENTION_HEADER,
      "25/12/2025,30\n1/1/2026,50\n8/1/2026,40",
    );

    const result = parseSpotifyCsvFiles(
      [
        { name: "Performance.csv", text: performanceText },
        { name: "Engagement.csv", text: engagementText },
        { name: "Retention.csv", text: retention },
      ],
      { today: TODAY },
    );

    expect(result.periodWindows).toHaveLength(6);
    const current7 = result.periodWindows.find(
      (row) => row.fromDate === "2026-01-04" && row.toDate === "2026-01-10",
    );
    const previous7 = result.periodWindows.find(
      (row) => row.fromDate === "2025-12-28" && row.toDate === "2026-01-03",
    );
    const current30 = result.periodWindows.find(
      (row) => row.fromDate === "2025-12-12" && row.toDate === "2026-01-10",
    );
    expect(current7).toBeDefined();
    expect(previous7).toBeDefined();
    expect(current30).toBeDefined();

    // Media de audiencia diaria: 20 (no la suma de 140).
    expect(current7?.extras.listeners).toBe(20);
    expect(previous7?.extras.listeners).toBe(10);
    // Horas: suma de los días del CSV.
    expect(current7?.extras.consumptionHours).toBe(14);
    expect(previous7?.extras.consumptionHours).toBe(7);
    // Retención: media de las semanas cuya fecha de inicio cae en la ventana.
    expect(current7?.extras.retention).toBe(40);
    expect(previous7?.extras.retention).toBe(50);
    expect(current30?.extras.retention).toBe(40);
    // Tendencia de audiencia frente a la ventana anterior.
    expect(current7?.extras.audienceTrend).toBe(100);
    expect(previous7?.extras.audienceTrend).toBeNull();

    for (const row of result.periodWindows) {
      expect(row.platform).toBe("spotify");
      expect(row.extras.views).toBeUndefined();
      expect(row.extras.plays).toBeUndefined();
      expect(row.extras.reach).toBeUndefined();
    }
  });

  test("sin semanas de retención en la ventana queda null", () => {
    const result = parseSpotifyCsvFiles(
      [
        {
          name: "Performance.csv",
          text: csv(PERFORMANCE_HEADER, "4/1/2026,1,1,0,15,15,0"),
        },
      ],
      { today: TODAY },
    );
    const current7 = result.periodWindows.find(
      (row) => row.fromDate === "2026-01-04",
    );
    expect(current7?.extras.retention).toBeNull();
    expect(current7?.extras.listeners).toBe(15);
    expect(current7?.extras.consumptionHours).toBeNull();
    expect(current7?.extras.audienceTrend).toBeNull();
  });
});

describe("demografía", () => {
  test("género traduce las etiquetas de Spotify y conserva el porcentaje", () => {
    const result = parseSpotifyCsvFiles([
      {
        name: "Gender.csv",
        text:
          "\uFEFF" +
          csv(
            GENDER_HEADER,
            [
              "Masculino,79.98951677784383",
              "Femenino,15.688826460477879",
              "No binario,1.6156164378423692",
              "Sin especificar,2.706040323835922",
            ].join("\n"),
          ),
      },
    ]);
    const gender = result.demographics.filter((row) => row.kind === "gender");
    expect(gender.map((row) => row.label)).toEqual([
      "Hombres",
      "Mujeres",
      "No binario",
      "Sin especificar",
    ]);
    expect(gender[0].share).toBeCloseTo(0.7998951677784383, 12);
    expect(gender[1].share).toBeCloseTo(0.15688826460477879, 12);
    expect(result.demographics.every((row) => row.platform === "spotify")).toBe(
      true,
    );
  });

  test("edad usa Porcentaje total y ubicación traduce Spain a España", () => {
    const result = parseSpotifyCsvFiles([
      {
        name: "Age.csv",
        text:
          "\uFEFF" +
          csv(
            AGE_HEADER,
            [
              "0-17,1.5722957881451447,1.039414289813271,0.18612876547400478,0.019972507327941067,0.3267802255299278",
              "18-22,6.4723113535733905,4.511254929833675,1.5843918137099542,0.18031517179169332,0.19634943823806852",
            ].join("\n"),
          ),
      },
      {
        name: "Geo.csv",
        text:
          "\uFEFF" +
          csv(
            GEO_HEADER,
            [
              "Spain,89.14807381251421",
              "Mexico,2.009711188747986",
              "Argentina,1.3701938809537908",
              "United States,0.8191088519542364",
              "Brazil,0.06404522746184556",
              "Romania,0.5974438007024717",
            ].join("\n"),
          ),
      },
    ]);

    const ages = result.demographics.filter((row) => row.kind === "age");
    expect(ages).toHaveLength(2);
    expect(ages[0]).toEqual({
      platform: "spotify",
      kind: "age",
      label: "0-17",
      share: 1.5722957881451447 / 100,
    });
    expect(ages[1].label).toBe("18-22");

    const countries = result.demographics.filter((row) => row.kind === "country");
    const byLabel = new Map(countries.map((row) => [row.label, row.share]));
    expect(byLabel.get("España")).toBeCloseTo(0.8914807381251421, 12);
    expect(byLabel.get("México")).toBeCloseTo(0.02009711188747986, 12);
    expect(byLabel.get("Argentina")).toBeCloseTo(0.013701938809537908, 12);
    expect(byLabel.get("Estados Unidos")).toBeCloseTo(
      0.008191088519542364,
      12,
    );
    expect(byLabel.get("Brasil")).toBeCloseTo(0.0006404522746184556, 12);
    // Etiquetas no incluidas en el mapa se conservan tal cual.
    expect(byLabel.get("Romania")).toBeCloseTo(0.005974438007024717, 12);
    expect(result.demographics.some((row) => row.kind === "city")).toBe(false);
  });
});

describe("episodios y publicaciones", () => {
  test("fusiona episodios por id de URI, deduplica y respeta títulos con comas", () => {
    const completion = csv(
      COMPLETION_HEADER,
      [
        "Leche Paterna | KNC 4x41,54,12/10/2026,spotify:episode:4Hq2xB7rCIMA119my2FIEA",
        '"Piedra, papel y cáncer | KNC 4x42",56.99999999999999,19/10/2026,spotify:episode:2ICdBD5VmEbrt49goHVQOP',
      ].join("\n"),
    );
    const consumption = csv(
      CONSUMPTION_HEADER,
      [
        "Leche Paterna | KNC 4x41,7374.27,12/10/2026,spotify:episode:4Hq2xB7rCIMA119my2FIEA",
        "KNC 1x01 - Chopped en los sobacos.,7374.27,28/11/2023,spotify:episode:1EGdkMfzlUR7oME7ukqW2C",
      ].join("\n"),
    );
    const impressions = csv(
      EPISODE_IMPRESSIONS_HEADER,
      "Leche Paterna | KNC 4x41,30950,27953,1231,1758,8,12/10/2026,spotify:episode:4Hq2xB7rCIMA119my2FIEA",
    );

    const result = parseSpotifyCsvFiles(
      [
        { name: "completion.csv", text: completion },
        { name: "consumption.csv", text: consumption },
        { name: "impressions.csv", text: impressions },
      ],
      { today: TODAY },
    );

    expect(result.posts).toHaveLength(3);
    const byId = new Map(result.posts.map((post) => [post.postId, post]));

    expect(byId.get("4Hq2xB7rCIMA119my2FIEA")).toEqual({
      platform: "spotify",
      postId: "4Hq2xB7rCIMA119my2FIEA",
      type: "episode",
      title: "Leche Paterna | KNC 4x41",
      publishedAt: "2026-10-12",
      thumbnailUrl: null,
      url: "https://open.spotify.com/episode/4Hq2xB7rCIMA119my2FIEA",
      views: null,
      likes: null,
      comments: null,
      shares: null,
      engagementRate: null,
    });
    expect(byId.get("2ICdBD5VmEbrt49goHVQOP")?.title).toBe(
      "Piedra, papel y cáncer | KNC 4x42",
    );
    expect(byId.get("2ICdBD5VmEbrt49goHVQOP")?.publishedAt).toBe("2026-10-19");
    expect(byId.get("1EGdkMfzlUR7oME7ukqW2C")?.publishedAt).toBe("2023-11-28");

    const postsByDate = new Map(result.daily.map((row) => [row.day, row.posts]));
    expect(postsByDate.get("2026-10-12")).toBe(1);
    expect(postsByDate.get("2026-10-19")).toBe(1);
    expect(postsByDate.get("2023-11-28")).toBe(1);
    expect(result.daily.find((row) => row.day === "2026-10-12")?.views).toBeNull();
  });
});

describe("detección de ficheros y omisiones", () => {
  test("reconoce los 13 CSV reales por columnas, omite aplicaciones y desconocidos con motivo", () => {
    const files: SpotifyCsvFile[] = [
      {
        name: "Kncelados_Performance_cualquier-rango.csv",
        text: csv(PERFORMANCE_HEADER, "1/1/2026,8,7,1,6,5,1"),
      },
      {
        name: "Kncelados_Engagement_2026.csv",
        text: csv(ENGAGEMENT_HEADER, "1/1/2026,1.17,0.23,1,9"),
      },
      {
        name: "Kncelados_AudienceSegments_1-1-2026--15-12-2026.csv",
        text: csv(SEGMENTS_HEADER, "1/1/2026,345,326,19"),
      },
      {
        name: "Kncelados_DailyImpressions_2026.csv",
        text: csv(IMPRESSIONS_HEADER, "16/9/2026,9909"),
      },
      {
        name: "Kncelados_Gender.csv",
        text: csv(GENDER_HEADER, "Masculino,79.98951677784383"),
      },
      {
        name: "Kncelados_AgeByGender.csv",
        text: csv(AGE_HEADER, "0-17,1.5722957881451447,1,1,0,0"),
      },
      {
        name: "Kncelados_GeoLocationAllPlatforms.csv",
        text: csv(GEO_HEADER, "Spain,89.14807381251421"),
      },
      {
        name: "Kncelados_EpisodeCompletionRates.csv",
        text: csv(
          COMPLETION_HEADER,
          "Leche Paterna | KNC 4x41,54,12/10/2026,spotify:episode:4Hq2xB7rCIMA119my2FIEA",
        ),
      },
      {
        name: "Kncelados_TopEpisodesByConsumptionTime.csv",
        text: csv(
          CONSUMPTION_HEADER,
          "Leche Paterna | KNC 4x41,7374.27,12/10/2026,spotify:episode:4Hq2xB7rCIMA119my2FIEA",
        ),
      },
      {
        name: "Kncelados_TopEpisodesByImpressions.csv",
        text: csv(
          EPISODE_IMPRESSIONS_HEADER,
          "Leche Paterna | KNC 4x41,30950,27953,1231,1758,8,12/10/2026,spotify:episode:4Hq2xB7rCIMA119my2FIEA",
        ),
      },
      {
        name: "Kncelados_TrendsChart_PlaysAndDownloads_First7Days.csv",
        text: csv(
          TRENDS_HEADER,
          '"Farlopa no, que me duermo | KNC 4x50",14/12/2026,2%\u00A0por debajo de lo normal,1566',
        ),
      },
      {
        name: "Kncelados_WeekOverWeekRetention.csv",
        text: csv(RETENTION_HEADER, "1/1/2026,49.349806"),
      },
      {
        name: "Kncelados_Apps.csv",
        text: csv("Aplicación,Porcentaje", "Spotify,83.3992963424352"),
      },
      {
        name: "notas.txt",
        text: csv("Foo,Bar", "1,2"),
      },
      {
        name: "binario.csv",
        text: "PK\u0000\u0003basura",
      },
    ];

    const result = parseSpotifyCsvFiles(files, { today: TODAY });
    const byName = new Map(result.files.map((file) => [file.name, file]));

    expect(byName.get(files[0].name)?.kind).toBe("performance");
    expect(byName.get(files[1].name)?.kind).toBe("engagement");
    expect(byName.get(files[2].name)?.kind).toBe("audienceSegments");
    expect(byName.get(files[2].name)?.rows).toBe(1);
    expect(byName.get(files[3].name)?.kind).toBe("dailyImpressions");
    expect(byName.get(files[4].name)?.kind).toBe("gender");
    expect(byName.get(files[5].name)?.kind).toBe("ageByGender");
    expect(byName.get(files[6].name)?.kind).toBe("geoLocation");
    expect(byName.get(files[7].name)?.kind).toBe("episodeCompletionRates");
    expect(byName.get(files[8].name)?.kind).toBe("topEpisodesConsumption");
    expect(byName.get(files[9].name)?.kind).toBe("topEpisodesImpressions");
    expect(byName.get(files[10].name)?.kind).toBe("trendsFirst7Days");
    expect(byName.get(files[10].name)?.rows).toBe(1);
    expect(byName.get(files[11].name)?.kind).toBe("weekOverWeekRetention");

    const apps = byName.get(files[12].name);
    expect(apps?.kind).toBe("apps");
    expect(apps?.rows).toBe(0);
    expect(apps?.error).toContain("fuera de alcance");

    const unknown = byName.get(files[13].name);
    expect(unknown?.kind).toBe("unknown");
    expect(unknown?.rows).toBe(0);
    expect(unknown?.error).toBeTruthy();

    const binary = byName.get(files[14].name);
    expect(binary?.kind).toBe("unknown");
    expect(binary?.rows).toBe(0);
    expect(binary?.error).toContain("binario");

    expect(
      result.files.filter((file) => !file.error),
    ).toHaveLength(12);
    expect(result.statusMessage).toContain(
      "Importado desde CSV de Spotify for Creators (12 ficheros) — 2026-01-10",
    );
    expect(result.statusMessage).toContain("total acumulado diario");
    expect(result.statusMessage).toContain("media de audiencia diaria");
  });

  test("un único fichero desconocido no inventa filas ni datos", () => {
    const result = parseSpotifyCsvFiles(
      [{ name: "otro.csv", text: csv("ColumnaA,ColumnaB", "1,2") }],
      { today: TODAY },
    );
    expect(result.daily).toEqual([]);
    expect(result.posts).toEqual([]);
    expect(result.demographics).toEqual([]);
    expect(result.files[0].kind).toBe("unknown");
    expect(result.files[0].error).toBeTruthy();
    expect(result.periodWindows).toHaveLength(6);
  });

  test("un fichero vacío se omite con motivo", () => {
    const result = parseSpotifyCsvFiles([{ name: "vacio.csv", text: " \n" }], {
      today: TODAY,
    });
    expect(result.files[0]).toMatchObject({
      name: "vacio.csv",
      kind: "unknown",
      rows: 0,
    });
    expect(result.files[0].error).toContain("vacío");
  });
});

test("acepta las cabeceras nuevas de Spotify (Reproducciones, Código URI, Semana que comienza)", () => {
  const perf = csv(
    "Fecha,Reproducciones y descargas,Reproducciones (en Spotify),Descargas (en cualquier otra plataforma),Audiencia,Audiencia (en Spotify),Audiencia (en cualquier otra plataforma)",
    "16/12/2026,120,100,20,55,50,5",
  );
  const episodes = csv(
    "Título del episodio,Tasa de finalización (%),Fecha de publicación,Código URI del episodio",
    "Episodio X,50,10/12/2026,spotify:episode:ABC123",
  );
  const retention = csv("Semana que comienza,Tasa de retención (%)", "1/12/2026,44.5");
  const result = parseSpotifyCsvFiles(
    [
      { name: "a.csv", text: perf },
      { name: "b.csv", text: episodes },
      { name: "c.csv", text: retention },
    ],
    { today: "2026-12-16" },
  );
  expect(result.files.every((f) => !f.error)).toBe(true);
  expect(result.daily.at(-1)?.views).toBe(100);
  expect(result.posts[0]?.postId).toBe("ABC123");
});

test("dos exportaciones del mismo tipo: se usa la más reciente y se omite la antigua", () => {
  const oldAge = csv("Edad,Porcentaje total", "18-24,50\n25-34,50");
  const newAge = csv("Edad,Porcentaje total", "18-22,40\n23-27,60");
  const result = parseSpotifyCsvFiles(
    [
      { name: "AgeByGender_desde siempre.csv", text: oldAge, mtimeMs: 1000 },
      { name: "AgeByGender_17-11-2026--16-12-2026.csv", text: newAge, mtimeMs: 2000 },
    ],
    { today: "2026-12-16" },
  );
  const ages = result.demographics.filter((d) => d.kind === "age").map((d) => d.label);
  expect(ages.sort()).toEqual(["18-22", "23-27"]);
  const skipped = result.files.find((f) => f.name.includes("desde siempre"));
  expect(skipped?.error).toContain("antiguo");
});
