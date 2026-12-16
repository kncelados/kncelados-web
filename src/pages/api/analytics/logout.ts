import type { APIRoute } from "astro";
import { buildClearSessionCookie } from "@/lib/analytics/auth";
import { serverEnv } from "@/lib/analytics/env";

export const prerender = false;

const LOGIN_PATH = "/analytics/login";

const json = (
  data: unknown,
  status: number,
  headers: Record<string, string> = {},
): Response =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

const seeOther = (
  location: string,
  headers: Record<string, string> = {},
): Response =>
  new Response(null, { status: 303, headers: { Location: location, ...headers } });

const wantsHtmlResponse = (request: Request): boolean => {
  const accept = (request.headers.get("accept") ?? "").toLowerCase();
  if (accept.includes("application/json")) return false;
  return accept.includes("text/html");
};

/** Cierre de sesión idempotente: funciona con o sin sesión válida. */
export const POST: APIRoute = ({ request, url }) => {
  const secure = serverEnv().PROD === true || url.protocol === "https:";
  const headers = {
    "Set-Cookie": buildClearSessionCookie({ secure }),
  };

  if (wantsHtmlResponse(request)) return seeOther(LOGIN_PATH, headers);
  return json({ ok: true }, 200, headers);
};

export const ALL: APIRoute = () =>
  json({ error: "Método no permitido." }, 405);
