// Analyse d'un ticket par les IA (fonction Netlify, POST /api/analyse).
// L'app envoie les paris du ticket ; la fonction relit les dossiers des matchs publiés par le robot
// (probabilités Flair, risque, absents, météo, forme…) et demande l'avis de Claude et de Mistral en parallèle.
// Secrets nécessaires (variables d'environnement Netlify) : ANTHROPIC_API_KEY et/ou MISTRAL_API_KEY (ajoutées le 15/12/2026).
// Coût : quelques dixièmes de centime par analyse. Garde-fous : même ticket = même réponse pendant 20 min,
// et un plafond d'analyses par jour (ANALYSE_MAX_PAR_JOUR, 150 par défaut).
export const config = { path: "/api/analyse" };

const DATA = "https://eldiabloxav.github.io/flair-ia/data";
const CLAUDE_MODEL = process.env.ANTHROPIC_MODEL || "claude-haiku-5-5";
const MISTRAL_MODEL = process.env.MISTRAL_MODEL || "mistral-small-latest";
const MAX_DAY = Number(process.env.ANALYSE_MAX_PAR_JOUR || 150);
const memo = new Map();
let day = "", count = 0;

const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
const pc = (p) => (p == null ? "?" : Math.round(p * 100) + " %");

async function dossier(id) {
  try { const r = await fetch(`${DATA}/match/${id}.json`, { signal: AbortSignal.timeout(3500) }); return r.ok ? await r.json() : null; } catch { return null; }
}

function contexte(leg, d) {
  if (!d) return `- Match ${leg.match_id} (${leg.match || "?"}) : dossier indisponible. Pari : ${leg.label} [${leg.selection}], Flair ${pc(leg.prob)}.`;
  const m = d.match || {}, od = d.official_data || {}, mk = d.markets_all || {};
  const w = od.contexte?.meteo?.value;
  const ab = Array.isArray(od.absences?.value) ? od.absences.value : [];
  const absTxt = (side) => [...new Set(ab.filter((a) => a.team_side === side && ["Blessure", "Suspension"].includes(a.kind)).map((a) => a.player_name))].slice(0, 6).join(", ") || "aucun connu";
  const forme = (l) => (l || []).slice(0, 5).map((x) => x.result).join("");
  const alt = Object.entries(mk).map(([k, v]) => `${k}=${pc(v.p)}`).join(" ");
  const ai = Object.entries(d.ai_markets || {}).map(([n, v]) => `${n}: ${v[leg.selection] != null ? pc(v[leg.selection]) : "—"}`).join(", ");
  return [`- Match ${leg.match_id} : ${m.home} - ${m.away} (${m.competition}, ${m.utc_date})`,
    `  Pari choisi : ${leg.label} [${leg.selection}] — Flair ${pc(mk[leg.selection]?.p ?? leg.prob)}${ai ? ` — avis IA déjà rendus : ${ai}` : ""}`,
    `  Flair 1N2 : 1 ${pc(d.final_probs?.H)} / N ${pc(d.final_probs?.D)} / 2 ${pc(d.final_probs?.A)} ; confiance ${d.confidence} ; score probable ${d.model?.likely_score || "?"}`,
    `  Risque de surprise ${d.surprise_risk?.score}/100 (${d.surprise_risk?.level}) : ${(d.surprise_risk?.items || []).map((i) => i.text).slice(0, 4).join(" ; ")}`,
    `  Pourquoi : ${(d.why || []).slice(0, 4).join(" ")}`,
    `  Absents ${m.home} : ${absTxt("home")} | ${m.away} : ${absTxt("away")}`,
    `  Forme (5 derniers) ${m.home} ${forme(od.historique?.forme?.home)} | ${m.away} ${forme(od.historique?.forme?.away)}`,
    w && w.label ? `  Météo : ${w.label}, ${Math.round(w.temp_c)} °C, vent ${Math.round(w.wind_kmh)} km/h, pluie ${w.precip_mm ?? "?"} mm` : "  Météo : inconnue",
    `  Tous les marchés (probabilités Flair) : ${alt}`].join("\n");
}

const SYSTEM = `Tu es un analyste football prudent et honnête. On te montre un ticket de paris (un combiné si plusieurs matchs).
Tu juges chaque pari avec les données fournies (probabilités du modèle Flair, risque, absents, forme, météo), sans inventer de fait.
Tu ne promets jamais un gain : ce sont des probabilités. Réponds en français, phrases courtes, pour le grand public.
Réponds UNIQUEMENT en JSON avec ces clés :
{"verdict":"solide|correct|risqué","proba_ticket":nombre entre 0 et 1,"resume":"2 phrases maximum",
 "legs":[{"match_id":nombre,"selection":"clé","avis":"ok|doute|à éviter","proba":nombre entre 0 et 1,"raison":"20 mots maximum"}],
 "plus_faible":match_id ou null,"conseil":"1 phrase",
 "alternatives":[{"match_id":nombre,"selection":"une clé de la liste des marchés de CE match","pourquoi":"15 mots maximum"}]}
Les alternatives (0 à 3) doivent rendre le ticket plus sûr (par exemple double chance au lieu d'une victoire sèche).`;

