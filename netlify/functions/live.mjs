// Scores en direct de Flair IA (fonction Netlify, adresse /api/live?ids=123-456).
// L'app envoie les identifiants API-Football des matchs en cours ; la fonction renvoie score, minute,
// état et faits marquants (buts, cartons rouges, penalties manqués). La clé reste ici, jamais dans l'app.
// Secret nécessaire (variable d'environnement Netlify) : API_FOOTBALL_KEY (la même que dans GitHub). Ajoutée le 15/12/2026.
// Quota : la réponse est gardée 60 s (en mémoire et dans le cache Netlify) et partagée entre tous les visiteurs.
export const config = { path: "/api/live" };

const BASE = "https://v3.football.api-sports.io";
const memo = new Map();   // clé = liste d'identifiants triés -> { at, body }
const TTL = 55e3;
const LIVE = new Set(["1H", "HT", "2H", "ET", "BT", "P", "INT", "LIVE", "SUSP"]);
const DONE = new Set(["FT", "AET", "PEN"]);
const VOID = new Set(["PST", "CANC", "ABD", "AWD", "WO"]);

const json = (obj, status = 200, maxAge = 60) => new Response(JSON.stringify(obj), {
  status,
  headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-cache",
             "Netlify-CDN-Cache-Control": `public, s-maxage=${maxAge}, stale-while-revalidate=30` },
});

function shape(it) {
  const fx = it.fixture || {}, st = fx.status || {}, g = it.goals || {}, t = it.teams || {};
  const homeId = t.home?.id;
  const events = (it.events || [])
    .filter((e) => e.type === "Goal" || (e.type === "Card" && /red/i.test(e.detail || "")) || /missed penalty/i.test(e.detail || ""))
    .map((e) => ({ min: (e.time?.elapsed ?? 0) + (e.time?.extra ? `+${e.time.extra}` : ""), side: e.team?.id === homeId ? "home" : "away",
                   type: e.type === "Goal" ? (/missed/i.test(e.detail || "") ? "pen_rate" : /own/i.test(e.detail || "") ? "csc" : /penalty/i.test(e.detail || "") ? "pen" : "but") : "rouge",
                   player: e.player?.name || "" }));
  return { apif: fx.id, short: st.short, elapsed: st.elapsed, extra: st.extra ?? null,
           state: LIVE.has(st.short) ? "live" : DONE.has(st.short) ? "fini" : VOID.has(st.short) ? "annulé" : "avant",
           home: g.home, away: g.away, ht: it.score?.halftime || null, events };
}

export default async (req) => {
  const key = process.env.API_FOOTBALL_KEY;
  if (!key) return json({ ok: false, error: "API_FOOTBALL_KEY absente dans Netlify" }, 200, 300);
  const ids = [...new Set((new URL(req.url).searchParams.get("ids") || "").split("-").filter((x) => /^\d{1,9}$/.test(x)))].sort().slice(0, 20);
  if (!ids.length) return json({ ok: true, at: new Date().toISOString(), matches: [] });
  const k = ids.join("-");
  const hit = memo.get(k);
  if (hit && Date.now() - hit.at < TTL) return json(hit.body);
  try {
    const r = await fetch(`${BASE}/fixtures?ids=${k}`, { headers: { "x-apisports-key": key } });
    const data = await r.json();
    if (!r.ok || (data.errors && Object.keys(data.errors).length)) {
      return json({ ok: false, error: `API-Football : ${r.status} ${JSON.stringify(data.errors || "").slice(0, 160)}` }, 200, 120);
    }
    const body = { ok: true, at: new Date().toISOString(), remaining: r.headers.get("x-ratelimit-requests-remaining"),
                   matches: (data.response || []).map(shape) };
    memo.set(k, { at: Date.now(), body });
    if (memo.size > 200) memo.delete(memo.keys().next().value);
    return json(body);
  } catch (e) {
    return json({ ok: false, error: String(e).slice(0, 200) }, 200, 30);
  }
};
