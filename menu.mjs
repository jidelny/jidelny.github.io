// Polední menu – Cloudflare Worker
// Stahuje denní menu z několika restaurací a zobrazí dnešní nabídku na jedné stránce.
// Nasazení: Cloudflare dashboard → Workers & Pages → Create → Worker → Edit code → vložit tento soubor → Deploy.

const VERSION = "2026-12-10-gh"; // zobrazuje se v patičce
const OG_IMAGE = "https://jidelny.github.io/og.png"; // obrázek pro náhled odkazu (leží na GitHubu)
const LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"> <circle cx="32" cy="32" r="30" fill="#c4532d"/> <circle cx="32" cy="32" r="19" fill="none" stroke="#fff" stroke-width="3" opacity=".9"/> <circle cx="32" cy="32" r="12.5" fill="#fff" opacity=".18"/> <g fill="#fff">  <rect x="13.2" y="16" width="2" height="9" rx="1"/>  <rect x="16.6" y="16" width="2" height="9" rx="1"/>  <rect x="20" y="16" width="2" height="9" rx="1"/>  <path d="M13.2 24h8.8v1.5a4.4 4.4 0 0 1-3 4.2V47a1.4 1.4 0 0 1-2.8 0V29.7a4.4 4.4 0 0 1-3-4.2z"/>  <path d="M47.5 16c-3.2 1.2-4.8 5.2-4.8 10.5 0 3 1 4.6 2.6 5V47a1.4 1.4 0 0 0 2.8 0V16.6c0-.5-.3-.7-.6-.6z"/> </g></svg>`;
const LOGO_FAVICON = "data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A//www.w3.org/2000/svg%22%20viewBox%3D%220%200%2064%2064%22%3E%20%3Ccircle%20cx%3D%2232%22%20cy%3D%2232%22%20r%3D%2230%22%20fill%3D%22%23c4532d%22/%3E%20%3Ccircle%20cx%3D%2232%22%20cy%3D%2232%22%20r%3D%2219%22%20fill%3D%22none%22%20stroke%3D%22%23fff%22%20stroke-width%3D%223%22%20opacity%3D%22.9%22/%3E%20%3Ccircle%20cx%3D%2232%22%20cy%3D%2232%22%20r%3D%2212.5%22%20fill%3D%22%23fff%22%20opacity%3D%22.18%22/%3E%20%3Cg%20fill%3D%22%23fff%22%3E%20%20%3Crect%20x%3D%2213.2%22%20y%3D%2216%22%20width%3D%222%22%20height%3D%229%22%20rx%3D%221%22/%3E%20%20%3Crect%20x%3D%2216.6%22%20y%3D%2216%22%20width%3D%222%22%20height%3D%229%22%20rx%3D%221%22/%3E%20%20%3Crect%20x%3D%2220%22%20y%3D%2216%22%20width%3D%222%22%20height%3D%229%22%20rx%3D%221%22/%3E%20%20%3Cpath%20d%3D%22M13.2%2024h8.8v1.5a4.4%204.4%200%200%201-3%204.2V47a1.4%201.4%200%200%201-2.8%200V29.7a4.4%204.4%200%200%201-3-4.2z%22/%3E%20%20%3Cpath%20d%3D%22M47.5%2016c-3.2%201.2-4.8%205.2-4.8%2010.5%200%203%201%204.6%202.6%205V47a1.4%201.4%200%200%200%202.8%200V16.6c0-.5-.3-.7-.6-.6z%22/%3E%20%3C/g%3E%3C/svg%3E";
const CACHE_MINUTES = 15; // jak často stahovat menu během okna
const REFRESH_FROM = 6;   // od kolika hodin se menu stahuje (pražský čas)
const REFRESH_TO = 12;    // do kolika hodin; po zbytek dne se ukazuje poslední stažená verze

const SOURCES = [
  {
    id: "sabroso",
    name: "Sabroso",
    url: "https://sabroso.cz/",
    link: "https://sabroso.cz/#dennimenu",
    hours: "11:00–15:00",
    parse: parseSabroso,
  },
  {
    id: "vinice",
    name: "Jídelna Vinice",
    url: "https://www.jidelnavinice.cz/",
    link: "https://www.jidelnavinice.cz/",
    hours: "8:00–14:00", // podle jejich webu (Po–Pá); pokud na webu najde jinou, použije tu
    parse: parseVinice,
  },
  {
    id: "vidlicky",
    name: "Vidličky a nože",
    url: "https://www.vidlickyanoze.com/poledn%C3%AD-menu",
    link: "https://www.vidlickyanoze.com/poledn%C3%AD-menu",
    hours: "11:00–14:30",
    parse: parseWeekly,
  },
  {
    id: "gutovka",
    name: "Gutovka",
    url: "https://restauracegutovka.cz/tydenni-menu/",
    link: "https://restauracegutovka.cz/tydenni-menu/",
    hours: "11:00–14:30",
    parse: parseGutovka,
  },
];

