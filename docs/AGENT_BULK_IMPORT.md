# Küchenbuch – Agent-Spezifikation für URL-zu-Bulk-ZIP-Imports

Dieses Dokument dient als verbindliche Arbeitsanweisung (System-Prompt / Skill) für KI-Agents, die aus einer oder mehreren Rezept-URLs ein **direkt importierbares Bulk-ZIP-Archiv** für das Küchenbuch (`POST /api/v1/cookbook/import/zip` bzw. UI unter *Haushalt → Bulk-Import (.zip)*) erzeugen sollen.

> **Tipp:** In der App gibt es zusätzlich den haushaltsspezifischen Endpunkt `GET /api/v1/cookbook/agent-guide.md`, der dieses Format inklusive der aktuell im Haushalt angelegten eigenen Labels, Geräte und privaten Zutaten ausliefert.

---

## 1. Aufgabe & Ablauf für den Agent

**Input:** Eine Liste von Rezept-URLs (oder Rezepttexten).  
**Output:** Genau eine `.zip`-Datei, die beim Hochladen in das Küchenbuch ohne Fehler importiert wird.

### Empfohlener Workflow
1. Für jede URL die Seite abrufen (siehe Abschnitt 6: *URL-Extraktions-Playbook*).
2. Strukturierte Rezeptdaten ins Zielschema (`CookbookManifest`, `format_version: 1`) überführen.
3. Passende Bilder (Cover + optionale Schrittbilder) herunterladen, sicher benennen und im Ordner `images/` ablegen.
4. `manifest.json` erzeugen und **mit dem Validierungsskript (Abschnitt 8) gegen alle Regeln prüfen**, bevor das ZIP übergeben wird.

---

## 2. Exakte ZIP-Struktur & Sicherheitslimits

Das Backend validiert hochgeladene ZIP-Archive sehr streng gegen Zip-Bombs, Zip-Slip (Path Traversal) und unerlaubte Dateitypen:

```text
kochbuch-import.zip
├── manifest.json          # Pflicht, genau im Root, UTF-8 JSON, max. 5 MB
└── images/                # Optionales Verzeichnis (keine weiteren Unterordner!)
    ├── pasta-cover.jpg
    ├── pasta-step-1.webp
    └── kuchen-cover.png
```

### Harte Regeln (Verstöße führen zu `400 Bad Request`)
- **Erlaubte Pfade:** Ausschließlich `manifest.json` sowie Dateien, die exakt auf `^images/[A-Za-z0-9._-]+\.(webp|png|jpg|jpeg)$` passen.
  - Keine Leerzeichen, keine Umlaute (`ä/ö/ü/ß`), keine Klammern, keine Unterordner wie `images/pasta/cover.jpg`.
  - Keine versteckten Dateien oder Systemdateien wie `.DS_Store`, `Thumbs.db`, `README.md`.
