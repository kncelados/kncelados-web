/**
 * Shared HTTP helper for the collectors: 15 s AbortController timeout, one
 * retry with backoff on 429/5xx and rate-limit header inspection.
 *
 * No URL with query parameters is ever included in an error or log message:
 * Graph/YouTube query strings can carry identifiers and proofs.
 */

import type { FetchLike } from "./types";

export const DEFAULT_TIMEOUT_MS = 15_000;
export const DEFAULT_RETRY_DELAY_MS = 1_000;
const MAX_BACKOFF_MS = 15_000;

export class HttpRequestError extends Error {
  readonly status: number | null;

  constructor(message: string, status: number | null = null) {
    super(message);
    this.name = "HttpRequestError";
    this.status = status;
  }
}

export interface FetchWithRetryOptions {
  fetchImpl: FetchLike;
  timeoutMs: number;
  /** Number of retries after the first attempt (default 1). */
  retries?: number;
  baseDelayMs?: number;
  sleep: (ms: number) => Promise<void>;
  log: (message: string) => void;
  /** Prefix used in diagnostics, e.g. "Meta" or "YouTube". */
  family: string;
  /** Optional rate-limit header to read and log (Meta Business Use Case). */
  rateLimitHeader?: string;
}

export function safeUrlForLog(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return "<invalid-url>";
  }
}

export interface RateLimitInfo {
  present: boolean;
  /** Highest `total_time` / `total_cputime` percentage found, if any. */
  maxUsagePct: number;
}

/**
 * Reads `X-Business-Use-Case-Usage`. Meta returns a JSON object keyed by
 * business id whose values are arrays of usage entries with percentages
 * (`call_count`, `total_cputime`, `total_time`).
 */
export function inspectRateLimit(
  response: Response,
  headerName: string,
): RateLimitInfo {
  const raw = response.headers.get(headerName);
  if (!raw) return { present: false, maxUsagePct: 0 };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { present: true, maxUsagePct: 0 };
  }
  let maxUsagePct = 0;
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    for (const entries of Object.values(parsed as Record<string, unknown>)) {
      if (!Array.isArray(entries)) continue;
      for (const entry of entries) {
        if (!entry || typeof entry !== "object") continue;
        const record = entry as Record<string, unknown>;
        for (const key of ["total_time", "total_cputime"]) {
          const value = record[key];
          if (typeof value === "number" && Number.isFinite(value)) {
            maxUsagePct = Math.max(maxUsagePct, value);
          }
        }
      }
    }
  }
  return { present: true, maxUsagePct };
}

function rateLimitExtraDelayMs(rate: RateLimitInfo, baseDelayMs: number): number {
  if (!rate.present) return 0;
  // Being close to Meta's ceiling backs off significantly more.
  if (rate.maxUsagePct >= 75) return baseDelayMs * 3;
  return baseDelayMs;
}

/**
 * Fetches with an AbortController timeout. Retries ONCE (by default) on 429 or
 * 5xx, waiting longer when Meta's usage header reports a high rate.
 */
export async function fetchWithRetry(
  url: string,
  init: RequestInit,
  options: FetchWithRetryOptions,
): Promise<Response> {
  const retries = options.retries ?? 1;
  const baseDelayMs = options.baseDelayMs ?? DEFAULT_RETRY_DELAY_MS;
  let attempt = 0;

  for (;;) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs);
    let response: Response;
    try {
      response = await options.fetchImpl(url, {
        ...init,
        signal: controller.signal,
      });
    } catch (cause) {
      const aborted =
        controller.signal.aborted ||
        (cause instanceof Error && cause.name === "AbortError");
      if (aborted) {
        throw new HttpRequestError(
          `${options.family}: timeout tras ${options.timeoutMs} ms (${safeUrlForLog(url)})`,
        );
      }
      const message = cause instanceof Error ? cause.message : String(cause);
      throw new HttpRequestError(
        `${options.family}: error de red (${safeUrlForLog(url)}): ${message}`,
      );
    } finally {
      clearTimeout(timer);
    }

    if (response.status === 429 || response.status >= 500) {
      const rate = options.rateLimitHeader
        ? inspectRateLimit(response, options.rateLimitHeader)
        : { present: false, maxUsagePct: 0 };
      if (rate.present) {
        options.log(
          `${options.family}: ${options.rateLimitHeader} uso ${rate.maxUsagePct}% (tipo ${response.status})`,
        );
      }
      if (attempt < retries) {
        const delayMs = Math.min(
          baseDelayMs * (attempt + 1) +
            rateLimitExtraDelayMs(rate, baseDelayMs),
          MAX_BACKOFF_MS,
        );
        options.log(
          `${options.family}: HTTP ${response.status}, reintento en ${delayMs} ms (${safeUrlForLog(url)})`,
        );
        await options.sleep(delayMs);
        attempt += 1;
        continue;
      }
    }

    return response;
  }
}
