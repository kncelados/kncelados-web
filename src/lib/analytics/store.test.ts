import { describe, expect, test } from "bun:test";
import {
  ANALYTICS_TABLES,
  UPSERT_CONFLICT_KEYS,
  assembleStoredDataset,
  assertPlatformId,
  buildDemographicsFromRows,
  chunkRows,
  createAnalyticsStore,
  defaultPlatformStatus,
  getStore,
  isSupabaseConfigured,
  postsInWindow,
  type DailyMetricRow,
  type DemographicRow,
  type PlatformDailyData,
  type StoredPostRow,
  type StoredStatusRow,
  type StoreClient,
  type StoreQuery,
  type StoreResult,
  type StoreTable,
} from "./store";
import type { PlatformId, PlatformStatus } from "./types";
import { loadStoredAudience, loadStoredContentPosts, loadStoredDataset } from "./index";
import { addDays, buildCustomPeriod, previousWindow } from "./period";

// ---------------------------------------------------------------------------
// In-memory fake client (dependency-injected into the store factory)
// ---------------------------------------------------------------------------

type Row = Record<string, unknown>;

interface WriteCall {
  table: string;
  method: "upsert" | "insert" | "delete";
  rows?: Row[];
  onConflict?: string;
}

function compareValues(left: unknown, right: unknown): number {
  if (typeof left === "number" && typeof right === "number") return left - right;
  const a = String(left);
  const b = String(right);
  return a < b ? -1 : a > b ? 1 : 0;
}

class FakeQuery implements StoreQuery {
  private readonly filters: ((row: Row) => boolean)[] = [];
  private readonly orderings: { column: string; ascending: boolean }[] = [];

  constructor(
    private readonly client: FakeClient,
    private readonly table: string,
    private readonly operation: "select" | "delete",
  ) {}

  eq(column: string, value: string | number): StoreQuery {
    this.filters.push((row) => row[column] === value);
    return this;
  }

  gte(column: string, value: string | number): StoreQuery {
    this.filters.push(
      (row) =>
        row[column] !== null &&
        row[column] !== undefined &&
        compareValues(row[column], value) >= 0,
    );
    return this;
  }

  lte(column: string, value: string | number): StoreQuery {
    this.filters.push(
      (row) =>
        row[column] !== null &&
        row[column] !== undefined &&
        compareValues(row[column], value) <= 0,
    );
    return this;
  }

  order(column: string, options?: { ascending?: boolean }): StoreQuery {
    this.orderings.push({
      column,
      ascending: options?.ascending !== false,
    });
    return this;
  }

  maybeSingle(): PromiseLike<StoreResult<unknown>> {
    const injected = this.client.errors.get(`${this.table}:${this.operation}`);
    if (injected) {
      return Promise.resolve({ data: null, error: { message: injected } });
    }
    const rows = this.matchingRows();
    if (rows.length > 1) {
      return Promise.resolve({
        data: null,
        error: { message: "Multiple rows returned for maybeSingle" },
      });
    }
    return Promise.resolve({ data: rows[0] ?? null, error: null });
  }

  then<TResult1 = StoreResult<unknown>, TResult2 = never>(
    onfulfilled?:
      | ((value: StoreResult<unknown>) => TResult1 | PromiseLike<TResult1>)
      | null,
    onrejected?:
      | ((reason: unknown) => TResult2 | PromiseLike<TResult2>)
      | null,
  ): PromiseLike<TResult1 | TResult2> {
    return this.execute().then(onfulfilled, onrejected);
  }

  private matchingRows(): Row[] {
    return this.client
      .tableData(this.table)
      .filter((row) => this.filters.every((filter) => filter(row)));
  }

  private orderedRows(): Row[] {
    const rows = [...this.matchingRows()];
    for (const ordering of [...this.orderings].reverse()) {
      rows.sort((a, b) => {
        const result = compareValues(a[ordering.column], b[ordering.column]);
        return ordering.ascending ? result : -result;
      });
    }
    return rows;
  }

  private execute(): Promise<StoreResult<unknown>> {
    const injected = this.client.errors.get(`${this.table}:${this.operation}`);
    if (injected) {
      return Promise.resolve({ data: null, error: { message: injected } });
    }
    if (this.operation === "delete") {
      const table = this.client.tableData(this.table);
      const matched = table.filter((row) =>
        this.filters.every((filter) => filter(row)),
      );
      this.client.setTableData(
        this.table,
        table.filter((row) => !this.filters.every((filter) => filter(row))),
      );
      this.client.calls.push({ table: this.table, method: "delete", rows: matched });
      return Promise.resolve({ data: matched, error: null });
    }
    return Promise.resolve({ data: this.orderedRows(), error: null });
  }
}

