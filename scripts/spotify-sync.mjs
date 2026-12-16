#!/usr/bin/env bun
/**
 * Sincronización local de Spotify for Creators (solo para tu máquina).
 *
 * - `login`   : abre Edge con un perfil propio y espera a que inicies sesión a
 *               mano. No guarda contraseñas: la sesión queda en el perfil de
 *               navegador (fuera del repo). Al detectar el panel vuelca la
 *               estructura de la página (enlaces/botones) y una captura para
 *               ajustar la descarga.
 * - `import`  : importa a Supabase los CSV de una carpeta (por defecto
 *               Documents/spotify-csv) usando el parser del proyecto.
 *
 * Uso:
 *   bun scripts/spotify-sync.mjs login
 *   bun scripts/spotify-sync.mjs import [carpeta]
 */
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { pathToFileURL } from "node:url";

const PROFILE_DIR = path.join(os.homedir(), ".knc-spotify-profile");
const OUT_DIR = path.join(os.homedir(), ".knc-spotify");
const DEFAULT_CSV_DIR = path.join(os.homedir(), "Documents", "spotify-csv");

const command = process.argv[2] ?? "help";

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

const BRAVE_PATH = "C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe";
const BRAVE_PORT = 9222;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Abre Brave como proceso normal (no lanzado por Playwright: así Google permite
 * iniciar sesión) con depuración remota en localhost, y se conecta por CDP.
 */