async function claude(user) {
  const key = process.env.ANTHROPIC_API_KEY; if (!key) return { error: "clé ANTHROPIC_API_KEY absente dans Netlify" };
  const r = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", signal: AbortSignal.timeout(9000),
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: CLAUDE_MODEL, max_tokens: 1200, system: SYSTEM, messages: [{ role: "user", content: user }],
      tools: [{ name: "reponse", description: "Ton analyse, au format demandé", input_schema: { type: "object" } }], tool_choice: { type: "tool", name: "reponse" } }) });
  const j = await r.json();
  if (!r.ok) return { error: `Claude ${r.status} : ${JSON.stringify(j.error || j).slice(0, 160)}` };
  const tool = (j.content || []).find((b) => b.type === "tool_use");
  return tool ? tool.input : { error: "réponse Claude illisible" };
}
async function mistral(user) {
  const key = process.env.MISTRAL_API_KEY; if (!key) return { error: "clé MISTRAL_API_KEY absente dans Netlify" };
  const r = await fetch("https://api.mistral.ai/v1/chat/completions", { method: "POST", signal: AbortSignal.timeout(9000),
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: MISTRAL_MODEL, max_tokens: 1200, response_format: { type: "json_object" },
      messages: [{ role: "system", content: SYSTEM }, { role: "user", content: user }] }) });
  const j = await r.json();
  if (!r.ok) return { error: `Mistral ${r.status} : ${JSON.stringify(j.message || j).slice(0, 160)}` };
  try { return JSON.parse(j.choices[0].message.content); } catch { return { error: "réponse Mistral illisible" }; }
}

export default async (req) => {
  if (req.method !== "POST") return json({ ok: false, error: "POST attendu" }, 405);
  let body; try { body = await req.json(); } catch { return json({ ok: false, error: "ticket illisible" }, 400); }
  const legs = (Array.isArray(body.legs) ? body.legs : []).slice(0, 12)
    .filter((l) => Number.isInteger(Number(l.match_id)) && /^[\w+.\-]{1,12}$/.test(String(l.selection || "")))
    .map((l) => ({ match_id: Number(l.match_id), selection: String(l.selection), label: String(l.label || "").slice(0, 80), match: String(l.match || "").slice(0, 80), prob: Number(l.prob) || null }));
  if (!legs.length) return json({ ok: false, error: "ticket vide" }, 400);
  const k0 = legs.map((l) => `${l.match_id}:${l.selection}`).sort().join("|") + `#${body.mode || ""}${body.k || ""}`;
  const hit = memo.get(k0);
  if (hit && Date.now() - hit.at < 20 * 60e3) return json({ ...hit.body, cache: true });
  const today = new Date().toISOString().slice(0, 10);
  if (today !== day) { day = today; count = 0; }
  if (++count > MAX_DAY) return json({ ok: false, error: "Plafond d'analyses du jour atteint. Réessaie demain." }, 429);
  const dossiers = await Promise.all(legs.map((l) => dossier(l.match_id)));
  const mode = ["simple", "combi", "multi"].includes(body.mode) ? body.mode : "combi", k = Math.max(2, Math.min(legs.length - 1, Number(body.k) || 2));
  const typeTxt = legs.length < 2 ? "" : mode === "simple" ? " joués en paris simples séparés (chacun rapporte s'il passe)" : mode === "multi" && legs.length >= 3
    ? ` joués en multi (système ${k} sur ${legs.length} : gagnant dès que ${k} paris passent)` : " en combiné (tout doit passer)";
  const user = `Ticket de ${legs.length} pari(s)${typeTxt}. Probabilité Flair que TOUS passent : ${pc(legs.reduce((x, l, i) => x * (dossiers[i]?.markets_all?.[l.selection]?.p ?? l.prob ?? 0.5), 1))}.\n\n`
    + legs.map((l, i) => contexte(l, dossiers[i])).join("\n\n");
  const [c, m] = await Promise.allSettled([claude(user), mistral(user)]);
  const val = (x) => (x.status === "fulfilled" ? x.value : { error: String(x.reason).slice(0, 160) });
  const out = { ok: true, at: new Date().toISOString(), ia: { Claude: val(c), Mistral: val(m) } };
  if (Object.values(out.ia).every((v) => v.error)) out.ok = false;
  else memo.set(k0, { at: Date.now(), body: out });
  if (memo.size > 300) memo.delete(memo.keys().next().value);
  return json(out);
};
