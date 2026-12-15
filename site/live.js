/* Flair IA — scores en direct : toutes les 60 s, seulement quand des matchs sont en cours et que l'app est à l'écran. */
"use strict";
(function () {
  const F = window.Flair;
  const live = new Map();          // id du match Flair -> { state, short, elapsed, home, away, events, ht }
  let cards = [], timer = null, lastOk = null, error = null;
  const WINDOW_BEFORE = 5 * 60e3, WINDOW_AFTER = 3.5 * 3600e3;

  function candidates() {
    const now = Date.now();
    return cards.filter((m) => m.apif_id && m.status !== "terminé" && m.status !== "annulé"
      && new Date(m.utc_date).getTime() - WINDOW_BEFORE <= now && now <= new Date(m.utc_date).getTime() + WINDOW_AFTER
      && (live.get(m.id)?.state !== "fini" || Date.now() - (live.get(m.id)?.seen || 0) < 30 * 60e3));
  }
  async function poll() {
    if (document.visibilityState !== "visible") return;
    try { cards = (await F.api("matches.json")).matches || []; } catch { return; }
    const c = candidates().filter((m) => live.get(m.id)?.state !== "fini");
    if (!c.length) { schedule(); return; }
    const byApif = new Map(c.map((m) => [m.apif_id, m.id]));
    let changed = false;
    for (let i = 0; i < c.length; i += 20) {
      try {
        const r = await fetch(`/api/live?ids=${c.slice(i, i + 20).map((m) => m.apif_id).sort((a, b) => a - b).join("-")}`);
        const j = await r.json();
        if (!j.ok) { error = j.error; continue; }
        error = null; lastOk = j.at;
        for (const x of j.matches) {
          const id = byApif.get(x.apif); if (!id) continue;
          const old = live.get(id);
          if (!old || old.home !== x.home || old.away !== x.away || old.elapsed !== x.elapsed || old.state !== x.state) changed = true;
          live.set(id, { ...x, seen: Date.now() });
        }
      } catch (e) { error = String(e); }
    }
    if (changed) document.dispatchEvent(new CustomEvent("flair-live"));
    schedule();
  }
  function schedule() {
    clearTimeout(timer);
    const anySoon = cards.some((m) => m.apif_id && m.status !== "terminé" && Math.abs(new Date(m.utc_date).getTime() - Date.now()) < 4 * 3600e3);
    timer = setTimeout(poll, anySoon ? 60e3 : 10 * 60e3);
  }
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") poll(); });

  /* ---------- Affichage ---------- */
  const minute = (L) => (L.short === "HT" ? "Mi-temps" : L.short === "BT" ? "Pause" : L.short === "P" ? "Tirs au but" : L.elapsed != null ? `${L.elapsed}${L.extra ? "+" + L.extra : ""}'` : "En cours");
  function badge(L) {
    if (!L) return "";
    if (L.state === "live") return `<span class="livebadge">● ${F.esc(minute(L))}</span>`;
    if (L.state === "fini") return `<span class="livebadge end">Terminé</span>`;
    if (L.state === "annulé") return `<span class="livebadge end">Reporté</span>`;
    return "";
  }
  const ICON = { but: "⚽", pen: "⚽ (pen.)", csc: "⚽ (c.s.c.)", rouge: "🟥", pen_rate: "❌ pen. manqué" };
  function box(m) {
    const L = live.get(Number(m.id)); if (!L || L.state === "avant") return "";
    return `<div class="livebox${L.state === "live" ? " on" : ""}"><div class="lb-top">${badge(L)}<span class="lb-score">${L.home ?? 0} - ${L.away ?? 0}</span>
      ${L.ht && L.ht.home != null ? `<span class="small">mi-temps ${L.ht.home}-${L.ht.away}</span>` : "<span></span>"}</div>
      ${(L.events || []).length ? `<ul class="lb-ev">${L.events.map((e) => `<li class="${e.side}"><b>${F.esc(String(e.min))}'</b> ${ICON[e.type] || ""} ${F.esc(e.player)}</li>`).join("")}</ul>` : ""}</div>`;
  }
  /** État d'un pari pendant le match : gagnant / perdant « en ce moment », ou réglé si le match est fini. */
  function legState(matchId, key) {
    const L = live.get(Number(matchId)); const w = window.FlairGame?._test?.legWins;
    if (!L || !w || L.home == null || (L.state !== "live" && L.state !== "fini")) return null;
    return { ok: w(key, L.home, L.away), final: L.state === "fini", score: `${L.home}-${L.away}`, txt: L.state === "fini" ? "Terminé" : minute(L) };
  }
  function legBadge(matchId, key) {
    const s = legState(matchId, key); if (!s) return "";
    return `<span class="legst ${s.ok ? "ok" : "ko"}${s.final ? " final" : ""}">${s.ok ? "✅" : "❌"} ${s.score} · ${F.esc(s.txt)}</span>`;
  }

  /* Mise à jour de l'écran sans tout recharger */
  document.addEventListener("flair-live", () => {
    const now = Date.now(), seen = F.store.get("seen", {});
    document.querySelectorAll("[data-mid]").forEach((el) => {
      const m = cards.find((x) => x.id === Number(el.dataset.mid)); if (!m) return;
      const tmp = document.createElement("div"); tmp.innerHTML = F.row(m, now, seen); el.replaceWith(tmp.firstElementChild);
    });
    const lb = document.getElementById("liveBox");
    if (lb) { const m = cards.find((x) => x.id === Number(lb.dataset.id)); if (m) lb.innerHTML = box(m); }
    const h = location.hash;
    const typing = ["INPUT", "TEXTAREA"].includes(document.activeElement?.tagName) || F.dlg.open;
    if (/^#\/tickets/.test(h) && !typing && ["mon", "joues"].includes(F.store.get("tkSeg"))) F.route();
    if (/^#\/jeu\/?$/.test(h) && !typing && F.store.get("jeuTab", "duel") === "duel" && window.FlairDuel) window.FlairDuel.render();
  });

  window.FlairLive = { get: (id) => live.get(Number(id)), badge, box, legBadge, legState, poll, status: () => ({ lastOk, error, n: live.size }) };
  setTimeout(poll, 1500);
})();
