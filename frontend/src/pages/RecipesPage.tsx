import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import {
  Clock,
  Dices,
  FileEdit,
  Filter,
  Loader2,
  Plus,
  Search,
  SlidersHorizontal,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { api, type RecipeSortOption } from "../api/client";
import { RecipeImagePlaceholder } from "../components/BrandLogo";
import { Layout } from "../components/Layout";
import { RecipeWizardModal } from "../components/RecipeWizardModal";
import { SpinWheelModal } from "../components/SpinWheelModal";
import { StarRating } from "../components/StarRating";
import { useAuth } from "../context/AuthContext";
import type { Difficulty, IngredientFilterMode, RecipeStatus } from "../types";
import {
  difficultyBadgeClass,
  difficultyLabel,
  formatAmount,
  formatDuration,
  getImageUrl,
} from "../utils/format";

const PAGE_SIZE_KEY = "rezepte_page_size";
const SORT_KEY = "rezepte_sort";
const PAGE_SIZE_OPTIONS = [12, 24, 50, 100] as const;
const SORT_OPTIONS: { value: RecipeSortOption; label: string }[] = [
  { value: "title_asc", label: "A–Z" },
  { value: "title_desc", label: "Z–A" },
  { value: "newest", label: "Neueste" },
  { value: "rating_desc", label: "Bestbewertet" },
  { value: "time_asc", label: "Schnellste" },
  { value: "last_cooked", label: "Zuletzt gekocht" },
];

function getInitialPageSize(): number {
  const raw = localStorage.getItem(PAGE_SIZE_KEY);
  const parsed = raw ? parseInt(raw, 10) : NaN;
  return PAGE_SIZE_OPTIONS.includes(parsed as (typeof PAGE_SIZE_OPTIONS)[number]) ? parsed : 50;
}

function getInitialSort(): RecipeSortOption {
  const raw = localStorage.getItem(SORT_KEY) as RecipeSortOption | null;
  return SORT_OPTIONS.some((o) => o.value === raw) ? (raw as RecipeSortOption) : "title_asc";
}

export function RecipesPage() {
  const navigate = useNavigate();
  const { activeHousehold } = useAuth();

  const [pageSize, setPageSize] = useState<number>(getInitialPageSize);
  const [sort, setSort] = useState<RecipeSortOption>(getInitialSort);
  const [search, setSearch] = useState("");
  const [statusTab, setStatusTab] = useState<RecipeStatus>("published");
  const [selectedLabels, setSelectedLabels] = useState<string[]>([]);
  const [selectedIngredients, setSelectedIngredients] = useState<string[]>([]);
  const [ingredientMode, setIngredientMode] = useState<IngredientFilterMode>("mix");
  const [ignorePantry, setIgnorePantry] = useState(true);
  const [selectedEquipment, setSelectedEquipment] = useState<string[]>([]);
  const [difficulty, setDifficulty] = useState<Difficulty | "">("");
  const [maxTime, setMaxTime] = useState<string>("");
  const [showFilters, setShowFilters] = useState(false);
  const [ingFilterSearch, setIngFilterSearch] = useState("");

  const [wizardOpen, setWizardOpen] = useState(false);
  const [wheelOpen, setWheelOpen] = useState(false);

  const { data: labels = [] } = useQuery({
    queryKey: ["catalog", "labels"],
    queryFn: api.listLabels,
    enabled: Boolean(activeHousehold?.id),
  });
  const { data: ingredients = [] } = useQuery({
    queryKey: ["catalog", "ingredients"],
    queryFn: () => api.listIngredients(),
    enabled: Boolean(activeHousehold?.id),
  });
  const { data: equipment = [] } = useQuery({
    queryKey: ["catalog", "equipment"],
    queryFn: api.listEquipment,
    enabled: Boolean(activeHousehold?.id),
  });

  const queryParams = useMemo(
    () => ({
      q: search.trim() || undefined,
      status: statusTab,
      label_ids: selectedLabels.length ? selectedLabels : undefined,
      ingredient_ids: selectedIngredients.length ? selectedIngredients : undefined,
      ingredient_mode: selectedIngredients.length ? ingredientMode : undefined,
      ignore_pantry_staples:
        selectedIngredients.length && ingredientMode === "whitelist" ? ignorePantry : undefined,
      equipment_ids: selectedEquipment.length ? selectedEquipment : undefined,
      difficulty: difficulty || undefined,
      max_time: maxTime ? parseInt(maxTime, 10) : undefined,
      sort,
    }),
    [
      search,
      statusTab,
      selectedLabels,
      selectedIngredients,
      ingredientMode,
      ignorePantry,
      selectedEquipment,
      difficulty,
      maxTime,
      sort,
    ]
  );

  const {
    data: recipePages,
    isLoading,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
  } = useInfiniteQuery({
    queryKey: ["recipes", queryParams, pageSize],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      api.listRecipesPage({
        ...queryParams,
        limit: pageSize,
        offset: pageParam,
      }),
    getNextPageParam: (lastPage) =>
      lastPage.hasMore ? lastPage.offset + lastPage.items.length : undefined,
    enabled: Boolean(activeHousehold?.id),
  });

  const recipes = useMemo(
    () => recipePages?.pages.flatMap((p) => p.items) ?? [],
    [recipePages]
  );
  const totalCount = recipePages?.pages[0]?.totalCount ?? recipes.length;

  const handlePageSizeChange = (nextSize: number) => {
    setPageSize(nextSize);
    localStorage.setItem(PAGE_SIZE_KEY, String(nextSize));
  };

  const handleSortChange = (nextSort: RecipeSortOption) => {
    setSort(nextSort);
    localStorage.setItem(SORT_KEY, nextSort);
  };

  const activeFilterCount =
    selectedLabels.length +
    selectedIngredients.length +
    selectedEquipment.length +
    (difficulty ? 1 : 0) +
    (maxTime ? 1 : 0);

  const clearAllFilters = () => {
    setSearch("");
    setSelectedLabels([]);
    setSelectedIngredients([]);
    setSelectedEquipment([]);
    setDifficulty("");
    setMaxTime("");
  };

  const filteredCatalogIngredients = useMemo(() => {
    const q = ingFilterSearch.trim().toLowerCase();
    if (!q) return ingredients;
    return ingredients.filter((i) => i.name.toLowerCase().includes(q));
  }, [ingredients, ingFilterSearch]);

  if (!activeHousehold) {
    return (
      <Layout>
        <div className="mx-auto max-w-xl rounded-3xl bg-white border border-stone-200 p-8 text-center space-y-3">
          <UtensilsCrossed className="h-10 w-10 text-stone-400 mx-auto" />
          <h1 className="text-xl font-bold text-stone-900">Kein aktives Kochbuch</h1>
          <p className="text-sm text-stone-500">
            Lege ein neues Kochbuch an oder stelle ein gelöschtes Kochbuch aus dem Papierkorb
            wieder her.
          </p>
          <Link
            to="/household"
            className="inline-flex items-center rounded-xl bg-orange-600 px-4 py-2 text-sm font-bold text-white hover:bg-orange-700"
          >
            Zu Haushalt & Papierkorb
          </Link>
        </div>
      </Layout>
    );
  }

  return (
    <Layout onNewRecipe={() => setWizardOpen(true)}>
      <div className="space-y-6">
        {/* Top Hero / Search Row */}
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-xl bg-stone-200/70 p-1 text-sm font-semibold">
              <button
                type="button"
                onClick={() => setStatusTab("published")}
                className={`rounded-lg px-3.5 py-1.5 transition cursor-pointer ${
                  statusTab === "published"
                    ? "bg-white text-stone-900 shadow-xs"
                    : "text-stone-600 hover:text-stone-900"
                }`}
              >
                Rezepte
              </button>
              <button
                type="button"
                onClick={() => setStatusTab("draft")}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 transition cursor-pointer ${
                  statusTab === "draft"
                    ? "bg-white text-stone-900 shadow-xs"
                    : "text-stone-600 hover:text-stone-900"
                }`}
              >
                <FileEdit className="h-3.5 w-3.5" />
                Entwürfe
              </button>
            </div>
          </div>

          <div className="flex flex-1 max-w-2xl items-center gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Rezepte suchen (auch mit Tippfehler, z. B. Woffeln oder *Waffel*)..."
                className="w-full rounded-2xl border border-stone-200 bg-white py-2.5 pl-10 pr-9 text-sm shadow-2xs focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/20"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-600 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowFilters((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-2xl border px-3.5 py-2.5 text-sm font-semibold transition cursor-pointer shrink-0 ${
                showFilters || activeFilterCount > 0
                  ? "border-orange-300 bg-orange-50 text-orange-800"
                  : "border-stone-200 bg-white text-stone-700 hover:bg-stone-100"
              }`}
            >
              <SlidersHorizontal className="h-4 w-4" />
              <span className="hidden sm:inline">Filter</span>
              {activeFilterCount > 0 && (
                <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-orange-600 px-1.5 text-[11px] font-bold text-white">
                  {activeFilterCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setWheelOpen(true)}
              disabled={recipes.length === 0}
              title="Zufälliges Rezept aus den aktuellen Suchergebnissen ziehen"
              className="inline-flex items-center gap-1.5 rounded-2xl bg-gradient-to-r from-amber-500 to-orange-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:from-amber-600 hover:to-orange-700 disabled:opacity-40 transition cursor-pointer shrink-0"
            >
              <Dices className="h-4 w-4" />
              <span className="hidden sm:inline">Glücksrad</span>
            </button>
          </div>
        </div>

        {/* Quick Label Filter Bar */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {labels.map((lbl) => {
            const active = selectedLabels.includes(lbl.id);
            if (!activeHousehold) {
    return (
      <Layout>
        <div className="mx-auto max-w-xl rounded-3xl bg-white border border-stone-200 p-8 text-center space-y-3">
          <UtensilsCrossed className="h-10 w-10 text-stone-400 mx-auto" />
          <h1 className="text-xl font-bold text-stone-900">Kein aktives Kochbuch</h1>
          <p className="text-sm text-stone-500">
            Lege ein neues Kochbuch an oder stelle ein gelöschtes Kochbuch aus dem Papierkorb
            wieder her.
          </p>
          <Link
            to="/household"
            className="inline-flex items-center rounded-xl bg-orange-600 px-4 py-2 text-sm font-bold text-white hover:bg-orange-700"
          >
            Zu Haushalt & Papierkorb
          </Link>
        </div>
      </Layout>
    );
  }

  return (
              <button
                key={lbl.id}
                type="button"
                onClick={() =>
                  setSelectedLabels((prev) =>
                    active ? prev.filter((x) => x !== lbl.id) : [...prev, lbl.id]
                  )
                }
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold border whitespace-nowrap transition cursor-pointer shrink-0 ${
                  active
                    ? "text-white border-transparent shadow-xs"
                    : "bg-white text-stone-700 border-stone-200 hover:border-stone-400"
                }`}
                style={active ? { backgroundColor: lbl.color } : undefined}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: active ? "#ffffff" : lbl.color }}
                />
                {lbl.name}
              </button>
            );
          })}
        </div>

        {/* Expandable Advanced Filters Panel */}
        {showFilters && (
          <div className="rounded-3xl border border-stone-200 bg-white p-5 shadow-xs space-y-5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-stone-800 flex items-center gap-1.5">
                <Filter className="h-4 w-4 text-orange-600" />
                Erweiterte Filter
              </h3>
              {activeFilterCount > 0 && (
                <button
                  type="button"
                  onClick={clearAllFilters}
                  className="text-xs font-semibold text-orange-700 hover:underline cursor-pointer"
                >
                  Alle Filter zurücksetzen
                </button>
              )}
            </div>

            {/* Ingredient Filter: Mix / Whitelist / Blacklist */}
            <div className="rounded-2xl border border-stone-200 bg-stone-50/70 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-sm font-bold text-stone-800">Zutaten-Filter</span>
                  <p className="text-xs text-stone-500">
                    {ingredientMode === "mix" && "Zeigt Rezepte, die die gewählten Zutaten enthalten."}
                    {ingredientMode === "whitelist" &&
                      "Zeigt nur Rezepte, die ausschließlich aus den gewählten Zutaten bestehen."}
                    {ingredientMode === "blacklist" &&
                      "Zeigt nur Rezepte, die KEINE der gewählten Zutaten enthalten."}
                  </p>
                </div>
                <div className="inline-flex rounded-xl bg-stone-200/80 p-1 text-xs font-bold">
                  {(
                    [
                      ["mix", "Mix (Enthält)"],
                      ["whitelist", "Whitelist (Nur diese)"],
                      ["blacklist", "Blacklist (Ohne)"],
                    ] as const
                  ).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setIngredientMode(mode)}
                      className={`rounded-lg px-2.5 py-1.5 transition cursor-pointer ${
                        ingredientMode === mode
                          ? "bg-white text-stone-900 shadow-xs"
                          : "text-stone-600 hover:text-stone-900"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {ingredientMode === "whitelist" && (
                <label className="inline-flex items-center gap-2 text-xs font-medium text-stone-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ignorePantry}
                    onChange={(e) => setIgnorePantry(e.target.checked)}
                    className="rounded accent-orange-600"
                  />
                  Basics (Salz, Pfeffer, Wasser, Öl) in der Whitelist ignorieren
                </label>
              )}

              <input
                type="text"
                value={ingFilterSearch}
                onChange={(e) => setIngFilterSearch(e.target.value)}
                placeholder="Zutat filtern..."
                className="w-full sm:w-64 rounded-xl border border-stone-300 bg-white px-3 py-1.5 text-xs"
              />

              <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto">
                {filteredCatalogIngredients.map((ing) => {
                  const active = selectedIngredients.includes(ing.id);
                  if (!activeHousehold) {
    return (
      <Layout>
        <div className="mx-auto max-w-xl rounded-3xl bg-white border border-stone-200 p-8 text-center space-y-3">
          <UtensilsCrossed className="h-10 w-10 text-stone-400 mx-auto" />
          <h1 className="text-xl font-bold text-stone-900">Kein aktives Kochbuch</h1>
          <p className="text-sm text-stone-500">
            Lege ein neues Kochbuch an oder stelle ein gelöschtes Kochbuch aus dem Papierkorb
            wieder her.
          </p>
          <Link
            to="/household"
            className="inline-flex items-center rounded-xl bg-orange-600 px-4 py-2 text-sm font-bold text-white hover:bg-orange-700"
          >
            Zu Haushalt & Papierkorb
          </Link>
        </div>
      </Layout>
    );
  }

  return (
                    <button
                      key={ing.id}
                      type="button"
                      onClick={() =>
                        setSelectedIngredients((prev) =>
                          active ? prev.filter((x) => x !== ing.id) : [...prev, ing.id]
                        )
                      }
                      className={`rounded-full px-3 py-1 text-xs font-semibold border transition cursor-pointer ${
                        active
                          ? ingredientMode === "blacklist"
                            ? "bg-rose-600 text-white border-rose-600"
                            : "bg-orange-600 text-white border-orange-600"
                          : "bg-white text-stone-700 border-stone-200 hover:border-stone-400"
                      }`}
                    >
                      {ing.name}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Difficulty, Max Time, Equipment */}
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wide text-stone-500 mb-1.5">
                  Schwierigkeit
                </label>
                <div className="flex gap-1.5">
                  {(
                    [
                      ["", "Alle"],
                      ["easy", "Leicht"],
                      ["medium", "Mittel"],
                      ["hard", "Schwer"],
                    ] as const
                  ).map(([val, lbl]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setDifficulty(val)}
                      className={`flex-1 rounded-xl border py-1.5 text-xs font-semibold cursor-pointer ${
                        difficulty === val
                          ? "bg-stone-900 text-white border-stone-900"
                          : "bg-white text-stone-700 border-stone-200 hover:bg-stone-50"
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wide text-stone-500 mb-1.5">
                  Max. Zeit (Minuten)
                </label>
                <input
                  type="number"
                  min="1"
                  value={maxTime}
                  onChange={(e) => setMaxTime(e.target.value)}
                  placeholder="z. B. 30"
                  className="w-full rounded-xl border border-stone-300 px-3 py-1.5 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wide text-stone-500 mb-1.5">
                  Geräte
                </label>
                <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                  {equipment.map((eq) => {
                    const active = selectedEquipment.includes(eq.id);
                    if (!activeHousehold) {
    return (
      <Layout>
        <div className="mx-auto max-w-xl rounded-3xl bg-white border border-stone-200 p-8 text-center space-y-3">
          <UtensilsCrossed className="h-10 w-10 text-stone-400 mx-auto" />
          <h1 className="text-xl font-bold text-stone-900">Kein aktives Kochbuch</h1>
          <p className="text-sm text-stone-500">
            Lege ein neues Kochbuch an oder stelle ein gelöschtes Kochbuch aus dem Papierkorb
            wieder her.
          </p>
          <Link
            to="/household"
            className="inline-flex items-center rounded-xl bg-orange-600 px-4 py-2 text-sm font-bold text-white hover:bg-orange-700"
          >
            Zu Haushalt & Papierkorb
          </Link>
        </div>
      </Layout>
    );
  }

  return (
                      <button
                        key={eq.id}
                        type="button"
                        onClick={() =>
                          setSelectedEquipment((prev) =>
                            active ? prev.filter((x) => x !== eq.id) : [...prev, eq.id]
                          )
                        }
                        className={`rounded-lg px-2.5 py-1 text-xs font-semibold border cursor-pointer ${
                          active
                            ? "bg-stone-900 text-white border-stone-900"
                            : "bg-white text-stone-600 border-stone-200"
                        }`}
                      >
                        {eq.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Recipe Cards Grid */}
        {isLoading ? (
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {[1, 2, 3, 4].map((n) => (
              <div
                key={n}
                className="h-72 animate-pulse rounded-3xl bg-stone-200/70 border border-stone-200"
              />
            ))}
          </div>
        ) : recipes.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-3xl border-2 border-dashed border-stone-300 bg-white/60 py-16 px-4 text-center">
            <UtensilsCrossed className="h-12 w-12 text-stone-300 mb-3" />
            <h3 className="text-lg font-bold text-stone-800">
              {statusTab === "draft" ? "Keine Entwürfe vorhanden" : "Noch keine passenden Rezepte"}
            </h3>
            <p className="mt-1 max-w-md text-sm text-stone-500">
              {activeFilterCount > 0 || search
                ? "Passe deine Suche oder Filter an, um mehr Rezepte zu sehen."
                : "Legt euer erstes Lieblingsrezept an – Schritt für Schritt mit Zutaten, Zeiten und Fotos!"}
            </p>
            <button
              type="button"
              onClick={() => setWizardOpen(true)}
              className="mt-5 inline-flex items-center gap-1.5 rounded-xl bg-orange-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-orange-700 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              Erstes Rezept erstellen
            </button>
          </div>
        ) : (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-stone-500">
              <span>
                Zeige <strong className="text-stone-800">{recipes.length}</strong> von{" "}
                <strong className="text-stone-800">{totalCount}</strong>{" "}
                {totalCount === 1 ? "Rezept" : "Rezepten"}
              </span>
              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-2 font-medium">
                  <span>Sortieren:</span>
                  <select
                    value={sort}
                    onChange={(e) => handleSortChange(e.target.value as RecipeSortOption)}
                    aria-label="Rezepte sortieren"
                    className="rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-xs font-semibold text-stone-700 focus:border-orange-500 focus:outline-none"
                  >
                    {SORT_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="inline-flex items-center gap-2 font-medium">
                  <span>Pro Seite:</span>
                  <select
                    value={pageSize}
                    onChange={(e) => handlePageSizeChange(parseInt(e.target.value, 10))}
                    aria-label="Rezepte pro Seite"
                    className="rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-xs font-semibold text-stone-700 focus:border-orange-500 focus:outline-none"
                  >
                  {PAGE_SIZE_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                  </select>
                </label>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {recipes.map((recipe) => (
                <Link
                  key={recipe.id}
                  to={`/recipes/${recipe.id}`}
                  className="group flex flex-col overflow-hidden rounded-3xl bg-white border border-stone-200/90 shadow-2xs hover:shadow-lg hover:-translate-y-0.5 transition-all"
                >
                  <div className="relative h-44 w-full overflow-hidden">
                    {recipe.cover_image_id ? (
                      <img
                        src={getImageUrl(recipe.cover_image_id, "medium")}
                        alt={recipe.title}
                        loading="lazy"
                        className="h-full w-full object-cover group-hover:scale-105 transition-transform duration-300"
                      />
                    ) : (
                      <RecipeImagePlaceholder />
                    )}

                    <div className="absolute left-3 top-3 flex items-center gap-1.5">
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold backdrop-blur-sm ${difficultyBadgeClass(
                          recipe.difficulty
                        )}`}
                      >
                        {difficultyLabel(recipe.difficulty)}
                      </span>
                      {recipe.status === "draft" && (
                        <span className="rounded-full bg-stone-900/80 px-2.5 py-0.5 text-[11px] font-bold text-white">
                          Entwurf
                        </span>
                      )}
                    </div>

                    {recipe.total_time_minutes != null && recipe.total_time_minutes > 0 && (
                      <span className="absolute right-3 bottom-3 inline-flex items-center gap-1 rounded-full bg-stone-900/75 px-2.5 py-1 text-xs font-semibold text-white backdrop-blur-xs">
                        <Clock className="h-3 w-3" />
                        {formatDuration(recipe.total_time_minutes)}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-1 flex-col p-4">
                    <h3 className="text-base font-bold text-stone-900 group-hover:text-orange-700 transition line-clamp-1">
                      {recipe.title}
                    </h3>
                    {recipe.description && (
                      <p className="mt-1 text-xs text-stone-500 line-clamp-2">{recipe.description}</p>
                    )}

                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {recipe.labels.slice(0, 3).map((lbl) => (
                        <span
                          key={lbl.id}
                          className="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold text-white"
                          style={{ backgroundColor: lbl.color }}
                        >
                          {lbl.name}
                        </span>
                      ))}
                      {recipe.labels.length > 3 && (
                        <span className="text-[11px] font-medium text-stone-400">
                          +{recipe.labels.length - 3}
                        </span>
                      )}
                    </div>

                    <div className="mt-auto pt-3 flex items-center justify-between border-t border-stone-100 text-xs text-stone-500">
                      <span>
                        {formatAmount(recipe.yield_value)} {recipe.yield_unit}
                      </span>
                      <StarRating
                        value={recipe.average_rating}
                        count={recipe.rating_count}
                        size="sm"
                      />
                    </div>
                  </div>
                </Link>
              ))}
            </div>

            {hasNextPage && (
              <div className="flex justify-center pt-2">
                <button
                  type="button"
                  disabled={isFetchingNextPage}
                  onClick={() => fetchNextPage()}
                  className="inline-flex items-center gap-2 rounded-2xl border border-stone-300 bg-white px-6 py-2.5 text-sm font-bold text-stone-800 shadow-2xs hover:bg-stone-100 disabled:opacity-50 transition cursor-pointer"
                >
                  {isFetchingNextPage && <Loader2 className="h-4 w-4 animate-spin text-orange-600" />}
                  {isFetchingNextPage
                    ? "Lädt weitere Rezepte..."
                    : `Mehr laden (noch ${Math.max(0, totalCount - recipes.length)} weitere)`}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {wizardOpen && (
        <RecipeWizardModal
          onClose={() => setWizardOpen(false)}
          onSaved={(saved) => {
            setWizardOpen(false);
            navigate(`/recipes/${saved.id}`);
          }}
        />
      )}

      {wheelOpen && <SpinWheelModal recipes={recipes} onClose={() => setWheelOpen(false)} />}
    </Layout>
  );
}
