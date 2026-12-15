import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { XMLParser } from "fast-xml-parser";

const TZ = "Europe/Paris";
const OUT = process.env.OUTPUT_DIR || "synthese";
const FEEDS_FILE = process.env.FEEDS_FILE || fileURLToPath(new URL("./feeds.txt", import.meta.url));
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

const dayKey = (d) => new Intl.DateTimeFormat("sv-SE", { timeZone: TZ }).format(d);
const fmt = (o) => new Intl.DateTimeFormat("fr-FR", { timeZone: TZ, ...o });
const longDay = (k) => fmt({ weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date(k + "T12:00:00Z"));
const longDate = (k) => fmt({ day: "numeric", month: "long", year: "numeric" }).format(new Date(k + "T12:00:00Z"));
const shortDate = (d) => fmt({ day: "numeric", month: "short" }).format(d);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const safeUrl = (u) => { try { const x = new URL(u); return x.protocol === "https:" ? x.href : ""; } catch { return ""; } };
const norm = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

// Période : hier par défaut (heure de Paris)
const yday = dayKey(new Date(Date.now() - 864e5));
let from = (process.env.FROM || "").trim() || yday;
let to = (process.env.TO || "").trim() || from;
for (const v of [from, to]) if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) { console.error("Date invalide :", v); process.exit(1); }
if (to < from) [from, to] = [to, from];

