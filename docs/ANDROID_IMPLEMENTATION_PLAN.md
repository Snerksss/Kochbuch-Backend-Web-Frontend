# Android-Implementierungsplan: Küchenbuch Feature-Update (v2)

Dieses Dokument beschreibt alle **Backend-API-Änderungen**, **Datenmodelle (DTOs)** und **UI-/Architektur-Anpassungen**, um die bestehende Android-App (analog zur Web-App aufgebaut) vollständig auf den neuen Stand zu bringen.

---

## 1. Überblick & empfohlene Umsetzungsreihenfolge

Alle bestehenden Endpunkte bleiben **abwärtskompatibel** (neue Felder haben sinnvolle Defaults / sind optional). Die Android-Erweiterungen können daher schrittweise ausgerollt werden:

1. **DTOs & Katalog-Update** (`IngredientCategory`, `category`, `group_name`, `last_cooked_at`, `cook_count`) + **Neuer-Zutaten-Wizard** (`scope`: `household` vs. `global`).
2. **Zutaten- & Schritt-Gruppen** in Rezept-Detail, Koch-Modus und Rezept-Wizard.
3. **Haushalts-Notizen & Koch-Log** („Heute gekocht“, Notizen CRUD).
4. **Einkaufsliste** (neuer Bottom-Tab / Screen, Kategorie-Gruppierung, „Auf die Einkaufsliste“ aus Rezepten mit `scaleFactor`).
5. **Öffentliches Read-Only Teilen** (Share-Sheet + Link-Verwaltung + optional Deep-Link/App-Link für `/share/{token}`).
6. **Kochbuch löschen & 30-Tage-Papierkorb** (inkl. Fallback-Screen, wenn alle Kochbücher im Papierkorb liegen).
7. **Agent-Anleitung Export/Teilen** (`GET /api/v1/cookbook/agent-guide.md`) & **Dark-Mode-Audit**.

---

## 2. Vollständige API-Changelog-Referenz

> **Basis-URL:** `/api/v1`  
> **Auth-Header (wie bisher):** `Authorization: Bearer <access_token>` und `X-Household-Id: <household_id>` (außer bei den explizit als *Public* markierten Share-Endpunkten).

### 2.1 Zutaten-Katalog & Kategorien

#### `GET /api/v1/catalog/ingredient-categories` *(NEU)*
Liefert die 15 kanonischen Supermarkt-Kategorien in empfohlener Sortierreihenfolge.
- **Response `200 OK`:**
  ```json
  [
    { "key": "produce", "label": "Obst & Gemüse", "sort_order": 10 },
    { "key": "meat_fish", "label": "Fleisch, Geflügel & Fisch", "sort_order": 20 },
    ...
    { "key": "other", "label": "Sonstiges", "sort_order": 999 }
  ]
  ```

#### `GET /api/v1/catalog/ingredients` *(ERWEITERT)*
- **Query-Parameter:** `q` (optional), **`category`** (NEU, optional, z. B. `flour_baking`).
- **Response `200 OK`:** Jedes `IngredientResponse`-Objekt enthält jetzt zusätzlich `"category": "<key>"` (Default `"other"`). Es gibt nun **560+ globale Standardzutaten** (inkl. Mehltypen, Obst/Gemüse, Fleischsorten etc.) – lokalen Cache / Suchdebounce beachten!

#### `POST /api/v1/catalog/ingredients` *(ERWEITERT)*
Legt eine neue Zutat entweder privat für den Haushalt oder global für alle an.
- **Request-Body:**
  ```json
  {
    "name": "Dinkelgrieß",
    "category": "flour_baking",
    "is_pantry_staple": false,
    "scope": "household"
  }
  ```
  - `scope`: `"household"` (Default, nur im aktiven Haushalt sichtbar) oder `"global"` (für alle Nutzer sichtbar).
  - `category`: einer der Keys aus `/catalog/ingredient-categories` (`400 Bad Request` bei ungültiger Kategorie).
- **Hinweis:** Wenn `scope: "global"` gewählt wird und bereits eine gleichnamige private Zutat in diesem Haushalt existierte, wird diese automatisch zu einer globalen Zutat hochgestuft.