async function openBraveAndConnect(startUrl) {
  const { spawn } = await import("node:child_process");
  const { chromium } = await import("playwright-core");
  ensureDir(PROFILE_DIR);
  const child = spawn(
    BRAVE_PATH,
    [
      `--remote-debugging-port=${BRAVE_PORT}`,
      "--remote-allow-origins=*",
      `--user-data-dir=${PROFILE_DIR}`,
      "--no-first-run",
      "--no-default-browser-check",
      startUrl,
    ],
    { detached: true, stdio: "ignore" },
  );
  child.unref();

  let up = false;
  for (let i = 0; i < 60; i += 1) {
    await sleep(500);
    try {
      const res = await fetch(`http://127.0.0.1:${BRAVE_PORT}/json/version`);
      if (res.ok) {
        up = true;
        break;
      }
    } catch {
      /* todavía no está listo */
    }
  }
  if (!up) throw new Error("Brave no abrió la depuración remota en el puerto " + BRAVE_PORT);

  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${BRAVE_PORT}`);
  const context = browser.contexts()[0] ?? (await browser.newContext());
  const page = context.pages().find((p) => p.url().includes("creators.spotify.com")) ?? context.pages()[0] ?? (await context.newPage());
  return { browser, context, page };
}

async function dumpUi(page, label) {
  ensureDir(OUT_DIR);
  const data = await page.evaluate(() => {
    const pick = (el) => ({
      tag: el.tagName.toLowerCase(),
      text: (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 90),
      aria: el.getAttribute("aria-label") || "",
      title: el.getAttribute("title") || "",
      testid: el.getAttribute("data-testid") || "",
      href: el.getAttribute("href") || "",
      type: el.getAttribute("type") || "",
    });
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
    return {
      url: location.href,
      title: document.title,
      buttons: [...document.querySelectorAll("button, [role=button]")].filter(visible).map(pick).slice(0, 200),
      links: [...document.querySelectorAll("a[href]")].filter(visible).map(pick).slice(0, 200),
      selects: [...document.querySelectorAll("select")].filter(visible).map(pick),
    };
  });
  const file = path.join(OUT_DIR, `ui-${label}.json`);
  fs.writeFileSync(file, JSON.stringify(data, null, 1));
  try {
    await page.screenshot({ path: path.join(OUT_DIR, `ui-${label}.png`), fullPage: false });
  } catch {
    /* la captura es opcional */
  }
  console.log(`[spotify-sync] estructura del panel guardada en ${file}`);
  console.log(`[spotify-sync] URL: ${data.url} · botones: ${data.buttons.length} · enlaces: ${data.links.length}`);
  return data;
}

async function loginCommand() {
  console.log("[spotify-sync] abriendo Brave con el perfil de sincronización…");
  console.log("[spotify-sync] inicia sesión en Spotify for Creators a mano; la ventana se cierra sola al detectar el panel.");
  const { browser, context, page } = await openBraveAndConnect("https://creators.spotify.com/");

  const checkLogged = async () => {
    try {
      return await page.evaluate(() => {
        const href = location.href;
        if (!href.includes("creators.spotify.com")) {
          return { logged: false, href, why: "otro dominio" };
        }
        const anchorTexts = [...document.querySelectorAll("a")]
          .filter((a) => (a.getBoundingClientRect().width || 0) > 0)
          .map((a) => (a.innerText || "").replace(/\s+/g, " ").trim().toLowerCase());
        const hasLogin = anchorTexts.some((t) => t === "log in" || t === "iniciar sesión");
        const hasPodPath = /\/(pod|dashboard|analytics|episodes|show)/.test(location.pathname);
        const bodyText = (document.body.innerText || "").toLowerCase();
        const hasPanelWords = /analytics|analítica|episodes|episodios|audience|audiencia/.test(bodyText);
        const logged = !hasLogin && (hasPodPath || (location.pathname !== "/" && hasPanelWords));
        return { logged, href, why: hasLogin ? "enlace Log in visible" : hasPodPath ? "ruta de panel" : "sin panel" };
      });
    } catch {
      return { logged: false, href: page.url(), why: "página navegando" };
    }
  };

  const deadline = Date.now() + 10 * 60 * 1000;
  let logged = false;
  let stable = 0;
  let lastNote = "";
  while (Date.now() < deadline) {
    await sleep(2500);
    if (context.pages().length === 0) break;
    const state = await checkLogged();
    if (state.href !== lastNote) {
      lastNote = state.href;
      console.log(`[spotify-sync] ahora en: ${state.href} (${state.why})`);
    }
    if (state.logged) {
      stable += 1;
      if (stable >= 2) {
        logged = true;
        break;
      }
    } else {
      stable = 0;
    }
  }

  if (!logged) {
    console.error("[spotify-sync] no se detectó el panel tras iniciar sesión; reintenta.");
    await browser.close();
    process.exit(1);
  }

  try {
    await page.waitForLoadState("networkidle", { timeout: 15000 });
  } catch {
    /* si tarda, seguimos con lo cargado */
  }
  await dumpUi(page, "dashboard");
  await browser.close();
}

async function importCommand() {
  const dir = process.argv[3] ? path.resolve(process.argv[3]) : DEFAULT_CSV_DIR;
  if (!fs.existsSync(dir)) {
    console.error(`[spotify-sync] no existe la carpeta ${dir}`);
    process.exit(1);
  }
  const names = fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith(".csv"));
  if (names.length === 0) {
    console.error("[spotify-sync] no hay CSV en la carpeta");
    process.exit(1);
  }
  const files = names.map((name) => {
    const full = path.join(dir, name);
    return {
      name,
      text: fs.readFileSync(full, "utf8"),
      mtimeMs: fs.statSync(full).mtimeMs,
    };
  });
  const root = process.cwd();
  const imp = await import(pathToFileURL(path.join(root, "src/lib/analytics/spotify-import.ts")).href);
  const storeMod = await import(pathToFileURL(path.join(root, "src/lib/analytics/store.ts")).href);
  const envMod = await import(pathToFileURL(path.join(root, "src/lib/analytics/env.ts")).href);
  const parsed = imp.parseSpotifyCsvFiles(files);
  const store = storeMod.getStore(envMod.serverEnv());
  if (!store) {
    console.error("[spotify-sync] falta configuración de Supabase en el entorno (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY).");
    process.exit(1);
  }
  await store.upsertDaily(parsed.daily);
  await store.upsertPeriodExtras(parsed.periodWindows);
  await store.upsertPosts(parsed.posts);
  await store.upsertDemographics(parsed.demographics);
  await store.setPlatformStatus({
    platform: "spotify",
    state: "ok",
    source: "manual",
    lastUpdated: new Date().toISOString(),
    message: parsed.statusMessage,
  });
  const skipped = parsed.files.filter((f) => f.error);
  console.log(
    `[spotify-sync] importados ${files.length - skipped.length} CSV: ${parsed.daily.length} filas diarias, ${parsed.posts.length} episodios, ${parsed.demographics.length} filas de demografía, ${parsed.periodWindows.length} ventanas.`,
  );
  if (skipped.length) console.log("[spotify-sync] omitidos:", skipped.map((f) => `${f.name} (${f.error})`).join(", "));
}

async function exploreCommand() {
  const url = process.argv[3];
  const label = process.argv[4] ?? "explore";
  if (!url) {
    console.error("Uso: node scripts/spotify-sync.mjs explore <url> [etiqueta]");
    process.exit(1);
  }
  console.log("[spotify-sync] abriendo Brave y cargando", url);
  const { browser, page } = await openBraveAndConnect("about:blank");
  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
    try {
      await page.waitForLoadState("networkidle", { timeout: 20000 });
    } catch {
      /* seguimos con lo cargado */
    }
    await dumpUi(page, label);
  } finally {
    await browser.close();
  }
}

async function probeCommand() {
  const showId = process.argv[3] ?? "5bDQAbJUSdfHYdii8A8eX0";
  const base = `https://creators.spotify.com/analytics/show/${showId}/overview`;
  const { browser, page } = await openBraveAndConnect("about:blank");
  try {
    await page.goto(base, { waitUntil: "domcontentloaded", timeout: 60000 });
    try {
      await page.waitForLoadState("networkidle", { timeout: 20000 });
    } catch {}

    // 1) Opciones del selector de fechas
    const rangeBtn = page.getByRole("button", { name: "Select date range" }).first();
    await rangeBtn.click();
    await sleep(1200);
    const options = await page.evaluate(() =>
      [...document.querySelectorAll("[role=option], [role=menuitem], [role=menuitemradio], [role=listbox] *")]
        .filter((e) => (e.getBoundingClientRect().width || 0) > 0)
        .map((e) => (e.innerText || "").replace(/\s+/g, " ").trim())
        .filter((t) => t && t.length < 60),
    );
    console.log("[probe] opciones de rango:", JSON.stringify([...new Set(options)]));
    await page.keyboard.press("Escape");
    await sleep(500);

    // 2) Exportar de la gráfica principal
    const dir = path.join(OUT_DIR, "downloads");
    ensureDir(dir);
    const dlPromise = page.waitForEvent("download", { timeout: 25000 }).catch(() => null);
    await page.getByRole("button", { name: "Exportar" }).first().click();
    const dl = await dlPromise;
    if (!dl) {
      console.log("[probe] no hubo descarga automática tras Exportar; mirando la página…");
      await sleep(1500);
      console.log("[probe] URL ahora:", page.url());
      const txt = await page.evaluate(() => document.body.innerText.slice(0, 500));
      console.log("[probe] texto:", txt.replace(/\n+/g, " | ").slice(0, 400));
    } else {
      const file = path.join(dir, dl.suggestedFilename());
      await dl.saveAs(file);
      const content = fs.readFileSync(file, "utf8");
      console.log("[probe] descargado:", dl.suggestedFilename(), "(" + content.length + " bytes)");
      console.log("[probe] cabecera:", content.split(/\r?\n/).slice(0, 2).join(" ¶ ").slice(0, 300));
    }
  } finally {
    await browser.close();
  }
}

