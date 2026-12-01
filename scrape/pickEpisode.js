// Cómo nombra el canal sus episodios en YouTube. Se aceptan las dos formas en uso:
//   "KNC 4x46 | La Chisma"   -> temporada 4, episodio 46
//   "La Chisma | 4x46"       -> temporada 4, episodio 46
// El SxE tiene que venir anunciado por `KNC` o por el separador `|`; un "4x46" suelto
// dentro de un título cualquiera no convierte ese video en episodio.
const TITLE_RE = /(?:KNC\s+|\|\s*)(\d+)x(\d+)/;

/** Número de uploads que se piden a la API cuando se busca el último episodio. */
export const MAX_UPLOADS = 10;

/**
 * Extrae temporada y episodio del título de un video.
 * @param {string} title
 * @returns {{ season: number, episode: number } | null}
 */
export function parseTitle(title) {
  const match = title.match(TITLE_RE);
  if (!match) return null;
  return { season: Number(match[1]), episode: Number(match[2]) };
}

/**
 * Devuelve el upload más reciente que es un episodio, ignorando shorts, clips y anuncios
 * publicados después. La lista llega del más nuevo al más antiguo.
 * @param {{ id: string, title: string }[]} uploads
 * @returns {{ match: { id: string, title: string, season: number, episode: number } | null, skipped: string[] }}
 */
export function pickLatestEpisode(uploads) {
  const skipped = [];

  for (const upload of uploads) {
    const parsed = parseTitle(upload.title);
    if (parsed) return { match: { ...upload, ...parsed }, skipped };
    skipped.push(upload.title);
  }

  return { match: null, skipped };
}