#### `PATCH /api/v1/catalog/ingredients/{ingredient_id}` *(NEU)*
Ermöglicht das nachträgliche Ändern von `name`, `category` oder `is_pantry_staple` für **haushaltseigene** Zutaten (`404` bei globalen Zutaten).

---

### 2.2 Rezepte (Gruppen, Koch-Statistik, A–Z-Sortierung & Pagination)

#### `GET /api/v1/recipes` & `GET /api/v1/recipes/{recipe_id}` *(ERWEITERT)*
- **Standard-Sortierung & Pagination (`GET /api/v1/recipes`, abwärtskompatibel):**
  - Rezepte werden ohne Suchbegriff standardmäßig **alphabetisch nach Titel (A–Z, case-insensitiv)** sortiert (bei Suchbegriff `q` weiterhin nach Fuzzy-Score, bei Gleichstand A–Z).
  - **Neue optionale Query-Parameter:**
    - `limit`: `1..200` (Default `50` — Legacy-Clients ohne Parameter erhalten automatisch maximal 50 Einträge als gewohntes JSON-Array).
    - `offset`: `>= 0` (Default `0`).
  - **Neue Response-Header:** `X-Total-Count`, `X-Limit`, `X-Offset`, `X-Has-More` (`"true"` / `"false"`).
  - **Android-UI:** In der Übersichts-Liste konfigurierbare Seitengröße (`12` / `24` / `50` / `100`) + *„Mehr laden“* am Listenende über `X-Has-More` / `offset += limit` anbinden.
- `RecipeSummaryResponse` und `RecipeDetailResponse` enthalten neu:
  - `"last_cooked_at": "2026-12-06T18:30:00Z" | null`
  - `"cook_count": 3`
- `RecipeIngredientResponse` enthält neu:
  - `"category": "flour_baking"`
  - `"group_name": "Für den Teig" | null`
- `RecipeStepResponse` enthält neu:
  - `"group_name": "Teig zubereiten" | null`

#### `POST /api/v1/recipes` & `PUT /api/v1/recipes/{recipe_id}` *(ERWEITERT)*
- `ingredients[*]` akzeptiert optional `"group_name": string | null` (max. 120 Zeichen).
- `steps[*]` akzeptiert optional `"group_name": string | null` (max. 120 Zeichen).

---

### 2.3 Haushalts-Notizen & Koch-Log *(NEU)*

#### `GET /api/v1/recipes/{recipe_id}/notes`
- **Response `200 OK`:** Array von `RecipeNoteResponse`, absteigend nach `created_at` sortiert:
  ```json
  [
    {
      "id": "uuid",
      "recipe_id": "uuid",
      "author_id": "uuid",
      "author_name": "Simon",
      "author_avatar_image_id": "uuid-or-null",
      "note_type": "cooked",
      "content": "Mit 180 °C perfekt geworden!",
      "cooked_at": "2026-12-06T18:30:00Z",
      "created_at": "2026-12-06T18:30:00Z",
      "updated_at": "2026-12-06T18:30:00Z"
    }
  ]
  ```

#### `POST /api/v1/recipes/{recipe_id}/notes`
- **Request-Body:**
  ```json
  {
    "content": "10 Minuten weniger backen",
    "note_type": "note",
    "cooked_at": null
  }
  ```
  - `note_type`: `"note"` (Pflichttext, `400` wenn leer) oder `"cooked"` (bei `cooked_at == null` setzt der Server `now(UTC)`).
- **Response:** `201 Created` (`RecipeNoteResponse`).

#### `PATCH /api/v1/recipes/{recipe_id}/notes/{note_id}`
- **Berechtigung:** Autor der Notiz oder Haushalts-`owner` (`403` sonst).
- **Request-Body:** `{ "content"?: string, "note_type"?: "note"|"cooked", "cooked_at"?: string }`.

#### `DELETE /api/v1/recipes/{recipe_id}/notes/{note_id}`
- **Berechtigung:** Autor der Notiz oder Haushalts-`owner` (`204 No Content`).