const DAY_NAMES = ["neděle", "pondělí", "úterý", "středa", "čtvrtek", "pátek", "sobota"];
const DAY_KEYS = ["nedele", "pondeli", "utery", "streda", "ctvrtek", "patek", "sobota"];
const END_MARKERS = [
  "copyright", "©", "vsechna prava", "kontaktujte", "rezervace", "cookies",
  "jidelni listek", "novinka", "podavame kazdy", "seznam alergenu", "sledujte nas",
  "objednat", "rozvoz", "vanocni menu",
];

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/debug") return debugResponse(url);
    if (url.pathname !== "/") return new Response("Not found", { status: 404 });

    const today = pragueToday();
    const cache = caches.default;
    const cacheKey = new Request(`${url.origin}/__menu-cache/${today.iso}`);
    const refresh = url.searchParams.has("refresh");
    const inWindow = today.hour >= REFRESH_FROM && today.hour < REFRESH_TO;

    // Mimo okno 6–12 h se menu znovu nestahuje, ukáže se poslední stažená verze z dneška.
    // V okně se stahuje nejvýš jednou za CACHE_MINUTES.
    const store = makeStore(env, url.origin);
    if (!refresh) {
      const hit = await store.get(today.iso);
      if (hit && (!inWindow || Date.now() - hit.fetchedAt < CACHE_MINUTES * 60 * 1000)) {
        return htmlResponse(hit.html);
      }
    }

    const results = await Promise.all(SOURCES.map((s) => loadSource(s, today)));
    const html = renderPage(results, today);
    ctx.waitUntil(store.put(today.iso, html));
    return htmlResponse(html);
  },
};