class FakeTable implements StoreTable {
  constructor(
    private readonly client: FakeClient,
    private readonly table: string,
  ) {}

  upsert(
    rows: Row[],
    options: { onConflict: string },
  ): PromiseLike<StoreResult<unknown>> {
    return this.client.upsert(this.table, rows, options.onConflict);
  }

  insert(rows: Row[]): PromiseLike<StoreResult<unknown>> {
    return this.client.insert(this.table, rows);
  }

  delete(): StoreQuery {
    return new FakeQuery(this.client, this.table, "delete");
  }

  select(_columns: string): StoreQuery {
    this.client.reads.push(this.table);
    return new FakeQuery(this.client, this.table, "select");
  }
}

class FakeClient implements StoreClient {
  readonly tables: Record<string, Row[]> = {};
  readonly calls: WriteCall[] = [];
  readonly reads: string[] = [];
  readonly errors = new Map<string, string>();

  from(table: string): StoreTable {
    return new FakeTable(this, table);
  }

  tableData(table: string): Row[] {
    if (!this.tables[table]) this.tables[table] = [];
    return this.tables[table];
  }

  setTableData(table: string, rows: Row[]): void {
    this.tables[table] = rows;
  }

  upsert(
    table: string,
    rows: Row[],
    onConflict: string,
  ): PromiseLike<StoreResult<unknown>> {
    const injected = this.errors.get(`${table}:upsert`);
    if (injected) {
      return Promise.resolve({ data: null, error: { message: injected } });
    }
    this.calls.push({
      table,
      method: "upsert",
      rows: rows.map((row) => ({ ...row })),
      onConflict,
    });
    const conflictColumns = onConflict.split(",").map((column) => column.trim());
    const tableRows = this.tableData(table);
    for (const row of rows) {
      const existing = tableRows.findIndex((candidate) =>
        conflictColumns.every((column) => candidate[column] === row[column]),
      );
      if (existing >= 0) {
        tableRows[existing] = { ...tableRows[existing], ...row };
      } else {
        tableRows.push({ ...row });
      }
    }
    return Promise.resolve({ data: null, error: null });
  }

  insert(table: string, rows: Row[]): PromiseLike<StoreResult<unknown>> {
    const injected = this.errors.get(`${table}:insert`);
    if (injected) {
      return Promise.resolve({ data: null, error: { message: injected } });
    }
    this.calls.push({
      table,
      method: "insert",
      rows: rows.map((row) => ({ ...row })),
    });
    this.tableData(table).push(...rows.map((row) => ({ ...row })));
    return Promise.resolve({ data: null, error: null });
  }
}

async function muteConsoleError<T>(run: () => Promise<T>): Promise<T> {
  const original = console.error;
  const messages: string[] = [];
  console.error = (...args: unknown[]) => {
    messages.push(args.map(String).join(" "));
  };
  try {
    return await run();
  } finally {
    console.error = original;
  }
}

const DAILY_ROW: DailyMetricRow = {
  platform: "instagram",
  day: "2026-01-01",
  followers: 100,
  views: 50,
  reach: 40,
  posts: 1,
  extras: { likes: 10 },
};

// ---------------------------------------------------------------------------
// Environment and validation
// ---------------------------------------------------------------------------

describe("environment", () => {
  test("isSupabaseConfigured requires both non-empty server variables", () => {
    expect(isSupabaseConfigured(undefined)).toBe(false);
    expect(isSupabaseConfigured(null)).toBe(false);
    expect(isSupabaseConfigured({})).toBe(false);
    expect(isSupabaseConfigured({ SUPABASE_URL: "https://x.supabase.co" })).toBe(false);
    expect(
      isSupabaseConfigured({ SUPABASE_URL: "http://localhost", SUPABASE_SERVICE_ROLE_KEY: "   " }),
    ).toBe(false);
    expect(
      isSupabaseConfigured({ SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "k" }),
    ).toBe(true);
  });

  test("getStore returns null when not configured (no client created)", () => {
    expect(getStore({})).toBeNull();
  });
});

