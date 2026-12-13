@echo off
rem Lance le robot Flair IA sur ton PC et ouvre l'app en local (http://127.0.0.1:8099).
cd /d "%~dp0"
if not exist .venv\Scripts\python.exe (
  python -m venv .venv
  .venv\Scripts\pip install -r requirements.txt
)
if not exist data\flair.sqlite3 if exist "%USERPROFILE%\Documents\MesParisFoot\data\mesparisfoot.sqlite3" (
  mkdir data 2>nul
  echo Copie de l'historique de Mes paris foot...
  copy "%USERPROFILE%\Documents\MesParisFoot\data\mesparisfoot.sqlite3" data\flair.sqlite3 >nul
)
.venv\Scripts\python -m moteur.run --out sortie
start "" http://127.0.0.1:8099/
.venv\Scripts\python outils\serveur_local.py