// /debug?src=sabroso – ukáže výřez zdrojového HTML kolem menu (pro ladění parserů)
async function debugResponse(url) {
  const id = url.searchParams.get("src") || "sabroso";
  const src = SOURCES.find((x) => x.id === id);
  if (!src) return new Response("neznámý zdroj", { status: 404 });
  const res = await fetch(src.url, { headers: { "user-agent": "Mozilla/5.0 (compatible; PoledniMenuBot/1.0)" } });
  const raw = stripDataUris(await res.text());
  const out = [`HTTP ${res.status}, délka bez obrázků ${raw.length}`];
  // skripty: adresy a začátek obsahu (jídelníček může být v datech skriptu)
  for (const m of raw.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const srcAttr = (m[1].match(/src=["']([^"']+)/) || [])[1];
    const body = m[2].trim();
    out.push(`===== SCRIPT ${srcAttr || "(vložený)"} – ${body.length} znaků =====\n${body.slice(0, 6000)}`);
  }
  // HTML bez skriptů a stylů
  const html = raw.replace(/<(script|style|noscript|svg)\b[\s\S]*?<\/\1>/gi, "").replace(/\s+/g, " ");
  const anchors = [...html.matchAll(/id=["'](menu|listek|dennimenu)["']|denn(?:í|&iacute;)\s*menu|co u n(?:á|&aacute;)s dostanete|\d{2,4}\s*(?:K(?:č|&ccaron;)|,-)/gi)].map((m) => m.index);
  let last = -1e9;
  for (const i of anchors) {
    if (i < last + 7000) continue;
    last = i;
    out.push(`===== HTML od pozice ${i} =====\n` + html.slice(Math.max(0, i - 300), i + 7000));
    if (out.length > 12) break;
  }
  return new Response(out.join("\n\n"), { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
}

// vložené obrázky (data:image/...;base64,...) zabírají stovky kB – pryč dřív, než se cokoli zpracuje
function stripDataUris(html) {
  return html.replace(/data:[a-z]+\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=\s]+/gi, "data:");
}

function htmlResponse(html) {
  // prohlížeč si stránku drží max. 5 minut, aby se nová data ukázala brzy
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300" } });
}

// Úložiště staženého menu: Workers KV (vazba MENU), jinak Cache API (to na *.workers.dev nefunguje).
function makeStore(env, origin) {
  if (env && env.MENU) {
    return {
      async get(day) {
        const v = await env.MENU.get(`menu:${day}`, "json");
        return v && v.html ? v : null;
      },
      put: (day, html) => env.MENU.put(`menu:${day}`, JSON.stringify({ html, fetchedAt: Date.now() }), { expirationTtl: 2 * 86400 }),
    };
  }
  const key = (day) => new Request(`${origin}/__menu-cache/${day}`);
  return {
    async get(day) {
      const res = await caches.default.match(key(day));
      if (!res) return null;
      return { html: await res.text(), fetchedAt: Number(res.headers.get("x-fetched-at") || 0) };
    },
    put: (day, html) => caches.default.put(key(day), new Response(html, {
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=86400", "x-fetched-at": String(Date.now()) },
    })),
  };
}


// ---------- stahování ----------

async function loadSource(source, today) {
  if (source.type === "facebook") return { source, facebook: true };
  if (today.dow === 0 || today.dow === 6) return { source, weekend: true };
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(source.url, {
      signal: controller.signal,
      headers: {
        "user-agent": "Mozilla/5.0 (compatible; PoledniMenuBot/1.0)",
        "accept-language": "cs-CZ,cs;q=0.9",
      },
      cf: { cacheTtl: CACHE_MINUTES * 60, cacheEverything: true },
    });
    clearTimeout(timer);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const html = stripDataUris(await res.text());
    const lines = htmlToLines(html);
    const parsed = source.parse(lines, today, html);
    return { source, ...parsed };
  } catch (err) {
    return { source, error: `Nepodařilo se načíst (${err.message || err})` };
  }
}

// ---------- převod HTML na řádky textu ----------

function htmlToLines(html) {
  let s = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|template|head)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/(td|th)>/gi, " ")
    .replace(/<(br|hr)\b[^>]*>/gi, "\n")
    .replace(/<\/(p|div|h[1-6]|li|tr|section|article|header|footer|ul|ol|table)>/gi, "\n")
    .replace(/<(p|div|h[1-6]|li|tr|section|article|header|footer|ul|ol|table|button|nav|aside)\b[^>]*>/gi, "\n")
    .replace(/<\/(button|nav|aside)>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  s = decodeEntities(s)
    .replace(/[️⃣​‍]/g, "") // emoji číslice "9️⃣" → "9"
    .replace(/ /g, " ");
  return s
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

const NAMED_ENTITIES = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", shy: "", ensp: " ", emsp: " ", thinsp: " ",
  ndash: "–", mdash: "—", hellip: "…", bdquo: "„", ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’", sbquo: "‚",
  laquo: "«", raquo: "»", middot: "·", bull: "•", deg: "°", times: "×", divide: "÷", frac12: "½", frac14: "¼", frac34: "¾",
  euro: "€", copy: "©", reg: "®", trade: "™", sect: "§", para: "¶", plusmn: "±", minus: "−", prime: "′", Prime: "″",
  aacute: "á", Aacute: "Á", eacute: "é", Eacute: "É", iacute: "í", Iacute: "Í", oacute: "ó", Oacute: "Ó",
  uacute: "ú", Uacute: "Ú", yacute: "ý", Yacute: "Ý", ecaron: "ě", Ecaron: "Ě", scaron: "š", Scaron: "Š",
  ccaron: "č", Ccaron: "Č", rcaron: "ř", Rcaron: "Ř", zcaron: "ž", Zcaron: "Ž", ncaron: "ň", Ncaron: "Ň",
  dcaron: "ď", Dcaron: "Ď", tcaron: "ť", Tcaron: "Ť", uring: "ů", Uring: "Ů", lacute: "ĺ", Lacute: "Ĺ",
  racute: "ŕ", Racute: "Ŕ", lcaron: "ľ", Lcaron: "Ľ", ocirc: "ô", Ocirc: "Ô",
  auml: "ä", Auml: "Ä", ouml: "ö", Ouml: "Ö", uuml: "ü", Uuml: "Ü", euml: "ë", Euml: "Ë", iuml: "ï", szlig: "ß",
  agrave: "à", Agrave: "À", egrave: "è", Egrave: "È", igrave: "ì", ograve: "ò", ugrave: "ù",
  acirc: "â", ecirc: "ê", icirc: "î", ucirc: "û", atilde: "ã", ntilde: "ñ", Ntilde: "Ñ", otilde: "õ",
  ccedil: "ç", Ccedil: "Ç", aring: "å", Aring: "Å", aelig: "æ", oslash: "ø", Oslash: "Ø",
  iexcl: "¡", iquest: "¿", cent: "¢", pound: "£", yen: "¥", micro: "µ", ordm: "º", ordf: "ª",
};
function decodeEntities(s) {
  // dvakrát: některé weby mají entity zakódované dvojitě (&amp;iacute;)
  for (let k = 0; k < 2; k++) {
    s = s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, e) => {
      if (e[0] === "#") {
        const code = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
      }
      return NAMED_ENTITIES[e] ?? NAMED_ENTITIES[e.toLowerCase()] ?? m;
    });
  }
  return s;
}

const norm = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

// ---------- pomocné funkce pro parsování ----------

function dayHeadingIndex(line) {
  if (line.length > 40) return -1;
  const n = norm(line);
  for (let i = 1; i <= 5; i++) {
    if (new RegExp(`^${DAY_KEYS[i]}\\b`).test(n) && !hasPrice(line)) return i;
  }
  return -1;
}

const isEnd = (line) => {
  if (line.length > 80) return false;
  const n = norm(line);
  return END_MARKERS.some((m) => n.includes(m));
};

const PRICE_RE = /\s*[–-]?\s*(\d{2,4}\s*(?:,-+\s*Kč|,[-–]+|Kč)(?:\s*\/\s*\d{2,4}\s*(?:,-+|Kč)?)?)\s*$/i;
const hasPrice = (line) => PRICE_RE.test(line);

function toItems(lines) {
  return lines
    .filter((l) => l.length > 2)
    .map((l) => {
      const m = l.match(PRICE_RE);
      if (!m) return { text: l, price: "", heading: l.length < 40 };
      return { text: l.slice(0, m.index).replace(/[\s–-]+$/, ""), price: m[1].replace(/\s+/g, " ") };
    });
}

function extractDay(lines, dow, maxLines = 25) {
  const start = lines.findIndex((l) => dayHeadingIndex(l) === dow);
  if (start === -1) return null;
  const out = [];
  for (let i = start + 1; i < lines.length && out.length < maxLines; i++) {
    if (dayHeadingIndex(lines[i]) !== -1 || isEnd(lines[i])) break;
    out.push(lines[i]);
  }
  return out;
}

function checkWeekRange(lines, today) {
  const re = /(\d{1,2})\.\s*(\d{1,2})\.\s*(?:\d{4})?\s*[–—-]\s*(\d{1,2})\.\s*(\d{1,2})\./;
  for (const l of lines) {
    const m = l.match(re);
    if (!m) continue;
    const y = today.year;
    const start = new Date(Date.UTC(y, +m[2] - 1, +m[1]));
    let end = new Date(Date.UTC(y, +m[4] - 1, +m[3]));
    if (end < start) end = new Date(Date.UTC(y + 1, +m[4] - 1, +m[3]));
    const t = new Date(Date.UTC(y, today.month - 1, today.day));
    // ošetření přelomu roku (menu z prosince, dnes leden)
    const inRange = (t >= start && t <= end) ||
      (() => { const t2 = new Date(Date.UTC(y + 1, today.month - 1, today.day)); return t2 >= start && t2 <= end; })() ||
      (() => { const s0 = new Date(Date.UTC(y - 1, +m[2] - 1, +m[1])); const e0 = new Date(Date.UTC(end < start ? y : y - 1, +m[4] - 1, +m[3])); return t >= s0 && t <= e0; })();
    return { label: `${m[1]}. ${m[2]}. – ${m[3]}. ${m[4]}.`, stale: !inRange };
  }
  return null;
}

// ---------- parsery jednotlivých webů ----------

// Týdenní menu rozdělené podle dnů (Vidličky a nože, obecně i Jídelna Vinice)
function parseWeekly(lines, today) {
  const range = checkWeekRange(lines.slice(0, 400), today);
  const day = extractDay(lines, today.dow);
  if (!day || !day.length) {
    return { error: "Dnešní menu se nepodařilo na stránce najít." };
  }
  let items = toItems(day);
  if (!items.some((it) => it.heading && !it.price)) {
    const soups = items.filter((it) => it.price.includes("/"));
    const rest = items.filter((it) => !it.price.includes("/"));
    if (soups.length && rest.length) {
      items = [{ text: soups.length > 1 ? "Polévky" : "Polévka", heading: true }, ...soups, { text: "Hlavní jídla", heading: true }, ...rest];
    }
  }
  return {
    items,
    note: range ? `Týden ${range.label}` : "",
    stale: range?.stale,
  };
}

// Gutovka: polévky na celý týden + dnešní den
function parseGutovka(lines, today) {
  const headerIdx = lines.findIndex((l) => norm(l).includes("tydenni obedove menu"));
  const base = headerIdx === -1 ? 0 : headerIdx;
  const range = checkWeekRange(lines.slice(base, base + 5), today);
  const firstDay = lines.findIndex((l, i) => i > base && dayHeadingIndex(l) !== -1);
  const soups = headerIdx !== -1 && firstDay !== -1
    ? lines.slice(headerIdx + 1, firstDay).filter((l) => hasPrice(l) && !norm(l).includes("novinka"))
    : [];
  const day = extractDay(lines, today.dow);
  if (!day || !day.length) return { error: "Dnešní menu se nepodařilo na stránce najít." };
  const items = [];
  if (soups.length) items.push({ text: "Polévky (celý týden)", heading: true }, ...toItems(soups), { text: "Hlavní jídla", heading: true });
  items.push(...toItems(day));
  return { items, note: range ? `Týden ${range.label}` : "", stale: range?.stale };
}

// Záložní varianta: "Menu dne" → den → štítky Polévka / Hlavní / Nápoj, alergeny, společná cena menu
// Otevírací doba z textu stránky, např. "Po–Pá 7:00–15:00" nebo "Otevírací doba" → "10:30 – 14:00"
function findHours(lines) {
  const RANGE = /(\d{1,2}[:.]\d{2})\s*(?:-|–|—|až|do)\s*(\d{1,2}[:.]\d{2})/;
  const fmt = (m, prefix = "") => `${prefix}${m[1].replace(".", ":")}–${m[2].replace(".", ":")}`;
  for (const l of lines) {
    const n = norm(l);
    const d = n.match(/\b(po|pondeli)\s*(?:-|–|—|az)\s*(pa|patek)\b/);
    const m = l.match(RANGE);
    if (d && m && l.length < 80) return fmt(m);
  }
  const idx = lines.findIndex((l) => /oteviraci doba|provozni doba|vydej obedu|obedy/.test(norm(l)));
  if (idx !== -1) {
    for (const l of lines.slice(idx, idx + 4)) { const m = l.match(RANGE); if (m) return fmt(m); }
  }
  return "";
}

// Jídelna Vinice: jídelníček je ve skriptu stránky jako  const MENU = {"Polévka":[{"nazev":…,"cena":"30,-"}], …};
function parseViniceJson(html) {
  const i = html.search(/\bMENU\s*=\s*\{/);
  if (i === -1) return null;
  const start = html.indexOf("{", i);
  // najít odpovídající uzavírací závorku (s ohledem na řetězce)
  let depth = 0, inStr = false, esc = false, end = -1;
  for (let k = start; k < html.length; k++) {
    const c = html[k];
    if (inStr) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) { end = k; break; }
  }
  if (end === -1) return null;
  let data;
  try { data = JSON.parse(html.slice(start, end + 1)); } catch { return null; }
  const items = [];
  for (const [cat, list] of Object.entries(data)) {
    if (!Array.isArray(list) || VINICE_SKIP.some((x) => norm(cat).startsWith(x))) continue;
    const dishes = list
      .filter((j) => j && j.nazev && j.cena)
      .map((j) => ({ text: String(j.nazev).replace(/\s+/g, " ").replace(/,(?=\S)/g, ", ").trim(), price: String(j.cena).replace(/\s*Kč\s*$/i, "").trim() }));
    if (dishes.length) items.push({ text: cat, heading: true }, ...dishes);
  }
  if (!items.length) return null;
  return { items, note: "", fresh: true };
}

// Jídelna Vinice: "Jídelníček – Co u nás dostanete" (záložky Polévka / Hlavní jídlo / Specialita / Dezerty)
// Když jídelníček nenajde, zkusí blok "Menu dne".
const VINICE_SKIP = ["snidane"]; // kategorie, které se v přehledu nezobrazí (snídaně & svačiny)
function parseVinice(lines, today, html = "") {
  const r = parseViniceJson(html) || parseViniceJidelnicek(lines) || parseViniceMenuDne(lines, today);
  const hours = findHours(lines);
  return hours ? { ...r, hours } : r;
}

function parseViniceJidelnicek(lines) {
  // nadpis sekce (ne odkaz "Jídelníček" v navigaci)
  let anchor = lines.findIndex((l) => norm(l) === "co u nas dostanete");
  if (anchor === -1) anchor = lines.findLastIndex((l) => norm(l) === "jidelnicek");
  if (anchor === -1) return null;
  const CAT = /^(snidane.*|svaciny|polevk[ay]|hlavni jidl[oa]|specialit[ay]|dezert[y]?|moucnik[y]?|salat[y]?|napoj[e]?|prilohy?)$/;
  const STOP = /^(dnes varime|menu dne|cena menu|dobre vedet|byli jste|kontakt|oteviraci doba|kde nas najdete|rezervace)/;
  const PURE_PRICE = /^(\d{2,4})\s*(?:,-+|,[-–]+|Kč|,-+\s*Kč)$/i;

  const items = [];
  let last = null, skipping = false, pending = null, run = [];
  for (let i = anchor + 1; i < lines.length && i < anchor + 150; i++) {
    const l = lines[i];
    const n = norm(l);
    if (STOP.test(n) || isEnd(l)) break;
    if (CAT.test(n)) {
      // Řada záložek (Snídaně, Polévka, …) + nadpis panelu. Nadpis kategorie bereme jen tehdy,
      // když je to jediný řádek, nebo opakuje záložku z té samé řady (= nadpis prvního panelu).
      run.push(n);
      const isHeading = run.length === 1 || run.slice(0, -1).includes(n) || (pending !== null && run.length === 2);
      pending = isHeading ? l : null;
      skipping = isHeading && VINICE_SKIP.some((k) => n.startsWith(k));
      last = null;
      continue;
    }
    run = [];
    if (/^alergeny/.test(n)) { if (last && !skipping) last.sub = l; continue; }
    const pp = l.match(PURE_PRICE);
    if (pp) { if (last && !last.price) last.price = l.replace(/\s+/g, " "); continue; }
    if (skipping) { last = null; continue; }
    if (pending) { items.push({ text: pending, heading: true }); pending = null; }
    const m = l.match(PRICE_RE);
    last = m ? { text: l.slice(0, m.index).trim(), price: m[1].replace(/\s+/g, " ") } : { text: l, price: "" };
    items.push(last);
  }
  // prázdné nadpisy pryč
  const clean = items.filter((it, k) => !it.heading || (items[k + 1] && !items[k + 1].heading));
  if (!clean.some((it) => !it.heading && it.price)) return null;
  return { items: clean, note: "", fresh: true }; // jídelníček nemá datum, bere se jako dnešní
}

function parseViniceMenuDne(lines, today) {
  let anchor = lines.findIndex((l) => norm(l) === "kompletni menu");
  if (anchor === -1) anchor = lines.findLastIndex((l) => norm(l) === "menu dne");
  const from = anchor === -1 ? 0 : anchor;
  // den (např. "Středa") – když na stránce chybí (doplňuje ho až JavaScript), začne se za nadpisem
  let dayIdx = lines.findIndex((l, i) => i >= from && i < from + 15 && dayHeadingIndex(l) !== -1);
  const menuDow = dayIdx === -1 ? today.dow : dayHeadingIndex(lines[dayIdx]);
  if (dayIdx === -1) dayIdx = from;

  const LABEL = /^(polevka|polevky|hlavni|hlavni jidlo|hlavni jidla|napoj|dezert|moucnik|salat|predkrm|priloha|vegetarian\w*|menu \d)$/;
  const STOP = /^(cena menu|cena|dobre vedet|byli jste|kontakt|oteviraci doba|kde nas najdete)/;
  const VOLUME = /^\d+([,.]\d+)?\s*(l|ml|g|kg|ks)$/i;

  const items = [];
  let last = null;
  let i = dayIdx + 1;
  for (; i < lines.length && i < dayIdx + 60; i++) {
    const l = lines[i];
    const n = norm(l);
    if (STOP.test(n) || dayHeadingIndex(l) !== -1) break;
    if (LABEL.test(n)) { items.push({ text: l, heading: true }); last = null; continue; }
    // štítek a jídlo na jednom řádku: "Polévka Kuřecí vývar 0,33 l Alergeny: …"
    const lm = l.match(/^(Polévk[ay]|Hlavní(?: jídl[oa])?|Nápoj|Dezert|Moučník|Salát)\s+(.+)$/i);
    if (lm) {
      items.push({ text: lm[1], heading: true });
      last = { text: lm[2].replace(/\s*Alergeny:.*$/i, "").trim(), price: "" };
      items.push(last);
      continue;
    }
    if (!items.length) continue; // text před prvním štítkem (Polévka/Hlavní/…) je úvod, ne jídlo
    if (/^alergeny/.test(n)) { if (last) last.sub = l; continue; }
    if (VOLUME.test(l)) { if (last) last.text += ` ${l}`; continue; }
    const m = l.match(PRICE_RE);
    last = m ? { text: l.slice(0, m.index).trim(), price: m[1] } : { text: l, price: "" };
    items.push(last);
  }

  // cena menu (např. "Cena menu" → "150" → "Kč" → "polévka + hlavní jídlo")
  let note = "";
  const priceIdx = lines.findIndex((l, k) => k >= dayIdx && /^cena menu/.test(norm(l)));
  if (priceIdx !== -1) {
    const chunk = lines.slice(priceIdx, priceIdx + 5).join(" ");
    const pm = chunk.match(/(\d{2,4})\s*(?:,-+|Kč)?/);
    if (pm) {
      const after = lines.slice(priceIdx + 1, priceIdx + 5).find((l) => /\+/.test(l));
      note = `Cena menu ${pm[1]} Kč${after ? ` (${after})` : ""}`;
    }
  }

  if (!items.some((it) => !it.heading)) return { error: "Menu dne se nepodařilo na stránce najít." };
  const stale = menuDow !== today.dow;
  return {
    items,
    note: stale ? `Na webu je menu na ${["neděli","pondělí","úterý","středu","čtvrtek","pátek","sobotu"][menuDow]}${note ? ` · ${note}` : ""}` : note,
    stale,
    fresh: !stale,
  };
}

// Sabroso: každé jídlo je jedna položka seznamu <li> (objem, název, popis, alergeny, cena),
// nadpisy sekcí a datum jsou v <h2>–<h6>. Když se struktura nenajde, použije se řádkový parser.
function parseSabroso(lines, today, html = "") {
  const fromHtml = html ? parseSabrosoHtml(html, today) : null;
  return fromHtml || parseSabrosoLines(lines, today);
}

function parseSabrosoHtml(html, today) {
  const clean = html.replace(/<!--[\s\S]*?-->/g, " ").replace(/<(script|style|noscript|svg)\b[\s\S]*?<\/\1>/gi, " ");
  const toText = (h) => decodeEntities(h.replace(/<br\b[^>]*>/gi, " ").replace(/<[^>]+>/g, " "))
    .replace(/[\uFE0F\u20E3\u200B\u200D]/g, "").replace(/\u00A0/g, " ").replace(/\s+/g, " ").trim();
  const DATE_RE = /(\d{1,2})\.\s*(\d{1,2})\./;

  // začátek: nadpis "Denní menu", za kterým brzy následuje datum
  const heads = [...clean.matchAll(/<(h[1-6])\b[^>]*>([\s\S]*?)<\/\1>/gi)];
  let startPos = -1;
  for (let k = 0; k < heads.length; k++) {
    if (!/^denni menu/.test(norm(toText(heads[k][2])))) continue;
    const near = heads.slice(k, k + 3).map((h) => toText(h[2])).join(" ");
    if (DATE_RE.test(near)) { startPos = heads[k].index; break; }
    if (startPos === -1) startPos = heads[k].index;
  }
  if (startPos === -1) return null;

  const section = clean.slice(startPos, startPos + 60000);
  const tokens = section.matchAll(/<(h[1-6])\b[^>]*>([\s\S]*?)<\/\1>|<li\b[^>]*>([\s\S]*?)<\/li>/gi);
  const items = [];
  let note = "", stale = false, dateSeen = false;
  for (const t of tokens) {
    if (t[1]) {
      const text = toText(t[2]);
      const n = norm(text);
      if (!text) continue;
      if (/^denni menu/.test(n)) continue;
      const dm = text.match(DATE_RE);
      if (dm && !dateSeen && text.length < 40) {
        dateSeen = true;
        stale = !(+dm[1] === today.day && +dm[2] === today.month);
        note = `Menu na ${dm[1]}. ${dm[2]}.`;
        continue;
      }
      if (items.length && (isEnd(text) || /^(stala nabidka|nase menu|o nas|kontakt|napoje|galerie|jidelni listek)/.test(n))) break;
      items.push({ text, heading: true });
    } else {
      let text = toText(t[3]);
      if (!text) continue;
      text = text.replace(/^\d+(?:[.,]\d+)?\s*(?:l|ml|dl|g|kg|ks)\b\s*/i, ""); // "0.33 l", "150 g"
      // cena = poslední "123 Kč" / "123,-" kdekoli v položce (za ní může být ještě emoji apod.)
      const all = [...text.matchAll(/(\d{2,4})\s*(?:Kč|,-+|,–)/gi)];
      if (!all.length) continue; // položky bez ceny (např. navigace) přeskočit
      const last = all[all.length - 1];
      // název = celý text položky bez ceny (popis může být před i za cenou)
      const name = (text.slice(0, last.index) + " " + text.slice(last.index + last[0].length))
        .replace(/\s{2,}/g, " ").replace(/^[\s–-]+|[\s–-]+$/g, "");
      if (!name) continue;
      items.push({ text: name, price: last[0].replace(/\s+/g, " ") });
    }
  }
  // prázdné nadpisy pryč
  const out = items.filter((it, k) => !it.heading || (items[k + 1] && !items[k + 1].heading));
  if (!out.some((it) => !it.heading)) return null;
  return { items: out, note, stale };
}

// Sabroso – záložní řádkový parser pod nadpisem "Denní menu"
function parseSabrosoLines(lines, today) {
  const DATE_RE = /(\d{1,2})\.\s*(\d{1,2})\./;
  const candidates = lines.map((l, i) => (/^denni menu/.test(norm(l)) ? i : -1)).filter((i) => i !== -1);
  // nadpis "Denní menu", za kterým brzy následuje datum (ne odkaz v navigaci)
  let start = candidates.find((i) => lines.slice(i, i + 4).some((l) => DATE_RE.test(l)));
  if (start === undefined) start = candidates[candidates.length - 1];
  if (start === undefined) return { error: "Denní menu se nepodařilo na stránce najít." };
  start -= 1; // zahrne i samotný nadpis do kontroly data níže, poté se odfiltruje
  const out = [];
  for (let i = start + 1; i < lines.length && out.length < 90; i++) {
    const l = lines[i];
    if (isEnd(l) || /^(stala nabidka|nase menu|o nas|kontakt|napoje|galerie)\b/.test(norm(l))) break;
    out.push(l);
  }
  // datum ve tvaru 9.12.26 nebo 9. 12.
  let note = "", stale = false;
  for (const l of out.slice(0, 5)) {
    const m = l.match(/(\d{1,2})\.\s*(\d{1,2})\.(?:\s*\d{2,4})?/);
    if (m) {
      note = `Menu na ${m[1]}. ${m[2]}.`;
      stale = !(+m[1] === today.day && +m[2] === today.month);
      break;
    }
  }
  const rows = out.filter((l) =>
    !/^denni menu/.test(norm(l)) &&
    !(l.length < 30 && !hasPrice(l) && DATE_RE.test(l))
  );
  return { items: groupDishLines(rows), note, stale };
}

// Složí jídlo z řádků ve tvaru: [objem] [název (popis)] [alergeny: …] [cena].
// Řádek bez ceny, který nenásleduje po objemu ani po rozpracovaném jídle, je nadpis sekce.
function groupDishLines(rows) {
  const AMOUNT = /^\d+(?:[.,]\d+)?\s*(?:l|ml|dl|g|kg|ks)\b\.?\s*/i;
  const PURE_PRICE = /^(\d{2,4})\s*(?:Kč|,-+|,[-–]+|,-+\s*Kč)$/i;
  const items = [];
  let cur = null; // rozpracované jídlo, čeká na cenu
  for (let l of rows) {
    const n = norm(l);
    if (/^\(?alerg/.test(n)) continue;
    if (PURE_PRICE.test(l)) {
      const target = cur || [...items].reverse().find((it) => !it.heading && !it.price);
      if (target) target.price = l.replace(/\s+/g, " ");
      cur = null;
      continue;
    }
    let startsDish = false;
    if (AMOUNT.test(l)) { l = l.replace(AMOUNT, "").trim(); startsDish = true; }
    if (startsDish) { cur = { text: "", price: "" }; items.push(cur); if (!l) continue; }
    const m = l.match(PRICE_RE);
    if (m) {
      const text = l.slice(0, m.index).replace(/[\s–-]+$/, "");
      if (cur && !cur.price) { cur.text = (cur.text + " " + text).trim(); cur.price = m[1]; }
      else items.push({ text, price: m[1] });
      cur = null;
      continue;
    }
    if (cur && !cur.price) { cur.text = (cur.text + " " + l).trim(); continue; }
    items.push({ text: l, heading: true });
  }
  const filled = items.filter((it) => it.heading || it.text);
  return filled.filter((it, k) => !it.heading || (filled[k + 1] && !filled[k + 1].heading));
}

// ---------- datum v Praze ----------

function pragueToday() {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Prague", year: "numeric", month: "numeric", day: "numeric",
      weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false,
    }).formatToParts(new Date()).map((p) => [p.type, p.value])
  );
  const dow = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday);
  const year = +parts.year, month = +parts.month, day = +parts.day;
  return {
    year, month, day, dow,
    hour: +parts.hour % 24, minute: +parts.minute,
    time: `${parts.hour}:${parts.minute}`,
    iso: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
    label: `${DAY_NAMES[dow]} ${day}. ${month}. ${year}`,
  };
}

