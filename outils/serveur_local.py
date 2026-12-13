"""Petit serveur local pour essayer l'app sur ton PC : http://127.0.0.1:8099
L'app est lue dans site/, les données dans sortie/ (produites par le robot)."""
import http.server
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SITE, OUT = ROOT / "site", ROOT / "sortie"


class Handler(http.server.SimpleHTTPRequestHandler):
    def translate_path(self, path):
        p = path.split("?")[0].split("#")[0]
        if p.startswith("/data/"):
            return str(OUT / p.lstrip("/"))
        if p.startswith("/m/"):
            return str(OUT / (p.lstrip("/") + ".html"))
        return str(SITE / ("index.html" if p == "/" else p.lstrip("/")))

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    print("Flair IA en local : http://127.0.0.1:8099  (fermer cette fenêtre pour arrêter)")
    http.server.ThreadingHTTPServer(("127.0.0.1", 8099), Handler).serve_forever()
