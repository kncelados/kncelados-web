# analytics-agencia — data layer API (T1)

Handoff for the UI worker. Everything below is pure/read-only; existing exports keep working unless noted.

## Shared platform filter (`src/lib/analytics/types.ts`)

- `type PlatformFilter = PlatformId | "all"`.
- `resolvePlatformFilter(params: URLSearchParams): PlatformFilter` — reads `platform`; valid `PlatformId` or `all`; empty/unknown/absent falls back to `all` (never throws).
- `getDashboardView(searchParams)` (in `index.ts`) now resolves the filter and passes it to `buildDashboardView`.
- `buildDashboardView(dataset, period, platformFilter?: PlatformFilter = "all")` — third arg optional, defaults to `all`.
- `DashboardView.platformFilter: PlatformFilter` — the validated active filter.
- Effects when filter is a single platform: `view.summary` cards and `view.platforms` rows are computed only over that platform; `view.charts` aggregate datasets are computed only over that platform (per-platform datasets for ALL platforms still stay in `datasets`, so the chart selector can pick). `view.details` keeps every platform (detail routes unchanged).

## Summary cards (`types.ts` + `metrics.ts`)

`SummaryCardView`:
- `id: "followers" | "newFollowers" | "views" | "podcastPlays" | "posts"`.
- New `tier: "primary" | "secondary"`. Order returned by `buildSummary`:
  1. `followers` — label `Comunidad` (primary). Note: `"Suma de seguidores y suscriptores de las plataformas con datos. No equivale a personas únicas."`
  2. `newFollowers` — label `Crecimiento neto` (primary).
  3. `views` — label `Vistas de vídeo` (primary, compact). Video platforms only (Instagram, TikTok, YouTube, Facebook); never Spotify.
  4. `podcastPlays` — label `Escuchas del podcast` (primary, compact, accent `#1DB954`). Spotify plays only, own card; `views.secondary` is no longer emitted.
  5. `posts` — label `Publicaciones` (secondary; value kept).
- `MetricValue.variationReason?: string`: set when `variationPct` is `null` specifically because current/previous platform coverage differs (`COVERAGE_VARIATION_NOTE`, exported from `metrics.ts`). The same reason is appended to `value.note`. Render "Sin comparativa" plus this reason.
- Coverage comparison rule: for each metric, the coverage set is the platforms (within the active filter) that have a non-null value for that metric in the period (or previous window); different sets => `variationPct === null`. Single-platform Spotify/video availability follows the filter (`unavailableReason` set when excluded).

## Coverage-aware chart series (`types.ts` + `metrics.ts`)

`ChartSeries` and `ChartDataset` (new exported interface replacing the inline dataset shape):
- `ChartSeries.labels: IsoDate[]`; `datasets: ChartDataset[]` (index 0 is still the aggregate `id: "all"`, followed by one per platform, unchanged).
- Aggregate metadata (mirrored on the aggregate dataset and on the series):
  - `basePlatforms?: PlatformId[]` — platforms forming the comparable base.
  - `incomplete?: boolean[]` — per-day aligned with `labels`; `true` when that day is a gap (or no comparable base).
- `ChartDataset.data: (number | null)[]` — `null` is a gap; NEVER coerce to 0.
- Base-set rule: candidate platforms (all for followers; video platforms only for views) with at least one valid point in the current period AND at least one valid point in the previous window (if none qualify, fallback: at least one current-period point). On a day the aggregate emits the sum ONLY when every base platform has a value that day; otherwise `null` + `incomplete[i] = true`.
- Per-platform datasets are unchanged.
- With a single-platform filter the aggregate label becomes that platform's name and its base is `[platform]` (or `[]` when the filtered platform has no candidacy, e.g. Spotify on views / a non-video filter).

## Content builders (`src/lib/analytics/content.ts`, new)

Both honour `platformFilter: PlatformFilter = "all"`.