---

### 2.4 Öffentliches Read-Only Teilen *(NEU)*

#### Authentifizierte Verwaltung (pro Rezept)
- **`GET /api/v1/recipes/{recipe_id}/shares`** → `ShareLinkResponse[]`
- **`POST /api/v1/recipes/{recipe_id}/shares`** (`201 Created`):
  ```json
  {
    "duration_preset": "7d",
    "expires_at": null,
    "label": "Für Mama"
  }
  ```
  - `duration_preset`: `"24h"` | `"7d"` | `"30d"` | `"never"` | `"custom"` (bei `"custom"` muss `expires_at` als ISO-8601-UTC in der Zukunft mitgegeben werden).
  - **Response:**
    ```json
    {
      "id": "uuid",
      "recipe_id": "uuid",
      "token": "64-zeichen-kryptografischer-urlsafe-token",
      "share_path": "/share/64-zeichen-...",
      "label": "Für Mama",
      "expires_at": "2026-12-13T19:00:00Z",
      "revoked_at": null,
      "is_active": true,
      "access_count": 0,
      "last_accessed_at": null,
      "created_at": "2026-12-06T19:00:00Z"
    }
    ```
  - **Vollständige Web-URL für Android Share-Sheet:** `https://<web-domain>${share_path}` (bzw. `https://<web-domain>/share/${token}`).
- **`POST /api/v1/recipes/{recipe_id}/shares/{share_id}/revoke`** → deaktiviert den Link sofort (`revoked_at` gesetzt, `is_active: false`).
- **`DELETE /api/v1/recipes/{recipe_id}/shares/{share_id}`** → `204 No Content`.

#### Öffentliche Endpunkte (OHNE Auth-Header!)
- **`GET /api/v1/share/{token}`**
  - Liefert `PublicSharedRecipeResponse` (ohne `household_id`, ohne Notizen, ohne User-Infos) oder `404` bei abgelaufenem/widerrufenem/ungültigem Link.
- **`GET /api/v1/share/{token}/images/{image_id}?size=thumb|medium|large`**
  - Liefert Rezeptbilder ohne Auth-Header (nur Bilder, die zu diesem geteilten Rezept gehören, sonst `404`).

---

### 2.5 Einkaufsliste *(NEU)*

#### `GET /api/v1/shopping-list`
- **Response `200 OK`:**
  ```json
  {
    "items": [
      {
        "id": "uuid",
        "ingredient_id": "uuid-or-null",
        "display_name": "Orangen",
        "category": "produce",
        "category_label": "Obst & Gemüse",
        "is_pantry_staple": false,
        "amount": 4.0,
        "unit": "Stück",
        "note": "Bio",
        "is_checked": false,
        "source_recipe_id": "uuid-or-null",
        "source_recipe_title": "Orangenkuchen",
        "created_at": "...",
        "updated_at": "..."
      }
    ],
    "unchecked_count": 5,
    "checked_count": 2
  }
  ```
  *Hinweis:* Das Backend liefert die Items bereits vorsortiert (`is_checked ASC`, `CATEGORY_ORDER ASC`, `name ASC`).

#### `POST /api/v1/shopping-list/items` (`201 Created`)
```json
{
  "ingredient_id": "uuid-oder-null",
  "custom_name": "Küchenrolle",
  "category": "other",
  "amount": 2.0,
  "unit": "Packung",
  "note": null,
  "merge_existing": true
}
```
- Entweder `ingredient_id` ODER `custom_name` muss gesetzt sein.
- Bei `merge_existing: true` führt das Backend gleiche Zutaten/Einheiten (inkl. `g` ↔ `kg` und `ml` ↔ `l`) automatisch zusammen!

