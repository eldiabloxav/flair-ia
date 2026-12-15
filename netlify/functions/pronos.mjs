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
  if (req.method === "GET") return json({ ok: true, pronos: all });
  if (req.method !== "POST") return json({ ok: false, error: "méthode non prise en charge" }, 405);
  let b; try { b = await req.json(); } catch { return json({ ok: false, error: "données illisibles" }, 400); }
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