// ---------- vykreslení stránky ----------

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// alergeny se nezobrazují: řádky "Alergeny: …" se ignorují a čísla v závorce "(1,3,7)" se odstraní
const stripAllergens = (t) => t
  .replace(/\s*\(?\s*alerg[a-zé]*\s*:?\s*(?:\d{1,2}\s*[,.;]?\s*)+\)?/gi, " ") // "alergeny: 3,7"
  .replace(/\s*\((?:\s*\d{1,2}\s*[,.;]?)+\)/g, "")                                // "(3,7)"
  .replace(/\s*Alergeny:.*$/i, "")
  .replace(/\s{2,}/g, " ").trim();

// jednotné názvy sekcí bez objemu/gramáže
const HEADINGS = [
  [/polevk|sopas?\b/, "Polévky"],
  [/vegetarian|bezmas/, "Vegetariánská jídla"],
  [/hlavni|principal/, "Hlavní jídla"],
  [/specialit/, "Speciality"],
  [/dezert|moucnik|postres/, "Dezerty"],
  [/salat|ensalad/, "Saláty"],
  [/napoj|bebida/, "Nápoje"],
];
const stripAmount = (t) => t.replace(/\s*\(?\b\d+(?:[,.]\d+)?\s*(?:l|ml|dl|g|kg)\b\)?/gi, "").trim();
function unifyHeading(t) {
  const n = norm(t);
  const hit = HEADINGS.find(([re]) => re.test(n));
  return hit ? hit[1] : stripAmount(t);
}