#### `POST /api/v1/shopping-list/from-recipe/{recipe_id}` (`201 Created`)
```json
{
  "scale_factor": 1.5,
  "exclude_pantry_staples": true,
  "recipe_ingredient_ids": ["ri-uuid-1", "ri-uuid-2"]
}
```
- Wenn `recipe_ingredient_ids` übergeben wird, werden genau diese `RecipeIngredient.id`s (skaliert mit `scale_factor`) hinzugefügt; ist es `null`, übernimmt das Backend alle Zutaten des Rezepts (und überspringt bei `exclude_pantry_staples: true` alle Vorratszutaten).
- **Response:** `{ "added_count": 4, "merged_count": 2, "skipped_pantry_count": 1, "items": [...] }`.

#### `PATCH /api/v1/shopping-list/items/{item_id}`
- Body (alle Felder optional): `{ "is_checked"?: bool, "amount"?: float, "unit"?: string, "note"?: string, "category"?: string, "custom_name"?: string }`.

#### `DELETE /api/v1/shopping-list/items/{item_id}` (`204 No Content`)
#### `DELETE /api/v1/shopping-list/checked` (`200 OK` → `{ "deleted_count": int }`)
#### `DELETE /api/v1/shopping-list` (`200 OK` → `{ "deleted_count": int }`)

---

### 2.6 Kochbuch löschen & 30-Tage-Papierkorb *(NEU)*

- **`GET /api/v1/households`** liefert ab sofort nur **aktive** Kochbücher (`deleted_at IS NULL`).
- **`GET /api/v1/households/trash`** → `TrashedHouseholdResponse[]`:
  ```json
  [
    {
      "id": "uuid",
      "name": "Altes Kochbuch",
      "role": "owner",
      "member_count": 2,
      "recipe_count": 14,
      "created_at": "...",
      "deleted_at": "...",
      "purge_at": "...",
      "days_remaining": 29
    }
  ]
  ```
- **`DELETE /api/v1/households/{household_id}`** (nur `owner`, sonst `403`): Verschiebt das Kochbuch in den Papierkorb (Soft-Delete, 30 Tage wiederherstellbar). Gibt `TrashedHouseholdResponse` zurück.
- **`POST /api/v1/households/{household_id}/restore`** (nur `owner`): Stellt das Kochbuch wieder her (`200 HouseholdResponse`; `410 Gone`, falls Frist bereits abgelaufen).
- **`DELETE /api/v1/households/{household_id}/permanent`** (nur `owner`, nur wenn bereits im Papierkorb): Löscht Kochbuch, Rezepte und S3-Bilder sofort unwiderruflich (`204 No Content`).
- **Wichtig für `X-Household-Id`:** Wenn das aktive Kochbuch in den Papierkorb verschoben wurde, liefern alle haushaltsbezogenen Endpunkte dafür `403`. Die App muss anschließend `GET /api/v1/households` neu laden, auf das nächste aktive Kochbuch wechseln oder den `activeHouseholdId`-Header leeren!

---

### 2.7 Agent-Anleitung, Bulk-ZIP-Duplikaterkennung & Outcome *(NEU/ERWEITERT)*

- **`GET /api/v1/cookbook/agent-guide.md?include_catalog=true&download=false`**: Liefert `text/markdown` mit der kompletten Bulk-Import-Spezifikation inkl. aktuellem Haushaltskatalog.
- **`POST /api/v1/cookbook/import/zip`**:
  - `ExportRecipeIngredient` unterstützt nun optional `category` und `group_name`; `ExportStep` unterstützt optional `group_name`. Fehlerdetails aus Pydantic werden konkret im `detail`-String zurückgegeben.
  - **1:1-Inhaltsvergleich (ohne Bilder & Status):** Das Backend prüft vor dem Import jedes Rezepts anhand eines kanonischen Inhalts-Fingerprints (Titel, Beschreibung, Portionen, Schwierigkeit, Zeiten, Labels, Geräte, Zutaten, Schritte — ohne Bilder & ohne Draft-/Veröffentlicht-Status), ob es 1:1 bereits im Haushalt existiert.
  - **Optionale Query-Parameter:** `only_indices` (z. B. `?only_indices=0&only_indices=2`) und `allow_duplicates=true` zum gezielten Nachimportieren übersprungener Duplikate.
  - **Erweiterte Response (`ImportResultResponse`):**
    ```json
    {
      "imported_recipes": 1,
      "skipped_duplicates_count": 1,
      "imported_images": 1,
      "created_ingredients": 0,
      "created_labels": 0,
      "created_equipment": 0,
      "added_recipes": [
        { "index": 0, "recipe_id": "uuid", "title": "Neues Rezept", "status": "draft" }
      ],
      "skipped_duplicates": [
        {
          "index": 1,
          "title": "Doppeltes Rezept",
          "status": "published",
          "existing_recipe_id": "uuid",
          "existing_recipe_title": "Doppeltes Rezept",
          "ingredient_count": 5,
          "step_count": 3
        }
      ]
    }
    ```
  - **Android-UI:** Nach dem ZIP-Import ein Outcome-Modal/Dialog anzeigen mit getrennten Sektionen für *„Neu hinzugefügt“* und *„Nicht hinzugefügt (1:1 bereits vorhanden)“* inkl. Button **„Trotzdem hinzufügen“** pro Duplikat (ruft denselben Endpoint mit `?only_indices=<index>&allow_duplicates=true` erneut auf).