- **Keine Backslashes (`\`), keine `..`, keine führenden `/`, keine Symlinks.**
- **Größenlimits:**
  - Maximale ZIP-Größe: **50 MB**
  - Maximale Anzahl Einträge im ZIP: **500**
  - Maximale Größe `manifest.json`: **5 MB**
  - Maximale unkomprimierte Größe pro Einzeldatei: **10 MB**
  - Maximale unkomprimierte Gesamtgröße: **100 MB**
  - Maximale Kompressionsrate: **100:1**
- **Bilder:** Werden serverseitig mit Pillow neu kodiert (`thumb`, `medium`, `large` als WebP). Jede Datei in `images/` muss ein valides Bild sein.

---

## 3. Vollständige `manifest.json`-Spezifikation (`format_version: 1`)

### Root-Objekt (`CookbookManifest`)

| Feld | Typ | Pflicht | Beschreibung |
|---|---|---|---|
| `format_version` | `int` | Ja | Immer `1` |
| `exported_at` | `string` | Ja | ISO-8601 Timestamp, z. B. `"2026-12-06T19:00:00Z"` |
| `household_name` | `string` | Ja | Name des Ziel-Kochbuchs (z. B. `"Import"` oder `"Unser Kochbuch"`) |
| `recipes` | `ExportRecipe[]` | Ja | Liste der zu importierenden Rezepte |

### Rezept-Objekt (`ExportRecipe`)

| Feld | Typ | Pflicht / Default | Regeln / Werte |
|---|---|---|---|
| `title` | `string` | **Pflicht** | 1–200 Zeichen |
| `description` | `string \| null` | `null` | Kurze Einleitung / Zusammenfassung (inkl. optionaler Quellenangabe) |
| `status` | `"draft" \| "published"` | `"published"` | **Empfehlung für Agent-Imports: `"draft"`**, damit der Nutzer kurz gegenlesen & freigeben kann |
| `cover_image_file` | `string \| null` | `null` | z. B. `"images/mein-rezept.jpg"` oder `null` |
| `yield_type` | `"servings" \| "count"` | `"servings"` | `"servings"` (Portionen/Personen) oder `"count"` (Stückzahl wie Waffeln/Muffins) |
| `yield_value` | `number` | `4.0` | **Muss `> 0` sein** |
| `yield_unit` | `string` | `"Personen"` | 1–60 Zeichen, z. B. `"Personen"`, `"Portionen"`, `"Stück"`, `"Waffeln"` |
| `difficulty` | `"easy" \| "medium" \| "hard"` | `"medium"` | Schwierigkeitsgrad |
| `time_mode` | `"manual" \| "auto"` | `"auto"` | Bei `"auto"` berechnet das Backend `total_time_minutes` aus der Summe der Schrittzeiten |
| `prep_time_minutes` | `int \| null` | `null` | Optional `>= 0` |
| `cook_time_minutes` | `int \| null` | `null` | Optional `>= 0` |
| `total_time_minutes` | `int \| null` | `null` | Optional `>= 0` (bei `"auto"` automatisch überschrieben) |
| `labels` | `ExportLabelItem[]` | `[]` | `{ "name": string (1..80), "color": "#hex" }` |
| `equipment` | `string[]` | `[]` | Gerätenamen, z. B. `["Backofen", "Pfanne"]` |
| `ingredients` | `ExportRecipeIngredient[]` | `[]` | Strukturierte Zutatenliste |
| `steps` | `ExportStep[]` | `[]` | Nummerierte Zubereitungsschritte |

### Zutat im Rezept (`ExportRecipeIngredient`)

| Feld | Typ | Pflicht / Default | Regeln |
|---|---|---|---|
| `ref` | `string` | **Pflicht** | Eindeutiger Referenz-Key innerhalb des Rezepts (z. B. `"ing_1"`, `"mehl"`), 1–64 Zeichen |
| `ingredient_name` | `string` | **Pflicht** | Kanonischer deutscher Zutatenname (1–120 Zeichen) |
| `category` | `string` | `"other"` | Eine der 15 kanonischen Kategorien aus Abschnitt 5 (wird verwendet, falls die Zutat neu angelegt wird) |
| `is_pantry_staple` | `bool` | `false` | `true` für Vorrats-Basics (Salz, Pfeffer, Öl, Wasser, gängige Gewürze) |
| `amount` | `number` | **Pflicht** | **Muss strikt `> 0` sein!** |
| `unit` | `string` | **Pflicht** | 1–40 Zeichen, z. B. `"g"`, `"kg"`, `"ml"`, `"l"`, `"Stück"`, `"EL"`, `"TL"`, `"Prise"`, `"Packung"`, `"Bund"`, `"Tasse"` |
| `note` | `string \| null` | `null` | Max. 200 Zeichen, z. B. `"fein gehackt"`, `"zimmerwarm"`, `"nach Geschmack"` |
| `group_name` | `string \| null` | `null` | Optionale Zutatengruppe (max. 120 Zeichen), z. B. `"Für den Teig"`, `"Für die Sauce"`, `"Topping"` |
| `sort_order` | `int` | `0` | Reihenfolge (0, 1, 2, …) |

### Schritt im Rezept (`ExportStep`)

| Feld | Typ | Pflicht / Default | Regeln |
|---|---|---|---|
| `step_number` | `int` | **Pflicht** | Aufsteigend ab `1` (`1, 2, 3, ...`) |
| `group_name` | `string \| null` | `null` | Optionale Schritt-Gruppe (max. 120 Zeichen), z. B. `"Vorbereitung"`, `"Teig"`, `"Backen & Servieren"` |
| `title` | `string \| null` | `null` | Kurzer Schritttitel (max. 160 Zeichen), z. B. `"Gemüse anbraten"` |
| `instruction` | `string` | `""` | Klare Schrittanweisung mit `{{PLACEHOLDER}}`-Tokens |
| `duration_minutes` | `int \| null` | `null` | Dauer dieses Schritts in Minuten (`>= 0`) |
| `duration_type` | `"active" \| "passive"` | `"active"` | `"active"` (Arbeitszeit) oder `"passive"` (Backen, Köcheln, Gehen, Kühlen) |
| `step_ingredients` | `ExportStepIngredient[]` | `[]` | Zuordnung der in diesem Schritt verwendeten Zutaten |
| `image_files` | `string[]` | `[]` | Liste von Bildpfaden, z. B. `["images/pasta-step-1.jpg"]` |

### Zutatenzuordnung im Schritt (`ExportStepIngredient`)

| Feld | Typ | Pflicht | Regeln |
|---|---|---|---|
| `recipe_ingredient_ref` | `string` | **Pflicht** | Muss exakt auf ein `ref` aus `recipes[*].ingredients` desselben Rezepts verweisen |
| `allocation_mode` | `"percent" \| "amount"` | `"percent"` | `"percent"` (Anteil in %: `1..100`) oder `"amount"` (absolut in der Einheit der Zutat) |
| `allocation_value` | `number` | **Pflicht** | **Muss `> 0` sein** (z. B. `50` bei `"percent"` für die Hälfte) |
| `placeholder_key` | `string` | **Pflicht** | 1–64 Zeichen, z. B. `"ZUTAT1"`. Im `instruction`-Text als `{{ZUTAT1}}` einbetten! |

---

## 4. Verknüpfungsregeln für `{{PLACEHOLDER}}` & Live-Skalierung

Das Küchenbuch skaliert Mengen in den Zubereitungsschritten **automatisch live mit**, wenn jemand die Portionen oder eine einzelne Zutat anpasst — aber nur, wenn die Platzhalter sauber verdrahtet sind:

1. **Keine hartcodierten Mengen in `instruction` schreiben**, wenn eine Zutat aus der Zutatenliste gemeint ist!
   - **Falsch:** `"250 g Mehl und 2 Eier verrühren."`
   - **Richtig:** `"{{ZUTAT1}} und {{ZUTAT2}} in einer Schüssel verrühren."` mit passenden `step_ingredients`.
2. **Teilmengen sauber aufteilen:** Wenn z. B. `100 g Butter` insgesamt benötigt werden, aber `60 g` in Schritt 1 (Teig) und `40 g` in Schritt 3 (Glasur) verwendet werden:
   - Entweder `allocation_mode: "percent"` mit `allocation_value: 60` in Schritt 1 und `40` in Schritt 3,
   - Oder `allocation_mode: "amount"` mit `allocation_value: 60` bzw. `40`.
   - Die Summe der Prozentanteile einer Zutat über alle Schritte sollte idealerweise **100 %** ergeben (nicht > 100 %).
3. **Eindeutige `placeholder_key`s pro Schritt:** Innerhalb eines Schritts fortlaufend `ZUTAT1`, `ZUTAT2`, `ZUTAT3`, … verwenden. Jedes `{{KEY}}` in `instruction` muss in `step_ingredients` desselben Schritts existieren.

---

## 5. Kanonische Vokabulare & Kategorien

### Zutaten-Kategorien (`category`)
Verwende immer exakt einen der folgenden Keys:

| Key | Bedeutung (Supermarkt-Abteilung) |
|---|---|
| `produce` | Obst & Gemüse |
| `meat_fish` | Fleisch, Geflügel & Fisch |
| `dairy_eggs` | Milchprodukte & Eier |
| `plant_alternatives` | Pflanzliche Alternativen (Hafermilch, Tofu, veganer Käse, …) |
| `bakery_grains` | Brot, Backwaren & Getreide (Haferflocken, Couscous, Wraps, …) |
| `flour_baking` | Mehl & Backzutaten (Weizenmehl Type 405, Dinkelmehl Type 630, Zucker, Hefe, …) |
| `pasta_rice_legumes` | Nudeln, Reis & trockene Hülsenfrüchte |
| `canned_jarred` | Konserven & Gläser (Passierte Tomaten, Kokosmilch, Brühe, Pesto, …) |
| `spices_herbs` | Gewürze & Kräuter |
| `oils_sauces` | Öle, Essig & Soßen (inkl. Sojasoße, Senf, Honig, Sirup) |
| `nuts_seeds` | Nüsse, Samen & Trockenfrüchte |
| `frozen` | Tiefkühlkost |
| `beverages` | Getränke (Wasser, Wein zum Kochen, Säfte, Kaffee, …) |
| `sweets_snacks` | Süßes & Snacks (Schokolade, Kekse, …) |
| `other` | Sonstiges (nur falls keine andere Kategorie passt) |

### Standard-Labels (inkl. empfohlener Farben)
- `Frühstück` (`#f59e0b`), `Kaffee & Kuchen` (`#b45309`), `Mittagessen` (`#10b981`), `Dinner` (`#6366f1`), `Snack` (`#ec4899`), `Dessert` (`#f43f5e`), `Herzhaft` (`#ea580c`), `Süß` (`#d946ef`), `Backen` (`#d97706`), `Kochen` (`#059669`), `Vegetarisch` (`#22c55e`), `Vegan` (`#16a34a`), `Schnell` (`#0ea5e9`), `Meal Prep` (`#8b5cf6`), `Getränke` (`#06b6d4`)

### Standard-Geräte
`Backofen`, `Pfanne`, `Topf`, `Handrührgerät`, `Waffeleisen`, `Mixer`, `Küchenmaschine`, `Auflaufform`, `Backblech`, `Schneebesen`, `Pürierstab`, `Heißluftfritteuse`, `Springform`, `Kastenform`

### Standard-Einheiten (Deutsch)
`g`, `kg`, `ml`, `l`, `Stück`, `EL`, `TL`, `Prise`, `Packung`, `Bund`, `Tasse`, `Dose`, `Glas`, `Scheibe`, `Zehe`, `Zweig`

---

## 6. URL-Extraktions-Playbook

1. **JSON-LD zuerst prüfen:** Fast alle modernen Rezept-Websites (Chefkoch, Eat Smarter, Küchengötter, NYT Cooking, BBC Good Food, Blogs) enthalten `<script type="application/ld+json">` mit `"@type": "Recipe"` (oder verschachtelt in `@graph`). Dort stehen Titel, Portionen (`recipeYield`), Zeiten (`prepTime`/`cookTime` als ISO-8601 `PT20M`), `recipeIngredient`, `recipeInstructions` (`HowToStep` / `HowToSection` → perfekt für `group_name`!) und `image`.
2. **HTML-/Text-Fallback:** Falls kein JSON-LD existiert, Hauptinhalt der Seite extrahieren und manuell strukturieren.
3. **Sprache & Normalisierung:**
   - Fremdsprachige Rezepte (z. B. Englisch) komplett und idiomatisch ins Deutsche übersetzen (inkl. Umrechnung von Cups/Oz/°F in `g`/`ml`/°C, sofern sinnvoll; `°F` → `°C` umrechnen!).
   - Brüche in Dezimalzahlen umwandeln: `½` → `0.5`, `¼` → `0.25`, `¾` → `0.75`, `⅓` → `0.33`.
   - Bereiche in Mittelwert umwandeln + Hinweis: `"2–3 EL"` → `amount: 2.5, unit: "EL", note: "2–3 EL"`.
   - Zutaten ohne Mengenangabe (`"Salz nach Geschmack"`, `"etwas Öl zum Braten"`): **`amount` darf nie `0` oder `null` sein!** → `amount: 1, unit: "Prise", note: "nach Geschmack"` bzw. `amount: 1, unit: "EL", note: "zum Braten"`.
   - Mengen und Zubereitungshinweise trennen: `"200 g Zwiebeln, fein gewürfelt"` → `ingredient_name: "Zwiebeln"`, `amount: 200`, `unit: "g"`, `note: "fein gewürfelt"`.
   - Einheitliche Schreibweise bestehender Standardzutaten nutzen (z. B. `Dinkelmehl Type 630`, `Weizenmehl Type 405`, `Gehackte Tomaten`, `Hähnchenbrustfilet`, `Zwiebeln`, `Knoblauch`).
4. **Bilder sicher behandeln:**
   - Cover-Bild (höchste sinnvolle Auflösung) herunterladen und z. B. als `images/<slug>-cover.jpg` speichern.
   - Dateinamen strikt bereinigen (`re.sub(r"[^A-Za-z0-9._-]+", "-", name)`).
   - Wenn ein Bild-Download fehlschlägt (403 Hotlink-Schutz, Timeout, kein gültiges Bildformat), **niemals eine HTML-Fehlerseite als `.jpg` speichern** — sondern das Bild weglassen (`cover_image_file: null` bzw. aus `image_files` entfernen).
5. **Duplikate vermeiden & Beschreibung:** Falls sinnvoll, die Quell-URL kurz am Ende von `description` vermerken (z. B. `"Quelle: https://..."`).

---

## 7. Vollständiges Beispiel-`manifest.json`

```json
{
  "format_version": 1,
  "exported_at": "2026-12-06T19:00:00Z",
  "household_name": "Unser Kochbuch",
  "recipes": [
    {
      "title": "Dinkel-Orangen-Kuchen mit Schokoglasur",
      "description": "Saftiger Rührkuchen mit feinem Orangenaroma und dunkler Kuvertüre. Quelle: https://beispiel.de/orangen-kuchen",
      "status": "draft",
      "cover_image_file": "images/orangen-kuchen-cover.jpg",
      "yield_type": "count",
      "yield_value": 12,
      "yield_unit": "Stücke",
      "difficulty": "easy",
      "time_mode": "auto",
      "prep_time_minutes": 20,
      "cook_time_minutes": 45,
      "total_time_minutes": 65,
      "labels": [
        { "name": "Backen", "color": "#d97706" },
        { "name": "Kaffee & Kuchen", "color": "#b45309" },
        { "name": "Süß", "color": "#d946ef" }
      ],
      "equipment": ["Backofen", "Kastenform", "Handrührgerät"],
      "ingredients": [
        {
          "ref": "ing_butter",
          "ingredient_name": "Butter",
          "category": "dairy_eggs",
          "is_pantry_staple": false,
          "amount": 200,
          "unit": "g",
          "note": "weich",
          "group_name": "Für den Teig",
          "sort_order": 0
        },
        {
          "ref": "ing_zucker",
          "ingredient_name": "Zucker",
          "category": "flour_baking",
          "is_pantry_staple": false,
          "amount": 180,
          "unit": "g",
          "note": null,
          "group_name": "Für den Teig",
          "sort_order": 1
        },
        {
          "ref": "ing_eier",
          "ingredient_name": "Eier",
          "category": "dairy_eggs",
          "is_pantry_staple": false,
          "amount": 4,
          "unit": "Stück",
          "note": "Größe M",
          "group_name": "Für den Teig",
          "sort_order": 2
        },
        {
          "ref": "ing_mehl",
          "ingredient_name": "Dinkelmehl Type 630",
          "category": "flour_baking",
          "is_pantry_staple": false,
          "amount": 250,
          "unit": "g",
          "note": null,
          "group_name": "Für den Teig",
          "sort_order": 3
        },
        {
          "ref": "ing_bp",
          "ingredient_name": "Backpulver",
          "category": "flour_baking",
          "is_pantry_staple": false,
          "amount": 2,
          "unit": "TL",
          "note": null,
          "group_name": "Für den Teig",
          "sort_order": 4
        },
        {
          "ref": "ing_orangen",
          "ingredient_name": "Orangen",
          "category": "produce",
          "is_pantry_staple": false,
          "amount": 2,
          "unit": "Stück",
          "note": "Bio, Abrieb und Saft",
          "group_name": "Für den Teig",
          "sort_order": 5
        },
        {
          "ref": "ing_kuvertuere",
          "ingredient_name": "Kuvertüre Zartbitter",
          "category": "flour_baking",
          "is_pantry_staple": false,
          "amount": 150,
          "unit": "g",
          "note": null,
          "group_name": "Für die Glasur",
          "sort_order": 6
        }
      ],
      "steps": [
        {
          "step_number": 1,
          "group_name": "Teig zubereiten",
          "title": "Butter und Zucker schaumig schlagen",
          "instruction": "Backofen auf 180 °C Ober-/Unterhitze vorheizen. {{ZUTAT1}} mit {{ZUTAT2}} schaumig rühren, dann {{ZUTAT3}} einzeln unterrühren.",
          "duration_minutes": 10,
          "duration_type": "active",
          "step_ingredients": [
            { "recipe_ingredient_ref": "ing_butter", "allocation_mode": "percent", "allocation_value": 100, "placeholder_key": "ZUTAT1" },
            { "recipe_ingredient_ref": "ing_zucker", "allocation_mode": "percent", "allocation_value": 100, "placeholder_key": "ZUTAT2" },
            { "recipe_ingredient_ref": "ing_eier", "allocation_mode": "percent", "allocation_value": 100, "placeholder_key": "ZUTAT3" }
          ],
          "image_files": []
        },
        {
          "step_number": 2,
          "group_name": "Teig zubereiten",
          "title": "Mehl und Orangen unterheben",
          "instruction": "{{ZUTAT1}} mit {{ZUTAT2}} mischen und kurz unterrühren. Schalenabrieb und Saft von {{ZUTAT3}} unterheben.",
          "duration_minutes": 10,
          "duration_type": "active",
          "step_ingredients": [
            { "recipe_ingredient_ref": "ing_mehl", "allocation_mode": "percent", "allocation_value": 100, "placeholder_key": "ZUTAT1" },
            { "recipe_ingredient_ref": "ing_bp", "allocation_mode": "percent", "allocation_value": 100, "placeholder_key": "ZUTAT2" },
            { "recipe_ingredient_ref": "ing_orangen", "allocation_mode": "percent", "allocation_value": 100, "placeholder_key": "ZUTAT3" }
          ],
          "image_files": []
        },
        {
          "step_number": 3,
          "group_name": "Backen & Glasieren",
          "title": "Kuchen backen",
          "instruction": "Teig in eine gefettete Kastenform füllen und 45 Minuten goldbraun backen. Danach vollständig auskühlen lassen.",
          "duration_minutes": 45,
          "duration_type": "passive",
          "step_ingredients": [],
          "image_files": []
        },
        {
          "step_number": 4,
          "group_name": "Backen & Glasieren",
          "title": "Schokoglasur auftragen",
          "instruction": "{{ZUTAT1}} über dem Wasserbad schmelzen und über den ausgekühlten Kuchen gießen.",
          "duration_minutes": 10,
          "duration_type": "active",
          "step_ingredients": [
            { "recipe_ingredient_ref": "ing_kuvertuere", "allocation_mode": "percent", "allocation_value": 100, "placeholder_key": "ZUTAT1" }
          ],
          "image_files": []
        }
      ]
    }
  ]
}
```

---

## 8. Selbstprüfungs- & Pack-Skript (Python)

Führe dieses Skript auf dem erzeugten Arbeitsordner (mit `manifest.json` und `images/`) aus, um vor der Abgabe **100 % ZIP- und Schema-Konformität** zu garantieren:

```python
#!/usr/bin/env python3
"""Validate a recipe folder and pack it into a hardened Küchenbuch bulk-import ZIP."""
import json
import re
import sys
import zipfile
from pathlib import Path
from PIL import Image

IMAGE_RE = re.compile(r"^images/[A-Za-z0-9._-]+\.(webp|png|jpg|jpeg)$", re.IGNORECASE)
PLACEHOLDER_RE = re.compile(r"\{\{([^}]+)\}\}")
VALID_CATEGORIES = {
    "produce", "meat_fish", "dairy_eggs", "plant_alternatives",
    "bakery_grains", "flour_baking", "pasta_rice_legumes", "canned_jarred",
    "spices_herbs", "oils_sauces", "nuts_seeds", "frozen",
    "beverages", "sweets_snacks", "other",
}


def validate_and_pack(src_dir: Path, out_zip: Path) -> None:
    manifest_path = src_dir / "manifest.json"
    if not manifest_path.is_file():
        raise SystemExit("FEHLER: manifest.json fehlt im Zielordner.")

    data = json.loads(manifest_path.read_text(encoding="utf-8"))
    assert data.get("format_version") == 1, "format_version muss 1 sein"
    recipes = data.get("recipes", [])
    assert isinstance(recipes, list) and len(recipes) > 0, "recipes darf nicht leer sein"

    referenced_images: set[str] = set()
    for r_idx, recipe in enumerate(recipes):
        title = recipe.get("title", "").strip()
        assert title, f"recipes[{r_idx}].title fehlt"
        assert float(recipe.get("yield_value", 0)) > 0, f"recipes[{r_idx}].yield_value muss > 0 sein"

        refs: set[str] = set()
        for i_idx, ing in enumerate(recipe.get("ingredients", [])):
            ref = ing["ref"]
            assert ref not in refs, f"Doppeltes ref '{ref}' in '{title}'"
            refs.add(ref)
            assert float(ing["amount"]) > 0, f"'{title}' Zutat {i_idx}: amount muss > 0 sein"
            cat = ing.get("category", "other")
            assert cat in VALID_CATEGORIES, f"'{title}' Zutat {i_idx}: unbekannte category '{cat}'"

        if recipe.get("cover_image_file"):
            referenced_images.add(recipe["cover_image_file"])

        pct_sums: dict[str, float] = {}
        for step in recipe.get("steps", []):
            keys_in_step: set[str] = set()
            for si in step.get("step_ingredients", []):
                rref = si["recipe_ingredient_ref"]
                assert rref in refs, f"'{title}' Schritt {step['step_number']}: unbekanntes ref '{rref}'"
                assert float(si["allocation_value"]) > 0
                pkey = si["placeholder_key"]
                keys_in_step.add(pkey)
                if si.get("allocation_mode", "percent") == "percent":
                    pct_sums[rref] = pct_sums.get(rref, 0.0) + float(si["allocation_value"])

            for found in PLACEHOLDER_RE.findall(step.get("instruction", "")):
                assert found in keys_in_step, (
                    f"'{title}' Schritt {step['step_number']}: Platzhalter '{{{{{found}}}}}' "
                    "fehlt in step_ingredients"
                )
            for img_rel in step.get("image_files", []):
                referenced_images.add(img_rel)

        for rref, pct in pct_sums.items():
            if pct > 100.5:
                print(f"WARNUNG '{title}': Prozent-Summe für '{rref}' ist {pct:.1f}% (> 100%)")

    # Verify all referenced images exist, match regex, and decode cleanly via Pillow
    for rel in sorted(referenced_images):
        assert IMAGE_RE.match(rel), f"Ungültiger Bildpfad '{rel}' (muss {IMAGE_RE.pattern} erfüllen)"
        img_file = src_dir / rel
        assert img_file.is_file(), f"Referenziertes Bild fehlt: {img_file}"
        assert img_file.stat().st_size <= 10 * 1024 * 1024, f"Bild > 10 MB: {rel}"
        with Image.open(img_file) as im:
            im.verify()

    with zipfile.ZipFile(out_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.write(manifest_path, "manifest.json")
        for rel in sorted(referenced_images):
            zf.write(src_dir / rel, rel)

    size_mb = out_zip.stat().st_size / (1024 * 1024)
    assert size_mb <= 50.0, f"ZIP überschreitet 50 MB ({size_mb:.2f} MB)"
    print(f"OK: {len(recipes)} Rezepte, {len(referenced_images)} Bilder -> {out_zip} ({size_mb:.2f} MB)")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("Verwendung: python validate_and_pack.py <quellordner> <ziel.zip>")
    validate_and_pack(Path(sys.argv[1]), Path(sys.argv[2]))
```