describe("validation and chunking", () => {
  test("unknown platforms are rejected", () => {
    expect(() => assertPlatformId("myspace")).toThrow(/Unknown platform/);
    expect(assertPlatformId("instagram")).toBe("instagram");
  });

  test("unknown platform rows are rejected before any write", async () => {
    const client = new FakeClient();
    const store = createAnalyticsStore(client);
    await muteConsoleError(async () => {
      await expect(
        store.upsertDaily([
          { ...DAILY_ROW, platform: "twitter" as PlatformId },
        ]),
      ).rejects.toThrow(/Unknown platform/);
      await expect(
        store.upsertPosts([
          {
            platform: "myspace" as PlatformId,
            postId: "1",
            type: "post",
            title: "x",
            publishedAt: "2026-01-01",
            thumbnailUrl: null,
            url: null,
            views: null,
            likes: null,
            comments: null,
            shares: null,
            engagementRate: null,
          },
        ]),
      ).rejects.toThrow(/Unknown platform/);
    });
    expect(client.calls).toHaveLength(0);
  });

  test("chunkRows splits rows in chunks of 500 by default", () => {
    const rows = Array.from({ length: 1201 }, (_, index) => index);
    expect(chunkRows(rows).map((chunk) => chunk.length)).toEqual([500, 500, 201]);
    expect(chunkRows([])).toEqual([]);
    expect(chunkRows([1, 2, 3], 2)).toEqual([[1, 2], [3]]);
    expect(() => chunkRows([1], 0)).toThrow(/Invalid chunk size/);
  });
});

// ---------------------------------------------------------------------------
// Upserts
// ---------------------------------------------------------------------------