function renderCard(r) {
  const s = r.source;
  let body = "";
  let badge = "";
  if (r.facebook) {
    const src = `https://www.facebook.com/plugins/page.php?href=${encodeURIComponent(s.fbPage)}&tabs=timeline&width=500&height=560&small_header=true&adapt_container_width=true&hide_cover=true&show_facepile=false`;
    badge = `<span class="badge fb">Facebook</span>`;
    body = `<p class="muted">Menu vychází jen na Facebooku. Níže jsou poslední příspěvky (pokud je prohlížeč neblokuje).</p>
      <div class="fbwrap"><iframe src="${esc(src)}" loading="lazy" scrolling="no" frameborder="0" allowfullscreen="true" allow="encrypted-media" title="Facebook – ${esc(s.name)}"></iframe></div>`;
  } else if (r.weekend) {
    body = `<p class="muted">O víkendu se polední menu nepodává.</p>`;
  } else if (r.error) {
    badge = `<span class="badge err">nenačteno</span>`;
    body = `<p class="muted">${esc(r.error)}</p><p class="muted">Zkuste menu otevřít přímo na webu.</p>`;
  } else {
    if (r.stale) badge = `<span class="badge warn">neaktuální?</span>`;
    else if (r.note || r.fresh) badge = `<span class="badge ok">dnes</span>`;
    body = `<ul class="menu">${r.items.map((it) =>
      it.heading && !it.price
        ? `<li class="sub">${esc(unifyHeading(it.text))}</li>`
        : `<li><span class="dish">${esc(stripAmount(stripAllergens(it.text)))}</span>${it.price ? `<span class="price">${esc(it.price.replace(/\s+,/g, ",").replace(/,[-–]+/g, ",-"))}</span>` : ""}</li>`
    ).join("")}</ul>`;
    const price = /Cena menu [^·]*/.exec(r.note || "");
    if (price) body += `<p class="note"><strong>${esc(price[0].trim())}</strong></p>`;
    if (r.stale) body += `<p class="note">Menu na webu zřejmě ještě nebylo aktualizováno.</p>`;
  }
  return `<article class="card">
    <header><div><h2>${esc(s.name)}</h2>${(r.hours || s.hours) ? `<span class="hours">${esc(r.hours || s.hours)}</span>` : ""}</div>${badge}</header>
    ${body}
    <a class="src" href="${esc(s.link)}" target="_blank" rel="noopener">Otevřít originál →</a>
  </article>`;
}