---

## 3. Kotlin-DTOs (Vorschlag für Android / `kotlinx.serialization`)

```kotlin
@Serializable
data class IngredientCategoryDto(
    val key: String,
    val label: String,
    @SerialName("sort_order") val sortOrder: Int
)

@Serializable
data class IngredientDto(
    val id: String,
    val name: String,
    val category: String = "other",
    @SerialName("is_pantry_staple") val isPantryStaple: Boolean,
    @SerialName("is_global") val isGlobal: Boolean = false
)

@Serializable
data class CreateIngredientRequest(
    val name: String,
    val category: String = "other",
    @SerialName("is_pantry_staple") val isPantryStaple: Boolean = false,
    val scope: String = "household" // "household" | "global"
)

@Serializable
data class RecipeNoteDto(
    val id: String,
    @SerialName("recipe_id") val recipeId: String,
    @SerialName("author_id") val authorId: String? = null,
    @SerialName("author_name") val authorName: String? = null,
    @SerialName("author_avatar_image_id") val authorAvatarImageId: String? = null,
    @SerialName("note_type") val noteType: String, // "note" | "cooked"
    val content: String,
    @SerialName("cooked_at") val cookedAt: String? = null,
    @SerialName("created_at") val createdAt: String,
    @SerialName("updated_at") val updatedAt: String
)

@Serializable
data class ShareLinkDto(
    val id: String,
    @SerialName("recipe_id") val recipeId: String,
    val token: String,
    @SerialName("share_path") val sharePath: String,
    val label: String? = null,
    @SerialName("expires_at") val expiresAt: String? = null,
    @SerialName("revoked_at") val revokedAt: String? = null,
    @SerialName("is_active") val isActive: Boolean,
    @SerialName("access_count") val accessCount: Int,
    @SerialName("last_accessed_at") val lastAccessedAt: String? = null,
    @SerialName("created_at") val createdAt: String
)

@Serializable
data class CreateShareLinkRequest(
    @SerialName("duration_preset") val durationPreset: String = "7d", // "24h"|"7d"|"30d"|"never"|"custom"
    @SerialName("expires_at") val expiresAt: String? = null,
    val label: String? = null
)

@Serializable
data class PublicSharedRecipeDto(
    val title: String,
    val description: String? = null,
    @SerialName("cover_image_id") val coverImageId: String? = null,
    @SerialName("yield_type") val yieldType: String,
    @SerialName("yield_value") val yieldValue: Double,
    @SerialName("yield_unit") val yieldUnit: String,
    val difficulty: String,
    @SerialName("time_mode") val timeMode: String,
    @SerialName("prep_time_minutes") val prepTimeMinutes: Int? = null,
    @SerialName("cook_time_minutes") val cookTimeMinutes: Int? = null,
    @SerialName("total_time_minutes") val totalTimeMinutes: Int? = null,
    val labels: List<LabelDto> = emptyList(),
    val equipment: List<EquipmentDto> = emptyList(),
    val ingredients: List<RecipeIngredientDto> = emptyList(),
    val steps: List<RecipeStepDto> = emptyList(),
    @SerialName("expires_at") val expiresAt: String? = null,
    @SerialName("shared_at") val sharedAt: String
)

@Serializable
data class TrashedHouseholdDto(
    val id: String,
    val name: String,
    val role: String,
    @SerialName("member_count") val memberCount: Int,
    @SerialName("recipe_count") val recipeCount: Int,
    @SerialName("created_at") val createdAt: String,
    @SerialName("deleted_at") val deletedAt: String,
    @SerialName("purge_at") val purgeAt: String,
    @SerialName("days_remaining") val daysRemaining: Int
)

@Serializable
data class ShoppingListItemDto(
    val id: String,
    @SerialName("ingredient_id") val ingredientId: String? = null,
    @SerialName("display_name") val displayName: String,
    val category: String,
    @SerialName("category_label") val categoryLabel: String,
    @SerialName("is_pantry_staple") val isPantryStaple: Boolean = false,
    val amount: Double? = null,
    val unit: String? = null,
    val note: String? = null,
    @SerialName("is_checked") val isChecked: Boolean = false,
    @SerialName("source_recipe_id") val sourceRecipeId: String? = null,
    @SerialName("source_recipe_title") val sourceRecipeTitle: String? = null,
    @SerialName("created_at") val createdAt: String,
    @SerialName("updated_at") val updatedAt: String
)

@Serializable
data class ShoppingListResponseDto(
    val items: List<ShoppingListItemDto>,
    @SerialName("unchecked_count") val uncheckedCount: Int,
    @SerialName("checked_count") val checkedCount: Int
)
```

