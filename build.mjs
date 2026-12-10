// Sestaví stránku s poledním menu a uloží ji do složky _site (tu pak GitHub zveřejní).
// Spouští ho GitHub Actions podle rozvrhu v .github/workflows/menu.yml.
import fs from "node:fs";
import crypto from "node:crypto";

const OD = 6, DO = 12; // menu se stahuje jen mezi 6:00 a 12:00 pražského času

// Worker kód počítá s Cloudflare cache – tady ji nahradíme prázdnou
globalThis.caches = { default: { match: async () => undefined, put: async () => {} } };
const worker = (await import("./menu.mjs")).default;

const prague = Object.fromEntries(
  new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Prague", hour: "2-digit", minute: "2-digit", day: "numeric", hour12: false })
    .formatToParts(new Date()).map((p) => [p.type, p.value])
);
const hour = +prague.hour % 24, minute = +prague.minute, day = +prague.day;
const force = process.env.FORCE === "true";
const out = (k, v) => process.env.GITHUB_OUTPUT && fs.appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${v}\n`);

// jednou měsíčně prázdný commit, aby GitHub rozvrh po 60 dnech nevypnul
out("keepalive", day === 1 && hour === OD && minute < 15 ? "true" : "false");

if (!force && (hour < OD || hour >= DO)) {
  console.log(`Je ${hour}:${String(minute).padStart(2, "0")} – mimo okno ${OD}–${DO} h, stránka zůstává beze změny.`);
  out("skip", "true");
  process.exit(0);
}

const res = await worker.fetch(new Request("https://localhost/?refresh=1"), {}, { waitUntil() {} });
let html = await res.text();

// adresa webu na GitHub Pages (pro obrázek v náhledu odkazu)
const owner = (process.env.GITHUB_REPOSITORY_OWNER || "jidelny").toLowerCase();
const repo = (process.env.GITHUB_REPOSITORY || "").split("/")[1] || `${owner}.github.io`;
const base = repo.toLowerCase() === `${owner}.github.io` ? `https://${owner}.github.io/` : `https://${owner}.github.io/${repo}/`;
// otisk obrázku v adrese – když se og.png změní, aplikace si stáhnou nový místo uloženého
const ogHash = fs.existsSync("og.png") ? crypto.createHash("md5").update(fs.readFileSync("og.png")).digest("hex").slice(0, 8) : "1";
html = html
  .replaceAll("https://jidelny.github.io/og.png", `${base}og.png?v=${ogHash}`)
  .replaceAll("https://jidelny.github.io/", base)
  .replace(/ · <a href="\?refresh=1">načíst znovu<\/a>/, "")
  .replace("<head>", `<head>\n<meta property="og:url" content="${base}">\n<meta property="og:type" content="website">\n<link rel="apple-touch-icon" href="logo.png">`);

fs.rmSync("_site", { recursive: true, force: true });
fs.mkdirSync("_site");
fs.writeFileSync("_site/index.html", html);
for (const f of ["og.png", "logo.png", "logo.svg"]) if (fs.existsSync(f)) fs.copyFileSync(f, `_site/${f}`);
console.log(`Hotovo: ${html.length} znaků, adresa ${base}`);
out("skip", "false");
