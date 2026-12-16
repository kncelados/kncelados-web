import type { APIRoute } from "astro";
import { buildClearAdminSessionCookie } from "@/lib/analytics/auth";
import { serverEnv } from "@/lib/analytics/env";

export const prerender = false;

const json = (
  data: unknown,
  status: number,
  headers: Record<string, string> = {},
): Response =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

/** Cierre de sesión de administración idempotente. */
export const POST: APIRoute = ({ url }) => {
  const secure = serverEnv().PROD === true || url.protocol === "https:";
  return json(
    { ok: true },
    200,
    { "Set-Cookie": buildClearAdminSessionCookie({ secure }) },
  );
};

export const ALL: APIRoute = () =>
  json({ error: "Método no permitido." }, 405);