const feeds = fs.readFileSync(FEEDS_FILE, "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#")).map((l) => {
  const i = l.indexOf("|");
  return i < 0 ? { name: new URL(l).hostname.replace(/^www\./, ""), url: l } : { name: l.slice(0, i).trim(), url: l.slice(i + 1).trim() };
}).filter((f) => /^https?:\/\//.test(f.url));

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_", textNodeName: "#text" });
const txt = (v) => (v == null ? "" : typeof v === "object" ? String(v["#text"] ?? "") : String(v)).trim();
function linkOf(it) {
  let l = it.link;
  if (Array.isArray(l)) l = l.find((x) => x && (x["@_rel"] === "alternate" || !x["@_rel"])) || l[0];
  return l && typeof l === "object" ? (l["@_href"] || txt(l)) : txt(l);
}
function excerpt(raw) {
  let t = String(raw || "").replace(/<[^>]*>/g, " ");
  t = t.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&nbsp;/g, " ").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  t = t.replace(/\s+/g, " ").trim().replace(/(Cet article|The post|L’article|L'article)\b.{0,200}(est apparu en premier sur|appeared first on).*$/i, "").trim();
  if (t.length <= 260) return t;
  const cut = t.slice(0, 260), k = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
  return k > 80 ? cut.slice(0, k + 1) : cut.replace(/\s+\S*$/, "") + "…";
}

async function readFeed(f) {
  const r = await fetch(f.url, { headers: { "User-Agent": UA, Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml, */*" }, signal: AbortSignal.timeout(20000), redirect: "follow" });
  if (!r.ok) throw new Error("http " + r.status);
  const doc = parser.parse(await r.text());
  const raw = doc?.rss?.channel?.item ?? doc?.feed?.entry ?? doc?.["rdf:RDF"]?.item;
  if (raw === undefined) throw new Error("réponse non RSS");
  const nodes = [].concat(raw);
  const items = [];
  for (const it of nodes) {
    const d = new Date(txt(it.pubDate) || txt(it.published) || txt(it.updated) || txt(it["dc:date"]));
    if (isNaN(d)) continue;
    const k = dayKey(d);
    if (k < from || k > to) continue;
    items.push({ titre: txt(it.title), url: linkOf(it), source: f.name, extrait: excerpt(txt(it.description) || txt(it.summary) || txt(it.content)), date: d });
  }
  return { total: nodes.length, items };
}

const THEMES = [
  ["Réglementation et fiscalité", /malus|bonus|taxe|impot|decret|reglement|controle technique|permis|zfe|amende|radar|norme|euro 7|peage|carburant|assurance|gouvernement|commission europ|loi /],
  ["Électrique et batteries", /electrique|batterie|recharge|borne|hybride|autonomie|\bev\b|kwh/],
  ["Essais et nouveautés", /essai|\btest\b|prix|nouveau|nouvelle|concept|restyl|presente|devoile|gamme|serie limitee|premieres/],
  ["Industrie et marché", /usine|production|constructeur|ventes|immatricul|marche|stellantis|renault|volkswagen|ford|honda|toyota|licenci|resultats|chine|byd|tesla|salon|rachat|fusion/],
];
const themeOf = (a) => { const t = norm(a.titre + " " + a.extrait); for (const [n, re] of THEMES) if (re.test(t)) return n; return "Autres actualités"; };

const CSS = `:root{box-sizing:border-box;--bg:#eceff2;--surface:#f8f9fa;--ink:#14202b;--muted:#566574;--rule:#c9d1d8;--accent:#0f6e7a;color-scheme:light}
@media (prefers-color-scheme: dark){:root{--bg:#10171d;--surface:#17212a;--ink:#e7ecf0;--muted:#9aa9b6;--rule:#2c3a46;--accent:#5cc3cf;color-scheme:dark}}
*,*::before,*::after{box-sizing:inherit}html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font-family:Georgia,'Times New Roman',serif;font-size:1.0625rem;line-height:1.6}
main{max-width:46rem;margin:0 auto;padding:max(2rem,env(safe-area-inset-top)) max(1.25rem,env(safe-area-inset-right)) max(3rem,env(safe-area-inset-bottom)) max(1.25rem,env(safe-area-inset-left))}
h1,h2,h3,.links{font-family:'Helvetica Neue',Arial,sans-serif}
h1{font-weight:800;font-size:clamp(2rem,6vw,3.25rem);line-height:1.05;letter-spacing:-.02em;margin:0 0 .75rem}
.lede{color:var(--muted);margin:0 0 2rem}h2{font-size:1.4rem;margin:2rem 0 .75rem;padding-bottom:.4rem;border-bottom:2px solid var(--accent)}
article{background:var(--surface);border-left:4px solid var(--accent);padding:1rem 1.25rem 1.1rem;margin:0 0 1rem;border-radius:0 6px 6px 0}
h3{font-weight:700;font-size:1.1rem;line-height:1.3;margin:0 0 .5rem}article p{margin:0 0 .7rem}
.links{font-size:.92rem;margin:0}.links a{color:var(--accent);text-decoration:underline;text-underline-offset:3px;font-weight:500}.links a:focus-visible{outline:2px solid var(--accent);outline-offset:3px}
.src{color:var(--muted)}footer{color:var(--muted);font-size:.9rem;border-top:1px solid var(--rule);padding-top:1rem;margin-top:2rem}`;

function buildPage(lab, periode, groups) {
  let h = `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<title>Synthèse auto du ${esc(lab)}</title>
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Synthèse auto">
<meta name="apple-mobile-web-app-status-bar-style" content="default">
<meta name="format-detection" content="telephone=no">
<meta name="theme-color" content="#eceff2" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#10171d" media="(prefers-color-scheme: dark)">
<link rel="apple-touch-icon" sizes="180x180" href="apple-touch-icon.png">
<link rel="icon" type="image/png" href="apple-touch-icon.png">
<style>${CSS}</style>
</head>
<body>
<main>
<h1>Synthèse auto du ${esc(lab)}</h1>
<p class="lede">Les articles automobile de la période, classés par thème, avec le lien vers l’article complet.</p>
`;
  if (!groups.length) h += `<p>Aucun article trouvé pour cette période.</p>\n`;
  for (const g of groups) {
    h += `<h2>${esc(g.nom)}</h2>\n`;
    for (const a of g.items) {
      const u = safeUrl(a.url);
      h += `<article>\n<h3>${esc(a.titre)}</h3>\n${a.extrait ? `<p>${esc(a.extrait)}</p>\n` : ""}<p class="links">${u ? `<a href="${esc(u)}" target="_blank" rel="noopener">Lire l’article complet</a> ` : ""}<span class="src">${esc(a.source)} · ${esc(shortDate(a.date))}</span></p>\n</article>\n`;
    }
  }
  return h + `<footer>Extraits fournis par les flux RSS des médias, sans résumé automatique. Période : ${esc(periode)}.</footer>\n</main>\n</body>\n</html>\n`;
}

// Lecture des flux
let failed = 0;
const all = [], seen = new Set();
await Promise.all(feeds.map(async (f) => {
  try {
    const r = await readFeed(f);
    console.log(`${f.name} : ${r.items.length} article(s) sur la période, ${r.total} dans le flux.`);
    for (const a of r.items) {
      const key = safeUrl(a.url) || norm(a.titre);
      if (!a.titre || seen.has(key)) continue;
      seen.add(key); all.push(a);
    }
  } catch (e) {
    failed++;
    console.log(`::warning::${f.name} : lecture impossible (${e.name === "TimeoutError" ? "délai dépassé" : e.message}).`);
  }
}));
if (failed === feeds.length) { console.error("Aucun flux n’a pu être lu."); process.exit(1); }

all.sort((a, b) => b.date - a.date);
const map = new Map();
for (const a of all) { const t = themeOf(a); if (!map.has(t)) map.set(t, []); if (map.get(t).length < 10) map.get(t).push(a); }
const order = [...THEMES.map((t) => t[0]), "Autres actualités"];
const groups = order.filter((n) => map.has(n)).map((n) => ({ nom: n, items: map.get(n) }));

const lab = from === to ? longDay(from) : `${longDate(from)} au ${longDate(to)}`;
const page = buildPage(lab, from === to ? from : `${from} → ${to}`, groups);
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, "index.html"), page);
fs.writeFileSync(path.join(OUT, (from === to ? from : `${from}_${to}`) + ".html"), page);
console.log(`Page générée : ${all.length} article(s), dossier ${OUT}.`);