In den bestehenden DTOs ergänzen:
- `RecipeIngredientDto` & `RecipeIngredientInputDto`: `val category: String = "other"` (Response) und `val groupName: String? = null` (`@SerialName("group_name")`).
- `RecipeStepDto` & `RecipeStepInputDto`: `val groupName: String? = null` (`@SerialName("group_name")`).
- `RecipeSummaryDto` & `RecipeDetailDto`: `val lastCookedAt: String? = null` (`@SerialName("last_cooked_at")`), `val cookCount: Int = 0` (`@SerialName("cook_count")`).

---

## 4. Feature-für-Feature Android-Implementierungsplan

### 4.1 Neuer-Zutaten-Wizard (`NewIngredientSheet` / `Dialog`)
- **Auslöser:**
  1. Im Rezept-Wizard (Schritt „Zutaten“), wenn der Nutzer einen Zutatennamen eintippt, zu dem es keinen exakten Treffer in `catalogIngredients` gibt, oder auf *„+ ‚XYZ‘ als neue Zutat mit Kategorie anlegen…“* tippt.
  2. In der Einkaufsliste beim Schnell-Hinzufügen.
- **UI-Aufbau:**
  - Textfeld `Name` (vorausgefüllt).
  - Dropdown / ExposedDropdownMenuBox für `Kategorie` (befüllt aus `GET /catalog/ingredient-categories`, im Repository gecacht).
  - Switch/Checkbox `Basis-Vorrat (Pantry Staple)`.
  - Zwei auswählbare Karten (`SingleChoiceSegmentedButtonRow` oder 2 Cards):
    - **Privat im Haushalt** (`scope = "household"`)
    - **Für alle freigeben** (`scope = "global"`)
- **Ablauf:** Bei Bestätigung `POST /catalog/ingredients` aufrufen → Katalog-State aktualisieren → neue Zutat direkt ins Rezept bzw. auf die Einkaufsliste übernehmen.

### 4.2 Zutaten- & Schritt-Gruppen
- **Rezept-Wizard:**
  - Bei Zutat-Eingabe optionales `OutlinedTextField` „Gruppe / Komponente“ (mit Vorschlägen aus bereits genutzten Gruppen im selben Rezept).
  - Im Schritt-Editor ebenfalls optionales Feld „Schritt-Gruppe“ (kombiniert Vorschläge aus Zutaten- & Schrittgruppen).
