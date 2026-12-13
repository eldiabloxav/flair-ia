"""Module H — partage : page légère par match avec aperçu Open Graph et image.

Lien court stable : https://<site>/m/<match_id> (sans compte, sans donnée
personnelle, sans suivi publicitaire). L'image d'aperçu est générée une
fois par palier et mise en cache.
"""
from __future__ import annotations

import html
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from ..config import settings

DISCLAIMER = "Pronostic informatif, aucun résultat garanti. 18+. 09 74 75 13 13"


def share_text(match: dict, probs: dict, confidence: str) -> str:
    return (f"{match['home']} - {match['away']} : 1 {probs['H']:.0%} · N {probs['D']:.0%} · 2 {probs['A']:.0%} "
            f"(confiance {confidence}). {DISCLAIMER}")


def _fmt_date(iso: str) -> str:
    d = datetime.fromisoformat(iso).astimezone(ZoneInfo(settings.timezone))
    jours = ["lun.", "mar.", "mer.", "jeu.", "ven.", "sam.", "dim."]
    return f"{jours[d.weekday()]} {d.day:02d}/{d.month:02d} à {d.hour:02d}h{d.minute:02d}"


def og_image(path: Path, match: dict, probs: dict, confidence: str) -> bool:
    try:
        from PIL import Image, ImageDraw, ImageFont
    except ImportError:
        return False
    W, H = 1200, 630
    img = Image.new("RGB", (W, H), (14, 23, 38))
    d = ImageDraw.Draw(img)

    def font(size, bold=False):
        for name in (("DejaVuSans-Bold.ttf" if bold else "DejaVuSans.ttf"),):
            for base in ("/usr/share/fonts/truetype/dejavu/", ""):
                try:
                    return ImageFont.truetype(base + name, size)
                except OSError:
                    continue
        return ImageFont.load_default()

    d.text((60, 50), "Flair IA", font=font(40, True), fill=(120, 220, 170))
    d.text((60, 105), "Des probabilités, pas des promesses.", font=font(26), fill=(170, 185, 205))
    d.text((60, 190), f"{match['home']}  –  {match['away']}", font=font(56, True), fill=(255, 255, 255))
    d.text((60, 270), f"{match['competition']} · {_fmt_date(match['utc_date'])}", font=font(28), fill=(170, 185, 205))
    x, y, bw, bh = 60, 350, W - 120, 70
    colors = [(64, 140, 255), (120, 130, 150), (255, 150, 60)]
    labels = [("1", probs["H"]), ("N", probs["D"]), ("2", probs["A"])]
    cx = x
    for (lab, p), col in zip(labels, colors):
        w = max(int(bw * p), 4)
        d.rectangle([cx, y, cx + w, y + bh], fill=col)
        if w > 90:
            d.text((cx + 16, y + 16), f"{lab} {p:.0%}", font=font(32, True), fill=(255, 255, 255))
        cx += w
    d.text((60, 450), f"Confiance : {confidence}", font=font(30), fill=(255, 255, 255))
    d.text((60, 560), DISCLAIMER, font=font(22), fill=(170, 185, 205))
    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path, "PNG")
    return True


def share_page(out_dir: Path, match: dict, probs: dict, confidence: str) -> None:
    mid = match["id"]
    has_img = og_image(out_dir / "data" / "og" / f"{mid}.png", match, probs, confidence)
    site = settings.site_url
    title = html.escape(f"{match['home']} - {match['away']} : pronostic Flair IA")
    desc = html.escape(share_text(match, probs, confidence))
    img = f'<meta property="og:image" content="{site}/data/og/{mid}.png">' if has_img and site else ""
    page = f"""<!doctype html><html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>{title}</title>
<meta property="og:title" content="{title}"><meta property="og:description" content="{desc}">
<meta property="og:type" content="website"><meta property="og:url" content="{site}/m/{mid}">{img}
<meta name="twitter:card" content="summary_large_image">
<meta http-equiv="refresh" content="0;url=/#/match/{mid}">
</head><body style="font-family:sans-serif;background:#0e1726;color:#fff;padding:24px">
<p>{desc}</p><p><a style="color:#78dcaa" href="/#/match/{mid}">Ouvrir dans Flair IA</a></p></body></html>"""
    p = out_dir / "m" / f"{mid}.html"
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(page, encoding="utf-8")
