import { describe, expect, test } from "bun:test";
import { MAX_UPLOADS, parseTitle, pickLatestEpisode } from "./pickEpisode.js";

describe("parseTitle", () => {
  test("acepta el formato KNC SxE", () => {
    expect(parseTitle("KNC 4x46 | La Chisma")).toEqual({ season: 4, episode: 46 });
  });

  test("acepta el formato con barra que usa el canal", () => {
    expect(parseTitle("La Chisma | 4x46")).toEqual({ season: 4, episode: 46 });
  });

  test("ignora un título que no anuncia temporada y episodio", () => {
    expect(parseTitle("Viajar desnudo al pasado: ¿lo harías? ⏳")).toBeNull();
  });

  test("ignora un SxE suelto sin prefijo KNC ni barra", () => {
    expect(parseTitle("Top 4x46 momentos")).toBeNull();
  });
});

describe("pickLatestEpisode", () => {
  test("salta los uploads que no son episodio y devuelve el primero que lo es", () => {
    const uploads = [
      { id: "short1", title: "Viajar desnudo al pasado: ¿lo harías? ⏳" },
      { id: "clip1", title: "El mejor momento del podcast" },
      { id: "ep46", title: "La Chisma | 4x46" },
      { id: "ep45", title: "KNC 4x45 | Otro episodio" },
    ];

    expect(pickLatestEpisode(uploads)).toEqual({
      match: { id: "ep46", title: "La Chisma | 4x46", season: 4, episode: 46 },
      skipped: ["Viajar desnudo al pasado: ¿lo harías? ⏳", "El mejor momento del podcast"],
    });
  });

  test("mantiene el camino normal cuando el upload más reciente ya es el episodio", () => {
    const uploads = [{ id: "ep46", title: "KNC 4x46 | La Chisma" }];

    expect(pickLatestEpisode(uploads)).toEqual({
      match: { id: "ep46", title: "KNC 4x46 | La Chisma", season: 4, episode: 46 },
      skipped: [],
    });
  });

  test("no inventa episodio si ninguno de los uploads lo es", () => {
    const uploads = [{ id: "short1", title: "Un short cualquiera" }];

    expect(pickLatestEpisode(uploads)).toEqual({
      match: null,
      skipped: ["Un short cualquiera"],
    });
  });

  test("no inventa episodio si no hay uploads", () => {
    expect(pickLatestEpisode([])).toEqual({ match: null, skipped: [] });
  });
});

test("MAX_UPLOADS es el número de uploads que se piden a la API", () => {
  expect(MAX_UPLOADS).toBe(10);
});
