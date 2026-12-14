// Déclencheur indépendant du robot Flair IA (fonction programmée Netlify).
// GitHub saute souvent ses créneaux planifiés : toutes les 30 minutes, cette fonction regarde l'âge
// des données publiées et, si elles ont plus de 25 minutes, demande à GitHub de lancer le robot.
// Secret nécessaire (variable d'environnement Netlify) : GITHUB_DISPATCH_TOKEN
// = jeton GitHub « fine-grained » limité au dépôt flair-ia, permission « Actions : Read and write ».
// Clé ajoutée le 14/12/2026 (Netlify › Keys and secrets, valeur cachée).
export const config = { schedule: "3,33 * * * *" };

const REPO = "eldiabloxav/flair-ia";
const STATUS_URL = "https://eldiabloxav.github.io/flair-ia/data/status.json";
const MAX_AGE_MIN = 25;

export default async () => {
  const token = process.env.GITHUB_DISPATCH_TOKEN;
  const out = { at: new Date().toISOString() };
  try {
    const st = await (await fetch(`${STATUS_URL}?t=${Date.now()}`)).json();
    out.age_min = Math.round((Date.now() - new Date(st.generated_at).getTime()) / 60000);
  } catch (e) {
    out.age_min = null;
    out.status_error = String(e).slice(0, 200);
  }
  if (!token) {
    out.action = "aucune : GITHUB_DISPATCH_TOKEN absent";
  } else if (out.age_min !== null && out.age_min <= MAX_AGE_MIN) {
    out.action = "aucune : données fraîches";
  } else {
    const gh = { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28",
                 "User-Agent": "flair-ia-relance" };
    const busy = await Promise.all(["in_progress", "queued"].map(async (s) => {
      const r = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/robot.yml/runs?status=${s}&per_page=1`, { headers: gh });
      return r.ok ? (await r.json()).total_count : 0;
    }));
    if (busy[0] + busy[1] > 0) {
      out.action = "aucune : un passage du robot est déjà en cours";
    } else {
      const r = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/robot.yml/dispatches`, {
        method: "POST", headers: gh, body: JSON.stringify({ ref: "main" }) });
      out.action = r.status === 204 ? "robot relancé" : `échec de la relance (HTTP ${r.status}) : ${(await r.text()).slice(0, 200)}`;
    }
  }
  console.log(JSON.stringify(out));
  return new Response(JSON.stringify(out), { headers: { "content-type": "application/json" } });
};
