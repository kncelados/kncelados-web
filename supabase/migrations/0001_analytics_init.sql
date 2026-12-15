-- 0001_analytics_init.sql
-- Persistence foundation for the private KNCELADOS analytics dashboard (Fase 4).
-- Idempotent: safe to run more than once (IF NOT EXISTS everywhere).

-- One row per platform and day. Nullable metrics mean "the source did not
-- provide it"; they are never stored as zero.
CREATE TABLE IF NOT EXISTS analytics_metric_daily (
  platform text NOT NULL,
  day date NOT NULL,
  followers int NULL,
  views int NULL,
  reach int NULL,
  posts int NULL,
  extras jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (platform, day)
);

-- Unique reach for an exact date window, as reported by the source.
-- Unique reach cannot be summed across days (integrity rule S14): only the
-- source can answer a window, and NULL means "not available".
CREATE TABLE IF NOT EXISTS analytics_period_reach (
  platform text NOT NULL,
  from_date date NOT NULL,
  to_date date NOT NULL,
  reach int NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (platform, from_date, to_date)
);

-- Period-level non-additive metrics (averages, rates, CTR, retention...).
CREATE TABLE IF NOT EXISTS analytics_period_extras (
  platform text NOT NULL,
  from_date date NOT NULL,
  to_date date NOT NULL,
  extras jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (platform, from_date, to_date)
);

-- Latest snapshot of each content item. Re-upserted to refresh metrics of
-- previously published posts without duplicating rows.
CREATE TABLE IF NOT EXISTS analytics_posts (
  platform text NOT NULL,
  post_id text NOT NULL,
  type text NULL,
  title text NULL,
  published_at date NULL,
  thumbnail_url text NULL,
  url text NULL,
  views int NULL,
  likes int NULL,
  comments int NULL,
  shares int NULL,
  engagement_rate real NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (platform, post_id)
);

-- Audience distributions by kind (gender | age | country | city).
CREATE TABLE IF NOT EXISTS analytics_demographics (
  platform text NOT NULL,
  kind text NOT NULL,
  label text NOT NULL,
  share real NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (platform, kind, label)
);

-- Per-platform integration state (ok | stale | error | not-connected).
CREATE TABLE IF NOT EXISTS analytics_platform_status (
  platform text PRIMARY KEY,
  state text NOT NULL,
  source text NOT NULL,
  last_updated timestamptz NULL,
  message text NULL
);

-- Query patterns: latest posts per platform and demographics per kind.
CREATE INDEX IF NOT EXISTS analytics_posts_platform_published_idx
  ON analytics_posts (platform, published_at DESC);

CREATE INDEX IF NOT EXISTS analytics_demographics_platform_kind_idx
  ON analytics_demographics (platform, kind);
