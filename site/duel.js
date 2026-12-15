/* Flair IA — Concurrence IA : tes pronostics contre Flair, Claude, Gemini, Mistral, le modèle et le marché.
   Tes pronostics sont archivés durablement (serveur Netlify Blobs) avec une copie sur l'appareil. */
"use strict";
(function () {
  const F = window.Flair, CFG = window.FLAIR_CONFIG || {};
  const { esc, store } = F;
  const $ = (s, el = document) => el.querySelector(s);
  const ME = "Moi";
  const ORDER = [ME, "Flair", "Claude", "Gemini", "Mistral", "Modèle", "Marché"];
  const ICON = { [ME]: "🧑", Flair: "⭐", Claude: "🟠", Gemini: "🔵", Mistral: "🟣", "Modèle": "📊", "Marché": "💶" };
  const LAB = { H: "1", D: "N", A: "2" };
  const local = { get: () => store.get("mesPronos", {}), set: (v) => store.set("mesPronos", v) };
  let serverOk = null;

  async function loadMine() {
    try {
      const r = await fetch("/api/pronos", { headers: { "x-flair-code": CFG.accessCodeHash || "" } });
      const j = await r.json();
      if (j.ok) { serverOk = true; const merged = { ...local.get(), ...j.pronos }; local.set(merged);
        // pronostics faits hors ligne : on les renvoie au serveur s'ils ne sont pas encore commencés
        for (const [id, p] of Object.entries(local.get())) if (!j.pronos[id] && new Date(p.date) > new Date()) save(Number(id), p.pick, p.score, p, true);
        return merged; }
    } catch { /* hors ligne */ }
    serverOk = false; return local.get();
  }
  async function save(id, pick, score, meta, silent) {
    const l = local.get(); l[id] = { ...(l[id] || {}), ...meta, pick, score: score || null, at: new Date().toISOString() }; local.set(l);
    try {
      const r = await fetch("/api/pronos", { method: "POST", headers: { "Content-Type": "application/json", "x-flair-code": CFG.accessCodeHash || "" }, body: JSON.stringify({ match_id: id, pick, score }) });
      const j = await r.json(); if (!j.ok) throw new Error(j.error); serverOk = true; if (!silent) F.toast("Pronostic enregistré et archivé");
    } catch (e) { serverOk = false; if (!silent) F.toast("Enregistré sur l'appareil (archive en ligne indisponible : " + e.message + ")"); }
  }

  const outcome = (score) => { const [h, a] = String(score).split("-").map(Number); return h > a ? "H" : h === a ? "D" : "A"; };
  /** Tous les matchs connus (archive du robot + liste des matchs), avec le résultat et les pronostics de chacun. */
  function merge(conc, cards, mine) {
    const by = new Map();
    for (const r of conc?.matchs || []) by.set(r.id, { ...r, pronos: { ...r.pronos } });
    for (const c of cards) {
      const r = by.get(c.id) || { id: c.id, date: c.utc_date, comp: c.competition, comp_id: c.competition_id, home: c.home, away: c.away, pronos: {} };
      r.home_crest = c.home_crest; r.away_crest = c.away_crest; r.card = c;
      if (c.status === "terminé" && c.fthg != null) { r.fini = true; r.score = `${c.fthg}-${c.ftag}`; r.resultat = outcome(r.score); }
      if (!r.pronos.Flair && c.probs && c.status !== "terminé") { const k = Object.keys(c.probs).reduce((a, b) => (c.probs[a] > c.probs[b] ? a : b)); r.pronos.Flair = { pick: k, p: c.probs[k], probs: c.probs }; }
      if (!r.score_flair && c.likely_score) r.score_flair = c.likely_score;
      by.set(c.id, r);
    }
    for (const [id, p] of Object.entries(mine)) {
      const r = by.get(Number(id)) || { id: Number(id), date: p.date, comp: p.comp, home: (p.match || "").split(" - ")[0], away: (p.match || "").split(" - ")[1], pronos: {} };
      r.pronos[ME] = { pick: p.pick, score: p.score, at: p.at };
      by.set(Number(id), r);
    }
    return [...by.values()].sort((a, b) => String(b.date).localeCompare(String(a.date)));
  }
  function points(r, name) {
    const pr = r.pronos[name]; if (!pr || !r.fini) return null;
    let pts = pr.pick === r.resultat ? 1 : 0;
    const sc = name === ME ? pr.score : name === "Flair" ? r.score_flair : null;
    if (sc && sc === r.score) pts += 2;
    return { ok: pr.pick === r.resultat, exact: !!(sc && sc === r.score), pts };
  }
  function table(rows, only) {
    const t = {};
    for (const r of rows) {
      if (!r.fini) continue;
      if (only && !r.pronos[ME]) continue;
      for (const name of Object.keys(r.pronos)) {
        const p = points(r, name); if (!p) continue;
        const x = (t[name] ||= { n: 0, ok: 0, exact: 0, pts: 0, serie: 0, best: 0 });
        x.n++; x.ok += p.ok; x.exact += p.exact; x.pts += p.pts;
      }
    }
    // séries de bons pronostics (du plus ancien au plus récent)
    for (const name of Object.keys(t)) {
      let cur = 0, best = 0;
      for (const r of [...rows].reverse()) { if (only && !r.pronos[ME]) continue; const p = points(r, name); if (!p) continue; cur = p.ok ? cur + 1 : 0; best = Math.max(best, cur); }
      t[name].serie = cur; t[name].best = best;
    }
    return Object.entries(t).sort((a, b) => b[1].pts - a[1].pts || b[1].ok / b[1].n - a[1].ok / a[1].n);
  }
  const pc = (a, b) => (b ? Math.round((100 * a) / b) + " %" : "—");
  function classementHtml(rows, only) {
    const t = table(rows, only);
    if (!t.length) return '<div class="empty">Pas encore de match terminé avec des pronostics.</div>';
    return `<div class="scroll"><table class="std lb2"><thead><tr><th>#</th><th class="tl">Concurrent</th><th>Pts</th><th>Justes</th><th>%</th><th>Score exact</th><th>Série</th></tr></thead><tbody>
      ${t.map(([n, x], i) => `<tr class="${n === ME ? "me" : ""}"><td class="rk">${i === 0 ? "🥇" : i === 1 ? "🥈" : i === 2 ? "🥉" : i + 1}</td><td class="tl"><b>${ICON[n] || "🤖"} ${esc(n)}</b></td>
        <td><b>${x.pts}</b></td><td>${x.ok}/${x.n}</td><td>${pc(x.ok, x.n)}</td><td>${x.exact}</td><td>${x.serie}${x.best > x.serie ? ` <span class="small muted">(max ${x.best})</span>` : ""}</td></tr>`).join("")}</tbody></table></div>`;
  }
  function chip(r, name) {
    const pr = r.pronos[name]; if (!pr) return `<span class="cpk none">${ICON[name] || "🤖"} —</span>`;
    const p = points(r, name);
    return `<span class="cpk${p ? (p.ok ? " ok" : " ko") : ""}" title="${esc(name)}">${ICON[name] || "🤖"} ${LAB[pr.pick]}${pr.p ? ` <small>${Math.round(pr.p * 100)}%</small>` : ""}${name === ME && pr.score ? ` <small>${esc(pr.score)}</small>` : ""}${p && p.exact ? " 🎯" : ""}</span>`;
  }

  async function render() {
    const main = F.main;
    const [conc, data, mine] = await Promise.all([F.api("concurrence.json", { fresh: true }).catch(() => null), F.api("matches.json", { fresh: true }), loadMine()]);
    const rows = merge(conc, data.matches || [], mine);
    const now = Date.now();
    const seg = store.get("duelSeg", "prono");
    const upcoming = rows.filter((r) => !r.fini && new Date(r.date).getTime() > now && r.card && r.card.probs).sort((a, b) => a.date.localeCompare(b.date));
    const done = rows.filter((r) => r.fini && Object.keys(r.pronos).length);
    const names = ORDER.filter((n) => rows.some((r) => r.pronos[n])).concat([...new Set(rows.flatMap((r) => Object.keys(r.pronos)))].filter((n) => !ORDER.includes(n)));
    const segs = [["prono", "✍️ Pronostiquer"], ["resultats", "📋 Résultats"], ["classement", "🏆 Classement"], ["archives", "🗄️ Archives"]];
    let body = "";
    if (seg === "prono") {
      const reveal = store.get("duelReveal", false);
      const nMine = upcoming.filter((r) => r.pronos[ME]).length;
      body = `<p class="small muted">Fais ton pronostic <b>avant</b> de regarder celui des IA. Il est fermé au coup d'envoi, puis comparé à tous les autres. ${nMine}/${upcoming.length} match(s) pronostiqué(s).</p>
        <label class="check"><input type="checkbox" id="reveal" ${reveal ? "checked" : ""}> Montrer les pronostics des IA (après avoir fait le mien)</label>
        ${upcoming.length ? upcoming.map((r) => { const mineP = r.pronos[ME];
          return `<div class="duelm"><div class="dm-h"><span class="small muted">${esc(r.comp || "")} · ${F.fmtDate(r.date)}</span><a class="small" href="#/match/${r.id}">Fiche ›</a></div>
            <div class="dm-t"><span>${F.crest(r.home_crest)} ${esc(r.home)}</span><span>${F.crest(r.away_crest)} ${esc(r.away)}</span></div>
            <div class="dm-p">${["H", "D", "A"].map((k) => `<button type="button" class="ob${mineP?.pick === k ? " on" : ""}" data-dp="${r.id}|${k}" aria-pressed="${mineP?.pick === k}"><small>${LAB[k]}</small>${k === "H" ? "Dom." : k === "D" ? "Nul" : "Ext."}</button>`).join("")}
              <input class="dm-s" type="text" inputmode="numeric" placeholder="score ?" maxlength="5" value="${esc(mineP?.score || "")}" data-ds="${r.id}" aria-label="Score exact (bonus)"></div>
            ${reveal && mineP ? `<div class="dm-ai">${names.filter((n) => n !== ME).map((n) => chip(r, n)).join("")}${r.score_flair ? `<span class="cpk">⭐ score ${esc(r.score_flair)}</span>` : ""}</div>`
              : reveal ? '<p class="small muted">Fais ton pronostic pour voir celui des IA.</p>' : ""}</div>`; }).join("") : '<div class="empty">Aucun match à pronostiquer pour le moment.</div>'}
        <p class="small muted">Barème : 1 point pour le bon résultat (1/N/2), +2 points pour le score exact (bonus, facultatif). Les IA donnent leur avis la veille à 18 h puis après les compos : leur version notée est la dernière avant le coup d'envoi.</p>`;
    } else if (seg === "resultats") {
      body = done.length ? done.slice(0, 120).map((r) => `<div class="duelm done"><div class="dm-h"><span class="small muted">${esc(r.comp || "")} · ${F.fmtDate(r.date)}</span><b>${esc(r.score)}</b></div>
          <div class="dm-t1"><b>${esc(r.home)} - ${esc(r.away)}</b></div><div class="dm-ai">${names.map((n) => chip(r, n)).join("")}</div></div>`).join("")
        : '<div class="empty">Pas encore de match terminé.</div>';
    } else if (seg === "classement") {
      const only = store.get("duelOnly", true);
      body = `<div class="filters"><button class="chip" type="button" data-only="1" aria-pressed="${only}">Sur mes matchs (comparaison juste)</button><button class="chip" type="button" data-only="0" aria-pressed="${!only}">Tous les matchs</button></div>
        ${classementHtml(rows, only)}
        <p class="small muted">« Sur mes matchs » : seuls les matchs que tu as pronostiqués comptent, pour tout le monde. Score exact : seuls toi et Flair (score le plus probable) en donnez un.</p>`;
    } else {
      const months = [...new Set(done.map((r) => String(r.date).slice(0, 7)))];
      const comps = [...new Set(done.map((r) => r.comp))];
      const stat = (filter) => { const rs = done.filter(filter); return names.map((n) => { const ps = rs.map((r) => points(r, n)).filter(Boolean); const ok = ps.filter((p) => p.ok).length;
        return `<td>${ps.length ? `${pc(ok, ps.length)}<br><small class="muted">${ok}/${ps.length}</small>` : "—"}</td>`; }).join(""); };
      body = `<div class="card"><h2>Par mois</h2><div class="scroll"><table class="std"><thead><tr><th class="tl">Mois</th>${names.map((n) => `<th>${ICON[n] || "🤖"}<br><small>${esc(n)}</small></th>`).join("")}</tr></thead><tbody>
          ${months.map((mo) => `<tr><td class="tl">${new Date(mo + "-15").toLocaleDateString("fr-FR", { month: "long", year: "numeric" })}</td>${stat((r) => String(r.date).startsWith(mo))}</tr>`).join("") || `<tr><td colspan="${names.length + 1}">—</td></tr>`}</tbody></table></div></div>
        <div class="card"><h2>Par compétition</h2><div class="scroll"><table class="std"><thead><tr><th class="tl">Compétition</th>${names.map((n) => `<th>${ICON[n] || "🤖"}</th>`).join("")}</tr></thead><tbody>
          ${comps.map((c) => `<tr><td class="tl">${esc(c)}</td>${stat((r) => r.comp === c)}</tr>`).join("") || `<tr><td colspan="${names.length + 1}">—</td></tr>`}</tbody></table></div></div>
        <div class="card"><h2>Archive complète</h2><p class="small">${rows.filter((r) => Object.keys(r.pronos).length).length} matchs archivés, ${Object.keys(mine).length} pronostic(s) à toi. Les pronostics des IA viennent des versions figées (jamais modifiées) ; les tiens sont gardés en ligne ${serverOk ? "✅" : "⚠️ (pour l'instant seulement sur cet appareil)"}.</p>
          <button class="btn ghost" type="button" id="csv">⬇️ Télécharger toute l'archive (tableur CSV)</button></div>`;
    }
    main.innerHTML = `${F.jeuTabs ? F.jeuTabs("duel") : ""}<div class="seg" role="tablist">${segs.map(([k, l]) => `<button role="tab" type="button" data-dseg="${k}" aria-selected="${k === seg}" class="${k === seg ? "on" : ""}">${l}</button>`).join("")}</div>
      <div class="duelhead"><span>🏆 Concurrence IA</span><span class="small">${serverOk ? "🟢 archive en ligne" : "🟠 archive sur l'appareil"}</span></div>${body}`;
    main.querySelectorAll("[data-dseg]").forEach((b) => b.addEventListener("click", () => { store.set("duelSeg", b.dataset.dseg); render(); }));
    main.querySelectorAll("[data-only]").forEach((b) => b.addEventListener("click", () => { store.set("duelOnly", b.dataset.only === "1"); render(); }));
    $("#reveal")?.addEventListener("change", (e) => { store.set("duelReveal", e.target.checked); render(); });
    main.querySelectorAll("[data-dp]").forEach((b) => b.addEventListener("click", async () => {
      const [id, k] = b.dataset.dp.split("|"); const r = rows.find((x) => x.id === Number(id));
      const sc = main.querySelector(`[data-ds="${id}"]`)?.value.trim();
      await save(Number(id), k, /^\d{1,2}-\d{1,2}$/.test(sc || "") ? sc : null, { match: `${r.home} - ${r.away}`, date: r.date, comp: r.comp }); render();
    }));
    main.querySelectorAll("[data-ds]").forEach((inp) => inp.addEventListener("change", async () => {
      const id = Number(inp.dataset.ds), cur = local.get()[id], v = inp.value.trim();
      if (!cur) { F.toast("Choisis d'abord 1, N ou 2"); return; }
      if (v && !/^\d{1,2}-\d{1,2}$/.test(v)) { F.toast("Score au format 2-1"); return; }
      if (v && outcome(v) !== cur.pick) { F.toast("Le score ne correspond pas à ton 1/N/2"); return; }
      await save(id, cur.pick, v || null, cur);
    }));
    $("#csv")?.addEventListener("click", () => {
      const head = ["date", "competition", "match", "score", "resultat", ...names.flatMap((n) => [`${n}_prono`, `${n}_juste`]), "mon_score", "score_flair"];
      const lines = rows.filter((r) => Object.keys(r.pronos).length).map((r) => [r.date, r.comp, `${r.home} - ${r.away}`, r.score || "", r.resultat ? LAB[r.resultat] : "",
        ...names.flatMap((n) => { const p = r.pronos[n]; const q = points(r, n); return [p ? LAB[p.pick] : "", q ? (q.ok ? 1 : 0) : ""]; }), r.pronos[ME]?.score || "", r.score_flair || ""]);
      const csv = [head, ...lines].map((l) => l.map((x) => `"${String(x ?? "").replace(/"/g, '""')}"`).join(";")).join("\n");
      const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
      a.download = `flair-concurrence-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
    });
  }
  window.FlairDuel = { render };
})();