async function waitIdle(page) {
  try {
    await page.waitForLoadState("networkidle", { timeout: 15000 });
  } catch {
    /* seguimos */
  }
}

async function setRange(page, label) {
  const btn = page.getByRole("button", { name: "Select date range" }).first();
  if (!(await btn.count())) return false;
  await btn.click().catch(() => {});
  await sleep(900);
  const opt = page.getByText(label, { exact: true }).first();
  if (await opt.count()) {
    await opt.click().catch(() => {});
    await waitIdle(page);
    await sleep(800);
    return true;
  }
  await page.keyboard.press("Escape").catch(() => {});
  return false;
}

async function downloadCommand() {
  const showId = process.argv[3] ?? "5bDQAbJUSdfHYdii8A8eX0";
  const destDir = process.argv[4] ? path.resolve(process.argv[4]) : DEFAULT_CSV_DIR;
  ensureDir(destDir);
  console.log("[spotify-sync] abriendo Brave y descargando CSV desde las analíticas…");
  const { browser, page } = await openBraveAndConnect("about:blank");
  const downloaded = [];
  const saveDownload = async (dl) => {
    const name = dl.suggestedFilename();
    const file = path.join(destDir, name);
    await dl.saveAs(file);
    downloaded.push(name);
    console.log(`[spotify-sync] descargado: ${name}`);
  };
  try {
    await page.goto(`https://creators.spotify.com/analytics/show/${showId}/overview`, {
      waitUntil: "domcontentloaded",
      timeout: 60000,
    });
    await waitIdle(page);
    await setRange(page, "Desde el inicio");
    const tabs = ["Descripción general", "Audiencia", "Descubrimiento", "Interacción"];
    for (const tab of tabs) {
      const tabBtn = page.getByRole("tab", { name: tab, exact: true }).first();
      if (await tabBtn.count()) {
        await tabBtn.click().catch(() => {});
        await sleep(1500);
        await waitIdle(page);
        console.log(`[spotify-sync] pestaña «${tab}» → ${page.url()}`);
      } else {
        console.log(`[spotify-sync] no encontré la pestaña «${tab}»`);
      }
      await setRange(page, "Desde el inicio");
      // Algunos cuadros se cargan al hacer scroll: bajamos por la página.
      for (let y = 0; y < 6; y += 1) {
        await page.mouse.wheel(0, 900).catch(() => {});
        await sleep(400);
      }
      const exports = page.getByRole("button", { name: "Exportar" });
      const count = await exports.count();
      console.log(`[spotify-sync] pestaña «${tab}»: ${count} botones Exportar`);
      for (let i = 0; i < count; i += 1) {
        const btn = exports.nth(i);
        if (!(await btn.isVisible().catch(() => false))) continue;
        const dlPromise = page.waitForEvent("download", { timeout: 20000 }).catch(() => null);
        await btn.click().catch(() => {});
        const dl = await dlPromise;
        if (dl) await saveDownload(dl);
        else console.log(`[spotify-sync] botón Exportar ${i + 1} de «${tab}» sin descarga`);
        await sleep(600);
      }
    }
  } finally {
    await browser.close();
  }
  console.log(`[spotify-sync] terminado: ${downloaded.length} CSV en ${destDir}`);
}

if (command === "download") {
  await downloadCommand();
} else if (command === "login") {
  await loginCommand();
} else if (command === "explore") {
  await exploreCommand();
} else if (command === "probe") {
  await probeCommand();
} else if (command === "import") {
  await importCommand();
} else {
  console.log("Uso: node scripts/spotify-sync.mjs login | explore <url> | probe [showId] | import [carpeta]");
}
