// Cotes réelles d'un match, relues à la demande (fonction Netlify, GET /api/cotes?fixture=<id API-Football>).
// Seuls les opérateurs agréés en France sont gardés. Réponse partagée 2 minutes (mémoire + cache Netlify).
// Secret nécessaire : API_FOOTBALL_KEY (déjà utilisé par /api/live).
export const config = { path: "/api/cotes" };

const BASE = "https://v3.football.api-sports.io";
const TTL = 115e3;
const memo = new Map();
// Opérateurs agréés par l'ANJ (même liste que le robot, moteur/flair/market.py)
const FR = ["betclic", "winamax", "pmu", "unibet (fr)", "unibet fr", "netbet", "parions", "zebet", "genybet", "vbet",
  "feelingbet", "olybet", "circus", "dazn", "betsson (fr)", "bwin (fr)", "bet365 (fr)", "pokerstars"];
const isFr = (name) => { const n = String(name || "").toLowerCase(); const c = n.match(/\((\w{2})\)/); return c ? c[1] === "fr" : FR.some((b) => n.includes(b)); };
const clean = (name) => String(name).replace(/\s*\(fr\)\s*$/i, "").trim();

function key(betId, value) {
  const v = String(value || "");
  if (betId === 1) return { Home: "1", Draw: "N", Away: "2" }[v] || null;
  if (betId === 8) return { Yes: "BTTS_O", No: "BTTS_N" }[v] || null;
  if (betId === 5) { const m = v.match(/^(Over|Under)\s+(\d+(?:\.\d+)?)$/); if (!m) return null; const line = Number(m[2]);
    return Math.abs(line * 2 - Math.round(line * 2)) < 1e-9 && Math.round(line * 2) % 2 === 1 ? (m[1] === "Over" ? "+" : "-") + line : null; }
  return null;
}
const json = (obj, maxAge = 120) => new Response(JSON.stringify(obj), { headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-cache",
  "Netlify-CDN-Cache-Control": `public, s-maxage=${maxAge}, stale-while-revalidate=60` } });

export default async (req) => {
  const k = process.env.API_FOOTBALL_KEY;
  if (!k) return json({ ok: false, error: "API_FOOTBALL_KEY absente dans Netlify" }, 300);
  const fx = new URL(req.url).searchParams.get("fixture") || "";
  if (!/^\d{1,9}$/.test(fx)) return json({ ok: false, error: "identifiant de match invalide" }, 600);
  const hit = memo.get(fx);
  if (hit && Date.now() - hit.at < TTL) return json(hit.body);
  try {
    const r = await fetch(`${BASE}/odds?fixture=${fx}`, { headers: { "x-apisports-key": k }, signal: AbortSignal.timeout(8000) });
    const data = await r.json();
    if (!r.ok || (data.errors && Object.keys(data.errors).length)) return json({ ok: false, error: `API-Football ${r.status}` }, 60);
    const it = (data.response || [])[0];
    const real = {}, table = {}, intl = {};
    for (const bk of it?.bookmakers || []) {
      if (!isFr(bk.name)) {   // opérateurs étrangers : affichés à titre d'information seulement (non jouables en France)
        for (const bet of bk.bets || []) for (const v of bet.values || []) { const kk = key(bet.id, v.value); if (kk && Number(v.odd)) (intl[bk.name] ||= {})[kk] = Number(v.odd); }
        continue;
      }
      const book = clean(bk.name);
      for (const bet of bk.bets || []) for (const v of bet.values || []) {
        const kk = key(bet.id, v.value); const price = Number(v.odd);
        if (!kk || !price) continue;
        (table[book] ||= {})[kk] = price;
        if (!real[kk] || price > real[kk].price) real[kk] = { price, book };
      }
    }
    const body = { ok: true, at: new Date().toISOString(), update: it?.update || null, real, table, books: Object.keys(table).length,
                   intl,
                   remaining: r.headers.get("x-ratelimit-requests-remaining") };
    memo.set(fx, { at: Date.now(), body });
    if (memo.size > 300) memo.delete(memo.keys().next().value);
    return json(body);
  } catch (e) {
    return json({ ok: false, error: String(e).slice(0, 160) }, 30);
  }
};