### Clips
- `ACCUMULATED_VIEWS_LABEL = "Vistas acumuladas"`.
- `clipMetricLabel(clips: readonly PostRecord[]): string` — returns `"Vistas acumuladas"` today; switches to `"Vistas primeros N días"` only if every clip carries a uniform positive integer `viewsWindowDays` (future field).
- `median(values: readonly number[]): number | null`.
- `buildClipsView(posts: readonly PostRecord[], platformFilter?: PlatformFilter): ClipsView`.
  - Only `type: "reel" | "short"` (never episodes/videos/posts).
  - `ClipStatView`: `{ platform, format: "reel"|"short", medianViews: number|null, n: number, metricLabel: string }` — one per non-empty platform+format, `n` = pieces in the sample, `medianViews` = median of non-null accumulated views.
  - `ClipItemView`: `{ id, platform, type: ClipFormat, title, date, thumbnail, url, views, likes, comments, shares, engagementRate }` (nullable fields stay `null` when the source does not give them; no engagement ranking).
  - `ClipsView`: `{ platformFilter, metricLabel, stats, featured, rest, total }`. `featured` = up to 3 clips with views ordered by views desc; `rest` = remaining clips (views desc, nulls last). `url` is `null` when absent.

### Episodes
- `parseChapterKey(title: string): string | null` — recognises `2x25`-style and `T1E05`/`T01E05`-style titles; canonical key like `"2x25"`.
- `buildEpisodesView(posts: readonly PostRecord[], platformFilter?: PlatformFilter): EpisodesView`.
  - Only `type: "episode"` (`platform: "youtube"` and `platform: "spotify"`; spaced lists always returned separately).
  - `EpisodeItemView`: like `ClipItemView` plus `type: "episode"` and `chapterKey: string | null`.
  - `EpisodePairView`: `{ chapterKey, youtube: EpisodeItemView, spotify: EpisodeItemView }`.
  - `EpisodesView`: `{ platformFilter, youtube, spotify, pairs, unpairedYoutube, unpairedSpotify, pairingPossible: boolean, pairing }`.
  - `pairing: EpisodePairingState = { possible, complete, pairedCount, unpairedYoutubeCount, unpairedSpotifyCount, reason: string|null }`.
  - A pair exists ONLY when both sides have exactly one episode with the same non-null normalised chapter key. Duplicate/ambiguous keys or differing keys are never force-paired; use separate lists/columns. `pairingPossible` / `pairing.possible` = at least one reliable pair; `pairing.complete` = every episode on both sides paired; `pairing.reason` explains when false.

## Demographics metadata + audience state

- `PlatformDemographics` (`types.ts`) new optional fields, all `null` today because sources expose no such metadata:
  - `updatedAt?: IsoDateTime | null`
  - `window?: { from: IsoDate; to: IsoDate } | null`
  - `population?: "followers" | "viewers" | "listeners" | null`
  - `populationLabel?: string | null`
  (populated as `null` in `demo.ts` and `store.ts`; never invented).
- In `ui.ts`:
  - `type AudienceState = "not-connected" | "partial" | "demo" | "ok"`.
  - `AUDIENCE_STATE_LABELS = { "not-connected": "Sin conectar", partial: "Datos parciales", demo: "Datos de ejemplo", ok: "Conectado" }`.
  - `classifyAudienceState(status: PlatformStatus, demographics: PlatformDemographics, isDemo: boolean): AudienceState`:
    - `demo` when the dataset is demo (unless status is not-connected);
    - `not-connected` when integration not connected / no data source;
    - `partial` when connected but demographics unavailable, any of gender/age/countries/cities is empty, or status is not `ok`;
    - `ok` only when connected, fresh and every dimension has data.
  - `audienceStateFor(view: Pick<DashboardView, "isDemo"|"status"|"demographics">, platform: PlatformId): AudienceState`.

## Reports (`src/lib/analytics/ui.ts`)

- `buildReportData(view)` / `buildReportCsv(data)` signatures and CSV columns/escaping unchanged. Summary rows now follow the 5 cards above (labels from `card.label`; no `views` secondary row), so reports include `Escuchas del podcast` as its own row and `Publicaciones` as a row.