describe("upserts", () => {
  test("upsertDaily is idempotent on (platform, day) and refreshes updated_at", async () => {
    const client = new FakeClient();
    const store = createAnalyticsStore(client);
    await store.upsertDaily([DAILY_ROW]);
    await store.upsertDaily([
      { ...DAILY_ROW, followers: 120, extras: { likes: 12 } },
    ]);

    const writes = client.calls.filter(
      (call) => call.table === ANALYTICS_TABLES.daily,
    );
    expect(writes).toHaveLength(2);
    expect(writes[0].onConflict).toBe(UPSERT_CONFLICT_KEYS.daily);
    const rows = client.tables[ANALYTICS_TABLES.daily];
    expect(rows).toHaveLength(1);
    expect(rows[0].followers).toBe(120);
    expect(rows[0].extras).toEqual({ likes: 12 });
    expect(typeof rows[0].updated_at).toBe("string");
  });

  test("upsertDaily batches large inputs in chunks of 500", async () => {
    const client = new FakeClient();
    const store = createAnalyticsStore(client);
    const rows: DailyMetricRow[] = Array.from({ length: 1201 }, () => ({
      ...DAILY_ROW,
    }));
    await store.upsertDaily(rows);
    expect(client.calls.map((call) => call.rows?.length)).toEqual([
      500, 500, 201,
    ]);
  });

  test("period reach, period extras, posts and status use their conflict keys", async () => {
    const client = new FakeClient();
    const store = createAnalyticsStore(client);
    await store.upsertPeriodReach([
      {
        platform: "instagram",
        fromDate: "2026-01-01",
        toDate: "2026-01-30",
        reach: 1200,
      },
    ]);
    await store.upsertPeriodExtras([
      {
        platform: "instagram",
        fromDate: "2026-01-01",
        toDate: "2026-01-30",
        extras: { engagementRate: 3.2 },
      },
    ]);
    const post: StoredPostRow = {
      platform: "youtube",
      postId: "ep-1",
      type: "video",
      title: "Episodio 1",
      publishedAt: "2026-01-05",
      thumbnailUrl: null,
      url: "https://youtu.be/ep-1",
      views: 100,
      likes: 5,
      comments: 1,
      shares: 0,
      engagementRate: 0.06,
    };
    await store.upsertPosts([post]);
    await store.upsertPosts([{ ...post, views: 250 }]);
    await store.setPlatformStatus({
      platform: "youtube",
      state: "ok",
      source: "api",
      lastUpdated: "2026-01-30T05:30:00.000Z",
      message: "Sincronizado",
    });

    const conflictKeyByTable = new Map<string, string | undefined>();
    for (const call of client.calls) {
      conflictKeyByTable.set(call.table, call.onConflict);
    }
    expect(conflictKeyByTable.get(ANALYTICS_TABLES.periodReach)).toBe(
      UPSERT_CONFLICT_KEYS.periodReach,
    );
    expect(conflictKeyByTable.get(ANALYTICS_TABLES.periodExtras)).toBe(
      UPSERT_CONFLICT_KEYS.periodExtras,
    );
    expect(conflictKeyByTable.get(ANALYTICS_TABLES.posts)).toBe(
      UPSERT_CONFLICT_KEYS.posts,
    );
    expect(conflictKeyByTable.get(ANALYTICS_TABLES.platformStatus)).toBe(
      UPSERT_CONFLICT_KEYS.platformStatus,
    );

    const storedPosts = client.tables[ANALYTICS_TABLES.posts];
    expect(storedPosts).toHaveLength(1);
    expect(storedPosts[0].views).toBe(250);
    expect(storedPosts[0].engagement_rate).toBe(0.06);
  });

  test("upsertDemographics replaces rows only for each platform+kind group", async () => {
    const client = new FakeClient();
    client.setTableData(ANALYTICS_TABLES.demographics, [
      { platform: "instagram", kind: "gender", label: "Hombres", share: 0.5 },
      { platform: "instagram", kind: "age", label: "25-34", share: 0.3 },
      { platform: "youtube", kind: "gender", label: "Hombres", share: 0.6 },
    ]);
    const store = createAnalyticsStore(client);
    await store.upsertDemographics([
      { platform: "instagram", kind: "gender", label: "Hombres", share: 0.56 },
      { platform: "instagram", kind: "gender", label: "Mujeres", share: 0.43 },
    ]);

    const rows = client.tables[ANALYTICS_TABLES.demographics];
    const group = (platform: string, kind: string) =>
      rows.filter((row) => row.platform === platform && row.kind === kind);
    expect(group("instagram", "gender").map((row) => row.label).sort()).toEqual([
      "Hombres",
      "Mujeres",
    ]);
    expect(group("instagram", "gender").every((row) => row.share !== 0.5)).toBe(
      true,
    );
    expect(group("instagram", "age")).toHaveLength(1);
    expect(group("youtube", "gender")).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Pure builders
// ---------------------------------------------------------------------------

describe("demographics builder", () => {
  test("groups raw rows by kind and keeps shares exactly as given", () => {
    const rows: DemographicRow[] = [
      { platform: "instagram", kind: "gender", label: "Hombres", share: 0.56 },
      { platform: "instagram", kind: "gender", label: "Mujeres", share: 0.43 },
      { platform: "instagram", kind: "age", label: "25-34", share: 0.38 },
      { platform: "instagram", kind: "country", label: "España", share: 0.78 },
      { platform: "instagram", kind: "country", label: "México", share: 0.05 },
      { platform: "instagram", kind: "city", label: "Madrid", share: 0.14 },
      { platform: "youtube", kind: "age", label: "55+", share: 1 },
    ];

    const result = buildDemographicsFromRows(rows);

    expect(result.instagram.available).toBe(true);
    expect(result.instagram.gender).toEqual([
      { label: "Hombres", share: 0.56 },
      { label: "Mujeres", share: 0.43 },
    ]);
    // Not renormalised to 1: the stored sum (0.99) is preserved.
    expect(
      result.instagram.gender.reduce((sum, entry) => sum + entry.share, 0),
    ).toBeCloseTo(0.99);
    expect(result.instagram.age).toEqual([{ label: "25-34", share: 0.38 }]);
    expect(result.instagram.countries).toHaveLength(2);
    expect(result.instagram.cities).toEqual([{ label: "Madrid", share: 0.14 }]);
    expect(result.instagram.spainShare).toBe(0.78);

    expect(result.youtube.available).toBe(true);
    expect(result.youtube.age).toEqual([{ label: "55+", share: 1 }]);
    expect(result.youtube.spainShare).toBeNull();

    expect(result.facebook.available).toBe(false);
    expect(result.facebook.gender).toEqual([]);
    expect(result.facebook.spainShare).toBeNull();

    // The stored rows have no date/window/population metadata: stay null.
    expect(result.instagram.updatedAt).toBeNull();
    expect(result.instagram.window).toBeNull();
    expect(result.instagram.population).toBeNull();
    expect(result.instagram.populationLabel).toBeNull();
    expect(result.facebook.updatedAt).toBeNull();
    expect(result.facebook.window).toBeNull();
    expect(result.facebook.population).toBeNull();
    expect(result.facebook.populationLabel).toBeNull();
  });
});

describe("postsInWindow", () => {
  test("filters by published date and maps missing fields without inventing metrics", () => {
    const rows: StoredPostRow[] = [
      {
        platform: "instagram",
        postId: "inside",
        type: "reel",
        title: "Clip",
        publishedAt: "2026-01-15",
        thumbnailUrl: "https://img/x.jpg",
        url: "https://instagram.com/p/1",
        views: 50,
        likes: 4,
        comments: 1,
        shares: 0,
        engagementRate: 0.1,
      },
      {
        platform: "instagram",
        postId: "no-type",
        type: null,
        title: null,
        publishedAt: "2026-01-31",
        thumbnailUrl: null,
        url: null,
        views: null,
        likes: null,
        comments: null,
        shares: null,
        engagementRate: null,
      },
      {
        platform: "instagram",
        postId: "before",
        type: "post",
        title: "Antes",
        publishedAt: "2025-12-31",
        thumbnailUrl: null,
        url: null,
        views: 1,
        likes: null,
        comments: null,
        shares: null,
        engagementRate: null,
      },
      {
        platform: "youtube",
        postId: "no-date",
        type: "video",
        title: "Sin fecha",
        publishedAt: null,
        thumbnailUrl: null,
        url: null,
        views: 1,
        likes: null,
        comments: null,
        shares: null,
        engagementRate: null,
      },
    ];

    const posts = postsInWindow(rows, "2026-01-01", "2026-01-31");
    expect(posts.map((post) => post.id)).toEqual(["inside", "no-type"]);
    expect(posts[0]).toEqual({
      id: "inside",
      platform: "instagram",
      type: "reel",
      title: "Clip",
      date: "2026-01-15",
      thumbnail: "https://img/x.jpg",
      url: "https://instagram.com/p/1",
      views: 50,
      likes: 4,
      comments: 1,
      shares: 0,
      engagementRate: 0.1,
    });
    expect(posts[1].type).toBe("post");
    expect(posts[1].title).toBe("");
    expect(posts[1].views).toBeNull();
    expect(posts[1].engagementRate).toBeNull();
  });
});

describe("assembleStoredDataset", () => {
  test("builds series, exact-window reach/extras, statuses and filtered posts", () => {
    const daily: PlatformDailyData[] = [
      {
        platform: "instagram",
        days: [
          {
            platform: "instagram",
            day: "2026-01-30",
            followers: 100,
            views: 20,
            reach: 15,
            posts: 1,
            extras: { likes: 4 },
          },
          {
            platform: "instagram",
            day: "2026-01-29",
            followers: 95,
            views: 18,
            reach: 12,
            posts: null,
            extras: {},
          },
        ],
      },
    ];
    const posts: StoredPostRow[] = [
      {
        platform: "youtube",
        postId: "inside",
        type: "video",
        title: "Dentro",
        publishedAt: "2026-01-15",
        thumbnailUrl: null,
        url: null,
        views: 50,
        likes: null,
        comments: null,
        shares: null,
        engagementRate: null,
      },
      {
        platform: "youtube",
        postId: "after",
        type: "video",
        title: "Fuera",
        publishedAt: "2026-02-01",
        thumbnailUrl: null,
        url: null,
        views: 10,
        likes: null,
        comments: null,
        shares: null,
        engagementRate: null,
      },
    ];
    const statuses = {
      instagram: {
        platform: "instagram",
        state: "ok",
        source: "api",
        lastUpdated: "2026-01-31T05:30:00.000Z",
        message: "Sincronizado",
      },
      youtube: {
        platform: "youtube",
        state: "stale",
        source: "api",
        lastUpdated: "2026-01-30T05:30:00.000Z",
        message: "Última ejecución correcta",
      },
    } as unknown as Record<PlatformId, PlatformStatus>;

    const dataset = assembleStoredDataset({
      today: "2026-01-31",
      window: { from: "2026-01-01", to: "2026-01-31" },
      daily,
      posts,
      demographics: buildDemographicsFromRows([
        { platform: "instagram", kind: "country", label: "España", share: 0.8 },
      ]),
      statuses,
      periodReach: [
        {
          platform: "instagram",
          fromDate: "2026-01-01",
          toDate: "2026-01-30",
          reach: 500,
        },
      ],
      periodExtras: [
        {
          platform: "instagram",
          fromDate: "2026-01-01",
          toDate: "2026-01-30",
          extras: { likes: 42, engagementRate: 3.1 },
        },
      ],
    });

    expect(dataset.isDemo).toBe(false);
    expect(dataset.today).toBe("2026-01-31");
    expect(dataset.series.instagram.days).toEqual([
      { date: "2026-01-29", followers: 95, views: 18, posts: 0 },
      { date: "2026-01-30", followers: 100, views: 20, posts: 1 },
    ]);
    expect(dataset.series.youtube.days).toEqual([]);

    expect(dataset.reach.instagram("2026-01-01", "2026-01-30")).toBe(500);
    expect(dataset.reach.instagram("2026-01-01", "2026-01-31")).toBeNull();
    expect(dataset.reach.youtube("2026-01-01", "2026-01-30")).toBeNull();

    expect(dataset.extras.instagram("2026-01-01", "2026-01-30")).toEqual({
      likes: 42,
      engagementRate: 3.1,
    });
    expect(dataset.extras.instagram("2026-01-01", "2026-01-31")).toEqual({});

    expect(dataset.posts.map((post) => post.id)).toEqual(["inside"]);
    expect(dataset.status.instagram.state).toBe("ok");
    expect(dataset.status.facebook).toEqual(defaultPlatformStatus("facebook"));
    expect(dataset.updatedAt).toBe("2026-01-31T05:30:00.000Z");
    expect(dataset.demographics.instagram.spainShare).toBe(0.8);
    expect(dataset.demographics.tiktok.available).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Store reads (fake client)
// ---------------------------------------------------------------------------

describe("store reads", () => {
  test("getDatasetForDays returns all platforms inside the window ordered by day", async () => {
    const client = new FakeClient();
    const store = createAnalyticsStore(client);
    await store.upsertDaily([
      {
        platform: "instagram",
        day: "2025-12-31",
        followers: 90,
        views: 1,
        reach: 1,
        posts: 0,
        extras: {},
      },
      {
        platform: "instagram",
        day: "2026-01-15",
        followers: 100,
        views: 10,
        reach: 5,
        posts: 1,
        extras: { likes: 2 },
      },
      {
        platform: "youtube",
        day: "2026-01-20",
        followers: 200,
        views: 30,
        reach: null,
        posts: 1,
        extras: {},
      },
    ]);

    const data = await store.getDatasetForDays("2026-01-01", "2026-01-31");
    expect(data.map((entry) => entry.platform)).toEqual([
      "instagram",
      "tiktok",
      "youtube",
      "facebook",
      "spotify",
    ]);
    const instagram = data.find((entry) => entry.platform === "instagram");
    expect(instagram?.days.map((day) => day.day)).toEqual(["2026-01-15"]);
    expect(instagram?.days[0].extras).toEqual({ likes: 2 });
    const youtube = data.find((entry) => entry.platform === "youtube");
    expect(youtube?.days).toHaveLength(1);
    expect(youtube?.days[0].reach).toBeNull();
    expect(
      data.find((entry) => entry.platform === "spotify")?.days,
    ).toEqual([]);
  });

  test("getPeriodReach and getPeriodExtras only match the exact window", async () => {
    const client = new FakeClient();
    const store = createAnalyticsStore(client);
    await store.upsertPeriodReach([
      {
        platform: "instagram",
        fromDate: "2026-01-01",
        toDate: "2026-01-30",
        reach: 1200,
      },
      {
        platform: "facebook",
        fromDate: "2026-01-01",
        toDate: "2026-01-30",
        reach: null,
      },
    ]);
    await store.upsertPeriodExtras([
      {
        platform: "instagram",
        fromDate: "2026-01-01",
        toDate: "2026-01-30",
        extras: { likes: 30, engagementRate: 2.5 },
      },
    ]);

    expect(
      await store.getPeriodReach("instagram", "2026-01-01", "2026-01-30"),
    ).toBe(1200);
    expect(
      await store.getPeriodReach("instagram", "2026-01-01", "2026-01-31"),
    ).toBeNull();
    expect(
      await store.getPeriodReach("facebook", "2026-01-01", "2026-01-30"),
    ).toBeNull();

    expect(
      await store.getPeriodExtras("instagram", "2026-01-01", "2026-01-30"),
    ).toEqual({ likes: 30, engagementRate: 2.5 });
    expect(
      await store.getPeriodExtras("instagram", "2026-01-01", "2026-01-31"),
    ).toEqual({});
  });

  test("getPosts keeps only posts with published_at inside the window", async () => {
    const client = new FakeClient();
    const store = createAnalyticsStore(client);
    const base: StoredPostRow = {
      platform: "instagram",
      postId: "inside",
      type: "reel",
      title: "Clip",
      publishedAt: "2026-01-15",
      thumbnailUrl: null,
      url: null,
      views: 10,
      likes: null,
      comments: null,
      shares: null,
      engagementRate: null,
    };
    await store.upsertPosts([
      { ...base, postId: "before", publishedAt: "2025-12-31" },
      base,
      { ...base, postId: "after", publishedAt: "2026-02-01" },
      { ...base, postId: "no-date", publishedAt: null },
    ]);

    const posts = await store.getPosts("2026-01-01", "2026-01-31");
    expect(posts.map((post) => post.postId)).toEqual(["inside"]);
    expect(posts[0].publishedAt).toBe("2026-01-15");
  });

  test("getDemographics groups stored rows and fills missing platforms", async () => {
    const client = new FakeClient();
    const store = createAnalyticsStore(client);
    await store.upsertDemographics([
      { platform: "instagram", kind: "gender", label: "Mujeres", share: 0.43 },
      { platform: "instagram", kind: "gender", label: "Hombres", share: 0.56 },
      { platform: "instagram", kind: "country", label: "España", share: 0.78 },
    ]);

    const result = await store.getDemographics();
    expect(result.instagram.available).toBe(true);
    expect(result.instagram.gender.map((entry) => entry.label)).toEqual([
      "Hombres",
      "Mujeres",
    ]);
    expect(result.instagram.spainShare).toBe(0.78);
    expect(result.tiktok.available).toBe(false);
    expect(result.tiktok.gender).toEqual([]);
  });

  test("getPlatformStatuses returns stored statuses and not-connected defaults", async () => {
    const client = new FakeClient();
    const store = createAnalyticsStore(client);
    const status: StoredStatusRow = {
      platform: "instagram",
      state: "stale",
      source: "api",
      lastUpdated: "2026-01-30T05:30:00.000Z",
      message: "Datos parciales",
    };
    await store.setPlatformStatus(status);

    const statuses = await store.getPlatformStatuses();
    expect(statuses.instagram).toEqual({
      platform: "instagram",
      state: "stale",
      lastUpdated: "2026-01-30T05:30:00.000Z",
      source: "api",
      message: "Datos parciales",
    });
    expect(statuses.youtube).toEqual(defaultPlatformStatus("youtube"));
    expect(statuses.youtube.state).toBe("not-connected");
    expect(statuses.youtube.source).toBe("none");
  });

  test("getPlatformStatuses omits empty optional messages", async () => {
    const client = new FakeClient();
    const store = createAnalyticsStore(client);
    await store.setPlatformStatus({
      platform: "youtube",
      state: "ok",
      source: "api",
      lastUpdated: null,
      message: null,
    });
    const statuses = await store.getPlatformStatuses();
    expect(statuses.youtube).toEqual({
      platform: "youtube",
      state: "ok",
      lastUpdated: null,
      source: "api",
    });
  });
});

// ---------------------------------------------------------------------------
// Error handling
// ---------------------------------------------------------------------------

describe("error handling", () => {
  test("logs and throws with context when Supabase returns an error", async () => {
    const client = new FakeClient();
    client.errors.set(`${ANALYTICS_TABLES.daily}:upsert`, "boom");
    const store = createAnalyticsStore(client);
    const original = console.error;
    const logged: string[] = [];
    console.error = (...args: unknown[]) => {
      logged.push(args.map(String).join(" "));
    };
    try {
      await expect(store.upsertDaily([DAILY_ROW])).rejects.toThrow(
        /upsertDaily.*boom/,
      );
    } finally {
      console.error = original;
    }
    expect(logged.some((line) => line.includes("upsertDaily") && line.includes("boom"))).toBe(
      true,
    );
  });

  test("period read errors include the queried context", async () => {
    const client = new FakeClient();
    client.errors.set(`${ANALYTICS_TABLES.periodReach}:select`, "offline");
    const store = createAnalyticsStore(client);
    await muteConsoleError(async () => {
      await expect(
        store.getPeriodReach("instagram", "2026-01-01", "2026-01-30"),
      ).rejects.toThrow(/getPeriodReach\(instagram,2026-01-01,2026-01-30\).*offline/);
    });
  });
});

describe("route-specific analytics reads", () => {
  const TODAY = "2026-12-16";
  const OLDEST = addDays(TODAY, -399);
  const post = (id: string, date: string | null, views: number | null): Row =>
    ({ platform: "youtube", post_id: id, published_at: date, views });

  test("content reads selected posts only, clipped to 400 days", async () => {
    const client = new FakeClient();
    const store = createAnalyticsStore(client);
    client.setTableData(ANALYTICS_TABLES.posts, [
      post("too-old", addDays(OLDEST, -1), 100),
      post("oldest", OLDEST, 10),
      post("oldest-null", OLDEST, null),
      post("end", addDays(OLDEST, 1), 30),
      post("outside", addDays(OLDEST, 2), 100),
      post("undated", null, 100),
    ]);
    const period = buildCustomPeriod(addDays(OLDEST, -10), addDays(OLDEST, 1));
    expect((await loadStoredContentPosts(TODAY, period, store)).map((row) => row.id))
      .toEqual(["end", "oldest", "oldest-null"]);
    expect(client.reads).toEqual([ANALYTICS_TABLES.posts]);
    client.reads.length = 0;
    const disjoint = buildCustomPeriod(addDays(OLDEST, -10), addDays(OLDEST, -1));
    expect(await loadStoredContentPosts(TODAY, disjoint, store)).toEqual([]);
    expect(client.reads).toEqual([]);
  });

  test("audience reads only demographics and platform status", async () => {
    const client = new FakeClient();
    const store = createAnalyticsStore(client);
    client.setTableData(ANALYTICS_TABLES.demographics, [
      { platform: "instagram", kind: "age", label: "25-34", share: 0.3 },
    ]);
    const view = await loadStoredAudience(store);
    expect(view.demographics.instagram.age).toEqual([{ label: "25-34", share: 0.3 }]);
    expect(view.status.instagram.state).toBe("not-connected");
    expect(client.reads).toEqual([ANALYTICS_TABLES.demographics, ANALYTICS_TABLES.platformStatus]);
  });

  test("summary shares exact date-pair queries across platforms; preserves nulls and history", async () => {
    const client = new FakeClient();
    const store = createAnalyticsStore(client);
    const period = buildCustomPeriod("2026-11-17", TODAY);
    const previous = previousWindow(period);
    const currentPair = { from_date: period.from, to_date: period.to };
    const previousPair = { from_date: previous.from, to_date: previous.to };
    client.setTableData(ANALYTICS_TABLES.periodReach, [
      { ...currentPair, platform: "instagram", reach: 120 },
      { ...currentPair, platform: "facebook", reach: null },
      { ...previousPair, platform: "instagram", reach: 77 },
      { ...currentPair, to_date: addDays(period.to, -1), platform: "youtube", reach: 999 },
    ]);
    client.setTableData(ANALYTICS_TABLES.periodExtras, [
      { ...currentPair, platform: "spotify", extras: { streams: 20, saves: null } },
      { ...previousPair, platform: "instagram", extras: { likes: 123 } },
    ]);
    client.setTableData(ANALYTICS_TABLES.daily, [
      { day: addDays(OLDEST, -1), platform: "facebook", followers: 42, posts: 0 },
      { day: OLDEST, platform: "facebook", followers: 73, posts: 0 },
    ]);
    const dataset = await loadStoredDataset(TODAY, store, [period, previous, period], period);
    expect(client.reads.filter((table) => table === ANALYTICS_TABLES.periodReach)).toHaveLength(2);
    expect(client.reads.filter((table) => table === ANALYTICS_TABLES.periodExtras)).toHaveLength(2);
    expect(client.reads).toHaveLength(12);
    expect(dataset.reach.instagram(period.from, period.to)).toBe(120);
    expect(dataset.reach.instagram(previous.from, previous.to)).toBe(77);
    expect(dataset.reach.facebook(period.from, period.to)).toBeNull();
    expect(dataset.reach.youtube(period.from, period.to)).toBeNull();
    expect(dataset.extras.spotify(period.from, period.to)).toEqual({ streams: 20, saves: null });
    expect(dataset.extras.instagram(period.from, period.to)).toEqual({});
    expect(dataset.series.facebook.days.map((row) => row.date)).toEqual([OLDEST]);
  });
});


test("manual TikTok sums additive counters but never daily unique viewers into reach", () => {
  const dataset = assembleStoredDataset({
    today: "2026-01-03", window: { from: "2026-01-01", to: "2026-01-03" },
    daily: [{ platform: "tiktok", days: [1, 2].map((i) => ({
      platform: "tiktok" as const, day: i === 1 ? "2026-01-01" : "2026-01-02",
      followers: 100 + i, views: 100, reach: null, posts: null,
      extras: { likes: 10, comments: 2, shares: 1, profileVisits: 3, totalViewers: 40 },
    })) }],
    posts: [], demographics: buildDemographicsFromRows([]),
    statuses: { tiktok: { platform: "tiktok", state: "ok", source: "manual", lastUpdated: null } } as Record<PlatformId, PlatformStatus>,
    periodReach: [], periodExtras: [],
  });
  expect(dataset.extras.tiktok("2026-01-01", "2026-01-03")).toEqual({ views: 200, likes: 20, comments: 4, shares: 2, profileVisits: 6, engagementRate: 13 });
  expect(dataset.reach.tiktok("2026-01-01", "2026-01-02")).toBeNull();
  expect(dataset.extras.tiktok("2025-01-01", "2025-02-01")).toEqual({});
});
