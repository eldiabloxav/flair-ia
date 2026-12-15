// Archive de TES pronostics (rubrique Concurrence IA) : stockage durable Netlify Blobs, jamais effacé.
// GET /api/pronos          -> tous tes pronostics
// POST /api/pronos {match_id, pick: "H"|"D"|"A", score?: "2-1"} -> enregistre (refusé après le coup d'envoi)
// Accès : en-tête x-flair-code = empreinte du code d'accès de l'app (la même que dans site/config.js).
import { getStore } from "@netlify/blobs";
export const config = { path: "/api/pronos" };

const CODE = process.env.FLAIR_CODE_HASH || "1ff3b1a4811cb79e8bbaa9afb6ee04b5057c8cc35e8f8ba43eac1bbcdd836bfa";
const DATA = "https://eldiabloxav.github.io/flair-ia/data";
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });

export default async (req) => {
  if (req.headers.get("x-flair-code") !== CODE) return json({ ok: false, error: "accès refusé" }, 403);
  const store = getStore({ name: "flair-concurrence", consistency: "strong" });
  const all = (await store.get("pronos", { type: "json" })) || {};
  if (req.method === "GET") return json({ ok: true, pronos: all, defis: (await store.get("defis", { type: "json" })) || {} });
  if (req.method !== "POST") return json({ ok: false, error: "méthode non prise en charge" }, 405);
  let b; try { b = await req.json(); } catch { return json({ ok: false, error: "données illisibles" }, 400); }
  if (b.type === "defi") {   // défis « Intuition contre IA » : liste de matchs, adversaire, joker
    const d = b.defi || {}, defis = (await store.get("defis", { type: "json" })) || {};
    const id = String(d.id || "").replace(/[^\w-]/g, "").slice(0, 40);
    if (!id) return json({ ok: false, error: "défi invalide" }, 400);
    if (b.supprimer) { delete defis[id]; await store.setJSON("defis", defis); return json({ ok: true }); }
    const old = defis[id];
    const matchs = (Array.isArray(d.matchs) ? d.matchs : []).map(Number).filter(Number.isInteger).slice(0, 40);
    if (!matchs.length) return json({ ok: false, error: "aucun match" }, 400);
    // Le joker ne peut plus bouger une fois son match commencé
    if (old && old.joker && old.joker !== d.joker && old.jokerKo && new Date(old.jokerKo) <= new Date()) d.joker = old.joker;
    defis[id] = { id, nom: String(d.nom || "Défi").slice(0, 60), format: String(d.format || "").slice(0, 20), adversaire: String(d.adversaire || "Flair").slice(0, 20),
                  matchs: old ? old.matchs : matchs, joker: d.joker ? Number(d.joker) : null, jokerKo: d.jokerKo || null,
                  cree: old?.cree || new Date().toISOString(), maj: new Date().toISOString() };
    await store.setJSON("defis", defis);
    return json({ ok: true, defi: defis[id] });
  }
  const id = Number(b.match_id), pick = String(b.pick || "");
  const score = b.score && /^\d{1,2}-\d{1,2}$/.test(String(b.score)) ? String(b.score) : null;
  if (!Number.isInteger(id) || !["H", "D", "A"].includes(pick)) return json({ ok: false, error: "pronostic invalide" }, 400);
  // Honnêteté : impossible de pronostiquer (ou de changer d'avis) après le coup d'envoi
  try {
    const r = await fetch(`${DATA}/match/${id}.json`, { signal: AbortSignal.timeout(4000) });
    const d = r.ok ? await r.json() : null;
    const ko = d?.match?.utc_date;
    if (!ko) return json({ ok: false, error: "match introuvable" }, 404);
    if (new Date(ko).getTime() <= Date.now()) return json({ ok: false, error: "le match a commencé : pronostic fermé" }, 409);
    all[id] = { pick, score, at: new Date().toISOString(), match: `${d.match.home} - ${d.match.away}`, date: ko, comp: d.match.competition };
  } catch (e) { return json({ ok: false, error: "vérification impossible : " + String(e).slice(0, 80) }, 502); }
  await store.setJSON("pronos", all);
  return json({ ok: true, prono: all[id] });
};
