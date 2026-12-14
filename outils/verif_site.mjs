// Contrôle du site AVANT chaque mise en ligne Netlify : si ce script échoue, Netlify garde l'ancienne version.
import { readFileSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
const dir = "site";
let bad = 0;
for (const f of readdirSync(dir).filter((f) => f.endsWith(".js"))) {
  try { execFileSync(process.execPath, ["--check", `${dir}/${f}`]); console.log("ok   ", f); }
  catch (e) { bad++; console.error("ERREUR", f, String(e.stderr || e.message)); }
}
for (const f of ["manifest.webmanifest"]) {
  try { JSON.parse(readFileSync(`${dir}/${f}`, "utf8")); console.log("ok   ", f); } catch (e) { bad++; console.error("ERREUR", f, e.message); }
}
const html = readFileSync(`${dir}/index.html`, "utf8");
for (const ref of [...html.matchAll(/(?:src|href)="\/([^"#?]+\.(?:js|css))"/g)].map((m) => m[1])) {
  try { readFileSync(`${dir}/${ref}`); } catch { bad++; console.error("ERREUR fichier manquant :", ref); }
}
if (bad) { console.error(`${bad} problème(s) : mise en ligne annulée.`); process.exit(1); }
console.log("Site vérifié : mise en ligne autorisée.");