- **Rezept-Detail & Shared-View:**
  - **Zutaten (`groupAndSortIngredients`):** Alle Zutaten mit demselben `groupName` (getrimmt, case-insensitiv) in **eine** gemeinsame Gruppe zusammenführen (Reihenfolge des ersten Auftretens beibehalten). Zutaten ohne `groupName` (`null`/leer) werden gesammelt in **eine** Gruppe am Ende verschoben (Titel `"Weitere Zutaten"`, sofern benannte Gruppen existieren; sonst ohne Überschrift). Innerhalb jeder Gruppe nach `(categorySortOrder, ingredientName A–Z)` sortieren und optional die Kategorie als Sub-Label anzeigen.
  - **Schritte (`groupByGroupName`):** Chronologische Reihenfolge (`stepNumber`) beibehalten und bei `groupName != null` die entsprechende Section-Überschrift anzeigen.
- **Koch-Modus:**
  - Oben neben „Schritt X von Y“ einen dezenten Chip mit `activeStep.groupName` anzeigen, sofern gesetzt.

### 4.3 Haushalts-Notizen & Koch-Log (`RecipeDetailScreen`)
- Unterhalb der Zubereitungsschritte eine neue Card **„Haushalts-Notizen & Koch-Log“**:
  - Anzeige von `cookCount` & `lastCookedAt` + prominenter Button **„Heute gekocht“** (`POST /recipes/{id}/notes` mit `note_type = "cooked"`).
  - Eingabezeile + „Notiz speichern“-Button (`note_type = "note"`).
  - Liste der Einträge mit Avatar/Initialen, Typ-Badge (`Gekocht` grün / `Notiz` orange), Zeitstempel, Inline-Edit (`PATCH`) und Delete (`DELETE`) für Autor oder `owner`.

### 4.4 Öffentliches Read-Only Teilen
- **Teilen-Button** in der TopAppBar von `RecipeDetailScreen` öffnet ein `ModalBottomSheet`:
  - Dauer-Auswahlchips: `24 Stunden` (`24h`), `7 Tage` (`7d`), `30 Tage` (`30d`), `Bis zur Deaktivierung` (`never`), `Benutzerdefiniert` (`custom` → `DatePickerDialog` + `TimePickerDialog`).
  - Optionales Label-Feld („Für Oma“).
  - Button „Link erstellen“ → ruft `POST /recipes/{id}/shares` auf, baut die Web-URL `https://<frontend-domain>/share/${link.token}` und öffnet wahlweise „Kopieren“ (`ClipboardManager`) oder Android **System-Share-Sheet** (`Intent.ACTION_SEND`).
  - Liste aller vorhandenen Links mit Status-Badge (`Aktiv` / `Deaktiviert` / `Abgelaufen`), Aufrufzähler, **Deaktivieren**-Button (`POST .../revoke`) und Löschen (`DELETE`).
- **Optional (Deep Link / App Link):** `intent-filter` für `https://<domain>/share/*` registrieren → öffnet einen unauthentifizierten `SharedRecipeScreen`, der `GET /api/v1/share/{token}` nutzt und Bilder über `/api/v1/share/{token}/images/{id}` (ohne Auth-Header!) lädt.

### 4.5 Einkaufsliste
- **Navigation:** Neuer Tab **„Einkauf“** (`Icons.Rounded.ShoppingCart`) in der Haupt-Navigation neben *Rezepte*, *Haushalt*, *Profil*.
- **Rezept → Einkaufsliste:**
  - Button „Auf die Einkaufsliste“ im `RecipeDetailScreen` öffnet ein `ModalBottomSheet` mit allen Rezeptzutaten, bereits multipliziert mit dem aktuellen **`scaleFactor`** (Pantry-Staples standardmäßig abgewählt, einzeln per Checkbox wählbar).
  - Ruft `POST /shopping-list/from-recipe/{id}` mit `scale_factor`, `exclude_pantry_staples = false` und `recipe_ingredient_ids` auf.