function renderPage(results, today) {
  return `<!DOCTYPE html>
<html lang="cs">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Polední menu – ${esc(today.label)}</title>
<link rel="icon" href="${LOGO_FAVICON}">
<meta property="og:title" content="Polední menu">
<meta property="og:description" content="Dnešní obědy na jednom místě: Sabroso, Jídelna Vinice, Vidličky a nože, Gutovka.">
<meta property="og:image" content="${OG_IMAGE}">
<meta name="twitter:card" content="summary_large_image">
<style>
  :root { --bg:#f6f3ee; --card:#fff; --ink:#1f1d1a; --muted:#7a7268; --line:#e8e2d8; --accent:#c4532d; --ok:#2f7d4f; --warn:#b7791f; }
  @media (prefers-color-scheme: dark) { :root { --bg:#161513; --card:#201e1b; --ink:#f0ebe3; --muted:#a39a8e; --line:#34302a; --accent:#e9774f; --ok:#5fbf86; --warn:#e0a84a; } }
  * { box-sizing:border-box; }
  body { margin:0; font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; background:var(--bg); color:var(--ink); line-height:1.4; }
  .wrap { max-width:1280px; margin:0 auto; padding:28px 18px 48px; }
  .top { display:flex; flex-wrap:wrap; align-items:baseline; justify-content:space-between; gap:8px 20px; margin-bottom:22px; }
  h1 { font-size:clamp(26px,4vw,38px); margin:0; letter-spacing:-0.02em; }
  h1 { display:flex; align-items:center; gap:14px; }
  h1 span { color:var(--accent); }
  h1 .logo { display:inline-flex; width:clamp(34px,4.6vw,48px); height:clamp(34px,4.6vw,48px); flex:none; }
  h1 .logo svg { width:100%; height:100%; }
  .date { font-size:18px; color:var(--muted); text-transform:capitalize; }
  .grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:16px; align-items:stretch; }
  @media (max-width:680px) { .grid { grid-template-columns:1fr; } }
  .card { background:var(--card); border:1px solid var(--line); border-radius:14px; padding:18px 18px 14px; display:flex; flex-direction:column; height:100%; }
  .card header { display:flex; justify-content:space-between; align-items:flex-start; gap:10px; margin-bottom:10px; }
  h2 { font-size:19px; margin:0; }
  .hours { font-size:13px; color:var(--muted); }
  .badge { font-size:12px; font-weight:600; padding:3px 8px; border-radius:99px; white-space:nowrap; border:1px solid currentColor; }
  .badge.ok { color:var(--ok); } .badge.warn { color:var(--warn); } .badge.err { color:var(--accent); } .badge.fb { color:#3b6fd8; }
  .menu { list-style:none; margin:0; padding:0; }
  .menu li { display:flex; justify-content:space-between; gap:14px; padding:7px 0; border-bottom:1px dashed var(--line); font-size:15px; }
  .menu li:last-child { border-bottom:0; }
  .menu li.sub { display:block; font-size:13px; font-weight:800; text-transform:uppercase; letter-spacing:.08em; color:var(--accent); background:color-mix(in srgb, var(--accent) 11%, transparent); border:0; border-left:4px solid var(--accent); border-radius:6px; padding:7px 10px; margin:18px 0 4px; }
  .menu li.sub:first-child { margin-top:0; }
  .menu li:has(+ li.sub) { border-bottom:0; }
  .dish small { display:block; font-size:12px; color:var(--muted); margin-top:2px; }
  .price { font-weight:700; white-space:nowrap; font-variant-numeric:tabular-nums; }
  .note, .muted { font-size:13px; color:var(--muted); margin:10px 0 0; }
  .src { margin-top:auto; padding-top:14px; font-size:14px; color:var(--accent); text-decoration:none; font-weight:600; }
  .src:hover { text-decoration:underline; }
  .fbwrap { margin-top:10px; border-radius:10px; overflow:hidden; }
  .fbwrap iframe { width:100%; height:560px; border:0; display:block; }
  footer { margin-top:28px; font-size:13px; color:var(--muted); }
  footer a { color:inherit; }
</style>
</head>
<body>
<div class="wrap">
  <div class="top">
    <h1><span class="logo" aria-hidden="true">${LOGO_SVG}</span>Polední <span>menu</span></h1>
    <div class="date">${esc(today.label)}</div>
  </div>
  <div class="grid">
    ${results.map(renderCard).join("\n")}
  </div>
  <footer>Načteno ${esc(today.time)} · menu se obnovuje každých ${CACHE_MINUTES} minut mezi ${REFRESH_FROM}:00 a ${REFRESH_TO}:00 · <a href="?refresh=1">načíst znovu</a> · za správnost odpovídají jednotlivé restaurace · verze ${VERSION}</footer>
</div>
</body>
</html>`;
}
