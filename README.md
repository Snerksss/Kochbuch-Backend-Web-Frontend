# Küchenbuch – Rezepte-Web-App

Moderne Full-Stack Rezepte-Web-App zum gemeinsamen Sammeln, Suchen, Skalieren und Nachkochen von Rezepten.

## Features
- **Accounts & Haushalte (Gemeinsames Kochbuch)**: Registrierung, Login, sofort widerrufbares Session-/Token-System (inkl. „Alle Geräte abmelden“) und Einladungscodes für Partner:in, Familie & Freunde.
- **Geführter Rezept-Wizard mit Draft-System**: Schrittweise Erstellung (Basisdaten → Zutaten → Schritte → Vorschau) mit jederzeitiger Entwurfsspeicherung.
- **Smarte Zutatenzuordnung in Steps**: Zutaten anteilig per **Slider** und **Toggle zwischen Prozent (%) und Einheit (g/ml/Stück)** in Schritte einfügen (`{{ZUTAT1}}`).
- **Live-Skalierung**: Portionen oder Stückzahl (z. B. 10 Waffeln → 5) per `+`/`-` ändern ODER direkt auf eine beliebige Zutat klicken (z. B. 3 Eier → 2) – alle anderen Zutaten und Schritt-Mengen werden live (max. 2 Nachkommastellen) neu berechnet.
- **Suche, Filter & Glücksrad**: Fuzzy- & Wildcard-Suche (z. B. `Woffeln` findet `Vanille Waffeln`), Label-Filter (Standard + eigene Labels), Geräte-Filter, Schwierigkeit, Zeit und **Zutaten-Filter mit Mix / Whitelist / Blacklist** sowie animiertem **Glücksrad** über die Suchergebnisse.
- **Koch-Modus (Step-by-Step)**: Ablenkungsfreie Einzel-Schritt-Ansicht für Handy/Tablet mit eingebautem Countdown-Timer.
- **Geschützter Bildspeicher (RustFS / S3)**: Automatische Generierung von 3 WebP-Größen (`thumb`, `medium`, `large`) im privaten RustFS-Bucket, Auslieferung ausschließlich nach Auth- & Haushaltsprüfung.

## Schnellstart mit Docker Compose

1. Optional `.env` aus `.env.example` anlegen und Secrets anpassen:
   ```bash
   cp .env.example .env
   ```
2. Kompletten Stack starten:
   ```bash
   docker compose up --build
   ```
3. Öffnen im Browser:
   - **Web-App**: http://localhost:8080
   - **FastAPI OpenAPI Docs**: http://localhost:8000/docs
   - **RustFS Console**: http://localhost:9001

## Lokale Entwicklung & Tests

### Backend (Python 3.13 + `uv`)
```bash
cd backend
uv sync
uv run pytest -v
uv run uvicorn app.main:app --reload
```

### Frontend (TypeScript + React + Vite)
```bash
cd frontend
npm install
npm run dev
```