- **Einkaufslisten-Screen:**
  - `LazyColumn` gruppiert nach `categoryLabel` (Server liefert bereits sortierte Reihenfolge).
  - Checkbox mit **optimistischem UI-Update** (`PATCH /shopping-list/items/{id}`) für flüssiges Abhaken im Supermarkt (auch bei schwachem Mobilfunknetz).
  - „Erledigt“-Sektion unten, Buttons für „Erledigte entfernen“ und „Liste leeren“ (mit Bestätigungsdialog).
  - Quick-Add-Leiste oben (Autocomplete gegen 560+ Zutaten → „Als neue Zutat anlegen“ öffnet Wizard, sonst freier Artikel mit `custom_name`).

### 4.6 Kochbuch löschen & 30-Tage-Papierkorb (`HouseholdScreen`)
- Im aktiven Kochbuch (nur sichtbar wenn `activeHousehold.role == "owner"`): Button **„Kochbuch löschen“** → Bestätigungsdialog mit Hinweis auf 30-Tage-Papierkorb → `DELETE /api/v1/households/{id}`.
- Danach sofort `households` neu laden, ggf. anderes aktives Kochbuch wählen oder `selectedHouseholdId = null` setzen.
- Neue Sektion **„Papierkorb (30 Tage)“** (`GET /api/v1/households/trash`):
  - Zeigt `name`, `days_remaining`, `recipe_count`, `member_count`, `deleted_at`.
  - Für `owner`: Buttons **„Wiederherstellen“** (`POST .../restore`) und **„Sofort löschen“** (`DELETE .../permanent` mit zweitem Warn-Dialog).
- **Empty-State-Guard:** Falls `households` leer ist (alle Kochbücher im Papierkorb), auf `RecipesScreen` und `ShoppingListScreen` einen sauberen Hinweis-Screen mit Button „Zu Haushalt & Papierkorb“ anzeigen, statt Requests mit veralteter `X-Household-Id` abzusetzen.

### 4.7 Agent-Anleitung & Dark-Mode-Checkliste
- In `HouseholdScreen` (Bereich Export & Import): Button **„Agent-Anleitung (.md)“**, lädt `GET /api/v1/cookbook/agent-guide.md?include_catalog=true` und teilt/speichert die `.md`-Datei über `Intent.ACTION_SEND` bzw. `CreateDocument`.
- **Material 3 Dark Mode Checkliste:**
  - Keine hartcodierten hellen Farben (`Color.White`, `Color(0xFF...)`) für Container/Texte verwenden — konsequent `MaterialTheme.colorScheme.surface`, `surfaceVariant`, `onSurface`, `outlineVariant` nutzen.
  - Schwierigkeits-Badges, Notiz-Badges und Papierkorb-Badges mit angepassten dunklen Container-/Textfarben (`isSystemInDarkTheme()` oder M3-Tonal-Paletten) testen.
  - Glücksrad-Zeiger (`Canvas` / `Icon`) auf `MaterialTheme.colorScheme.onSurface` setzen, damit er im Dark Mode sichtbar bleibt.

---

## 5. Verifikations-Checkliste für Android
- [ ] Katalog mit 560+ Zutaten sucht flüssig (Client-Debounce 200 ms + Kategorie-Anzeige).
- [ ] Unbekannte Zutat öffnet Wizard, `scope = "global"` erscheint auch in einem zweiten Account/Haushalt.
- [ ] Rezept-Gruppen bleiben beim Bearbeiten, Speichern und im Koch-Modus erhalten.
- [ ] „Heute gekocht“ erhöht `cook_count`, Notizen sind editier-/löschbar (Autor & Owner).
- [ ] Share-Link lässt sich mit `24h` / `7d` / `never` / `custom` erstellen, im Browser ohne Login öffnen und in der App widerrufen (danach `404`).
- [ ] Einkaufsliste übernimmt exakt den skalierten Faktor aus dem Rezept und aggregiert `g`/`kg` bzw. `ml`/`l`.
- [ ] Kochbuch in Papierkorb verschieben → leerer State abgefangen → Wiederherstellen bringt alle Rezepte zurück; „Sofort löschen“ entfernt es endgültig.
