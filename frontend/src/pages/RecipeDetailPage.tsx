import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  BookOpen,
  Check,
  ChefHat,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit3,
  Flame,
  Loader2,
  MessageSquarePlus,
  Minus,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Share2,
  ShoppingCart,
  Timer,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import { api } from "../api/client";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Layout } from "../components/Layout";
import { RecipeWizardModal } from "../components/RecipeWizardModal";
import { ShareRecipeModal } from "../components/ShareRecipeModal";
import { StarRating } from "../components/StarRating";
import { StepTextRenderer } from "../components/StepTextRenderer";
import { useAuth } from "../context/AuthContext";
import {
  difficultyBadgeClass,
  difficultyLabel,
  formatAmount,
  formatDateTime,
  formatDuration,
  getImageUrl,
  getIngredientCategoryLabel,
  groupAndSortIngredients,
  groupByGroupName,
} from "../utils/format";

export function RecipeDetailPage() {
  const { recipeId } = useParams<{ recipeId: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user, activeHousehold } = useAuth();

  const [viewMode, setViewMode] = useState<"overview" | "cook">("overview");
  const [cookStepIdx, setCookStepIdx] = useState(0);
  const [scaleFactor, setScaleFactor] = useState(1);
  const [editingIngId, setEditingIngId] = useState<string | null>(null);
  const [editingIngValue, setEditingIngValue] = useState("");
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [shareModalOpen, setShareModalOpen] = useState(false);

  // Shopping list modal state
  const [shoppingModalOpen, setShoppingModalOpen] = useState(false);
  const [selectedShopIngIds, setSelectedShopIngIds] = useState<string[]>([]);
  const [shoppingFeedback, setShoppingFeedback] = useState<string | null>(null);

  // Notes & cooking log state
  const [noteInput, setNoteInput] = useState("");
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editingNoteText, setEditingNoteText] = useState("");

  // Built-in step countdown timer
  const [timerSecondsLeft, setTimerSecondsLeft] = useState<number | null>(null);
  const [timerRunning, setTimerRunning] = useState(false);

  const { data: recipe, isLoading } = useQuery({
    queryKey: ["recipe", recipeId],
    queryFn: () => api.getRecipe(recipeId!),
    enabled: Boolean(recipeId),
  });

  const { data: notes = [] } = useQuery({
    queryKey: ["recipe-notes", recipeId],
    queryFn: () => api.listRecipeNotes(recipeId!),
    enabled: Boolean(recipeId) && Boolean(recipe),
  });

  useEffect(() => {
    if (!timerRunning || timerSecondsLeft == null) return;
    if (timerSecondsLeft <= 0) {
      setTimerRunning(false);
      return;
    }
    const id = window.setInterval(() => {
      setTimerSecondsLeft((prev) => (prev != null && prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(id);
  }, [timerRunning, timerSecondsLeft]);

  const rateMutation = useMutation({
    mutationFn: (rating: number) => api.rateRecipe(recipeId!, rating),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["recipe", recipeId] });
      queryClient.invalidateQueries({ queryKey: ["recipes"] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => api.deleteRecipe(recipeId!),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["recipes"] });
      navigate("/");
    },
  });

  const addNoteMutation = useMutation({
    mutationFn: (payload: { content: string; note_type: "note" | "cooked" }) =>
      api.createRecipeNote(recipeId!, payload),
    onSuccess: () => {
      setNoteInput("");
      queryClient.invalidateQueries({ queryKey: ["recipe-notes", recipeId] });
      queryClient.invalidateQueries({ queryKey: ["recipe", recipeId] });
      queryClient.invalidateQueries({ queryKey: ["recipes"] });
    },
  });

  const updateNoteMutation = useMutation({
    mutationFn: ({ noteId, content }: { noteId: string; content: string }) =>
      api.updateRecipeNote(recipeId!, noteId, { content }),
    onSuccess: () => {
      setEditingNoteId(null);
      setEditingNoteText("");
      queryClient.invalidateQueries({ queryKey: ["recipe-notes", recipeId] });
    },
  });

  const deleteNoteMutation = useMutation({
    mutationFn: (noteId: string) => api.deleteRecipeNote(recipeId!, noteId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["recipe-notes", recipeId] });
      queryClient.invalidateQueries({ queryKey: ["recipe", recipeId] });
      queryClient.invalidateQueries({ queryKey: ["recipes"] });
    },
  });

  const addToShoppingMutation = useMutation({
    mutationFn: () =>
      api.addRecipeToShoppingList(recipeId!, {
        scale_factor: scaleFactor,
        exclude_pantry_staples: false,
        recipe_ingredient_ids: selectedShopIngIds,
      }),
    onSuccess: (res) => {
      setShoppingModalOpen(false);
      queryClient.invalidateQueries({ queryKey: ["shopping-list"] });
      setShoppingFeedback(
        `${res.added_count} neu hinzugefügt, ${res.merged_count} zusammengeführt.`
      );
      window.setTimeout(() => setShoppingFeedback(null), 4000);
    },
  });

  if (isLoading) {
    return (
      <Layout>
        <div className="mx-auto max-w-5xl space-y-6 animate-pulse">
          <div className="h-72 rounded-3xl bg-stone-200" />
          <div className="h-40 rounded-3xl bg-stone-200" />
        </div>
      </Layout>
    );
  }

  if (!recipe) {
    return (
      <Layout>
        <div className="py-20 text-center">
          <p className="text-stone-500">Rezept nicht gefunden.</p>
          <Link to="/" className="mt-3 inline-block font-semibold text-orange-600 hover:underline">
            Zurück zur Übersicht
          </Link>
        </div>
      </Layout>
    );
  }

  const scaledYield = recipe.yield_value * scaleFactor;

  const adjustYieldBy = (delta: number) => {
    const next = Math.max(0.5, Math.round((scaledYield + delta) * 100) / 100);
    setScaleFactor(next / recipe.yield_value);
  };

  const applyIngredientScale = (baseAmount: number) => {
    const parsed = parseFloat(editingIngValue.replace(",", "."));
    if (Number.isFinite(parsed) && parsed > 0 && baseAmount > 0) {
      setScaleFactor(parsed / baseAmount);
    }
    setEditingIngId(null);
  };

  const activeStep = recipe.steps[cookStepIdx];
  const ingredientGroups = groupAndSortIngredients(recipe.ingredients);
  const stepGroups = groupByGroupName(recipe.steps);
  const hasStepGroups = stepGroups.some((g) => g.groupName !== null);

  const openShoppingModal = () => {
    setSelectedShopIngIds(
      recipe.ingredients.filter((ri) => !ri.is_pantry_staple).map((ri) => ri.id)
    );
    setShoppingModalOpen(true);
  };

  const startStepTimer = (minutes: number) => {
    setTimerSecondsLeft(minutes * 60);
    setTimerRunning(true);
  };

  const formatTimer = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  };

  return (
    <Layout>
      <div className="mx-auto max-w-5xl space-y-6">
        {/* Top Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-stone-600 hover:text-stone-900"
          >
            <ArrowLeft className="h-4 w-4" />
            Alle Rezepte
          </Link>

          <div className="flex flex-wrap items-center gap-2">
            {/* Overview vs Step-by-Step Cook Mode Toggle */}
            <div className="inline-flex rounded-xl bg-stone-200/80 p-1 text-xs sm:text-sm font-semibold">
              <button
                type="button"
                onClick={() => setViewMode("overview")}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition cursor-pointer ${
                  viewMode === "overview" ? "bg-white text-stone-900 shadow-xs" : "text-stone-600"
                }`}
              >
                <BookOpen className="h-4 w-4" />
                Übersicht
              </button>
              <button
                type="button"
                disabled={recipe.steps.length === 0}
                onClick={() => {
                  setCookStepIdx(0);
                  setTimerSecondsLeft(null);
                  setTimerRunning(false);
                  setViewMode("cook");
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition cursor-pointer disabled:opacity-40 ${
                  viewMode === "cook" ? "bg-orange-600 text-white shadow-xs" : "text-stone-600"
                }`}
              >
                <ChefHat className="h-4 w-4" />
                Koch-Modus
              </button>
            </div>

            <button
              type="button"
              onClick={openShoppingModal}
              disabled={recipe.ingredients.length === 0}
              className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs sm:text-sm font-semibold text-stone-700 hover:bg-stone-100 disabled:opacity-40 cursor-pointer"
            >
              <ShoppingCart className="h-4 w-4 text-orange-600" />
              <span className="hidden sm:inline">Einkaufsliste</span>
            </button>

            <button
              type="button"
              onClick={() => setShareModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs sm:text-sm font-semibold text-stone-700 hover:bg-stone-100 cursor-pointer"
            >
              <Share2 className="h-4 w-4 text-orange-600" />
              <span className="hidden sm:inline">Teilen</span>
            </button>

            <button
              type="button"
              onClick={() => setEditModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs sm:text-sm font-semibold text-stone-700 hover:bg-stone-100 cursor-pointer"
            >
              <Edit3 className="h-4 w-4" />
              Bearbeiten
            </button>

            <button
              type="button"
              onClick={() => setDeleteConfirmOpen(true)}
              className="inline-flex items-center rounded-xl border border-stone-200 bg-white p-2 text-stone-500 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
              title="Rezept löschen"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        </div>

        {shoppingFeedback && (
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800 flex items-center justify-between gap-3">
            <span className="inline-flex items-center gap-2">
              <Check className="h-4 w-4" />
              Zutaten auf die Einkaufsliste gesetzt ({shoppingFeedback})
            </span>
            <Link to="/shopping-list" className="text-xs font-bold underline">
              Zur Einkaufsliste
            </Link>
          </div>
        )}

        {/* ==================== OVERVIEW MODE ==================== */}
        {viewMode === "overview" ? (
          <div className="space-y-6">
            {/* Hero Header */}
            <div className="overflow-hidden rounded-3xl bg-white border border-stone-200 shadow-xs">
              {recipe.cover_image_id && (
                <div className="h-64 sm:h-80 w-full overflow-hidden bg-stone-100">
                  <img
                    src={getImageUrl(recipe.cover_image_id, "large")}
                    alt={recipe.title}
                    className="h-full w-full object-cover"
                  />
                </div>
              )}
              <div className="p-6 sm:p-8 space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded-full border px-3 py-0.5 text-xs font-bold ${difficultyBadgeClass(
                      recipe.difficulty
                    )}`}
                  >
                    {difficultyLabel(recipe.difficulty)}
                  </span>
                  {recipe.status === "draft" && (
                    <span className="rounded-full bg-stone-900 px-3 py-0.5 text-xs font-bold text-white">
                      Entwurf
                    </span>
                  )}
                  {recipe.labels.map((lbl) => (
                    <span
                      key={lbl.id}
                      className="rounded-full px-3 py-0.5 text-xs font-semibold text-white"
                      style={{ backgroundColor: lbl.color }}
                    >
                      {lbl.name}
                    </span>
                  ))}
                </div>

                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                  <div>
                    <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-stone-900">
                      {recipe.title}
                    </h1>
                    {recipe.description && (
                      <p className="mt-2 text-sm sm:text-base text-stone-600 leading-relaxed">
                        {recipe.description}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-col items-start sm:items-end gap-1 shrink-0">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-stone-400">
                      Bewertung
                    </span>
                    <StarRating
                      value={recipe.my_rating ?? recipe.average_rating}
                      count={recipe.rating_count}
                      interactive
                      size="lg"
                      onChange={(r) => rateMutation.mutate(r)}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-4 pt-3 border-t border-stone-100 text-sm text-stone-600">
                  <span className="inline-flex items-center gap-1.5 font-semibold">
                    <Clock className="h-4 w-4 text-orange-600" />
                    Gesamtzeit: {formatDuration(recipe.total_time_minutes)}
                  </span>

                  {recipe.equipment.length > 0 && (
                    <div className="inline-flex flex-wrap items-center gap-1.5">
                      <Wrench className="h-4 w-4 text-stone-400" />
                      {recipe.equipment.map((eq) => (
                        <span
                          key={eq.id}
                          className="rounded-lg bg-stone-100 px-2.5 py-0.5 text-xs font-semibold text-stone-700"
                        >
                          {eq.name}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Ingredients & Scaling Card */}
            <div className="rounded-3xl bg-white border border-stone-200 p-6 sm:p-7 shadow-xs space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-xl font-bold text-stone-900">Zutaten</h2>
                  <p className="text-xs text-stone-500">
                    Tipp: Klicke auf eine beliebige Zutatenmenge (z. B. 3 Eier → 2), um alles sofort
                    umzurechnen!
                  </p>
                </div>

                {/* Servings / Count Scaler */}
                <div className="flex items-center gap-2">
                  <div className="inline-flex items-center rounded-2xl border border-stone-200 bg-stone-50 p-1">
                    <button
                      type="button"
                      onClick={() => adjustYieldBy(-1)}
                      className="rounded-xl p-2 text-stone-700 hover:bg-white hover:shadow-2xs cursor-pointer"
                      aria-label="Weniger"
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <span className="px-3 text-sm font-bold text-stone-900 min-w-[100px] text-center">
                      {formatAmount(scaledYield)} {recipe.yield_unit}
                    </span>
                    <button
                      type="button"
                      onClick={() => adjustYieldBy(1)}
                      className="rounded-xl p-2 text-stone-700 hover:bg-white hover:shadow-2xs cursor-pointer"
                      aria-label="Mehr"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>

                  {Math.abs(scaleFactor - 1) > 0.001 && (
                    <button
                      type="button"
                      onClick={() => setScaleFactor(1)}
                      title="Originalmenge wiederherstellen"
                      className="inline-flex items-center gap-1 rounded-xl border border-orange-200 bg-orange-50 px-3 py-2 text-xs font-bold text-orange-700 hover:bg-orange-100 cursor-pointer"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Reset
                    </button>
                  )}
                </div>
              </div>

              <div className="space-y-5">
                {ingredientGroups.map((grp, gIdx) => (
                  <div key={grp.groupName ?? `ing-grp-${gIdx}`} className="space-y-2.5">
                    {grp.groupName && (
                      <h3 className="text-xs font-bold uppercase tracking-wider text-orange-700">
                        {grp.groupName}
                      </h3>
                    )}
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      {grp.items.map((ri) => {
                        const scaledAmt = ri.amount * scaleFactor;
                        const isEditing = editingIngId === ri.id;

                        return (
                          <div
                            key={ri.id}
                            className="flex items-center justify-between gap-3 rounded-2xl border border-stone-100 bg-stone-50/70 px-4 py-3 hover:border-orange-200 transition"
                          >
                            <div className="min-w-0">
                              <span className="font-semibold text-stone-900">
                                {ri.ingredient_name}
                              </span>
                              {ri.note && (
                                <span className="ml-1.5 text-xs text-stone-500">({ri.note})</span>
                              )}
                              <span className="block text-[11px] text-stone-400">
                                {getIngredientCategoryLabel(ri.category)}
                              </span>
                            </div>

                            {isEditing ? (
                              <div className="flex items-center gap-1.5 shrink-0">
                                <input
                                  type="number"
                                  autoFocus
                                  min="0.01"
                                  step="any"
                                  value={editingIngValue}
                                  onChange={(e) => setEditingIngValue(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") applyIngredientScale(ri.amount);
                                    if (e.key === "Escape") setEditingIngId(null);
                                  }}
                                  onBlur={() => applyIngredientScale(ri.amount)}
                                  className="w-20 rounded-lg border border-orange-400 bg-white px-2 py-1 text-right text-sm font-bold focus:outline-none"
                                />
                                <span className="text-xs font-bold text-stone-600">{ri.unit}</span>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingIngId(ri.id);
                                  setEditingIngValue(String(Math.round(scaledAmt * 100) / 100));
                                }}
                                title="Klicken zum Skalieren ab dieser Zutat"
                                className="rounded-xl bg-white border border-stone-200 px-3 py-1 text-sm font-bold text-orange-800 hover:border-orange-400 hover:bg-orange-50 transition cursor-pointer shrink-0"
                              >
                                {formatAmount(scaledAmt)} {ri.unit}
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* All Steps List */}
            <div className="rounded-3xl bg-white border border-stone-200 p-6 sm:p-7 shadow-xs space-y-5">
              <div className="flex items-center justify-between">
                <h2 className="text-xl font-bold text-stone-900">
                  Zubereitung ({recipe.steps.length} Schritte)
                </h2>
                {recipe.steps.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setCookStepIdx(0);
                      setViewMode("cook");
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-orange-600 px-4 py-2 text-xs sm:text-sm font-bold text-white hover:bg-orange-700 cursor-pointer"
                  >
                    <ChefHat className="h-4 w-4" />
                    Step-by-Step starten
                  </button>
                )}
              </div>

              <div className="space-y-6">
                {stepGroups.map((sGrp, gIdx) => (
                  <div key={sGrp.groupName ?? `step-grp-${gIdx}`} className="space-y-4">
                    {hasStepGroups && sGrp.groupName && (
                      <h3 className="text-xs font-bold uppercase tracking-wider text-orange-700 border-b border-stone-100 pb-1.5">
                        {sGrp.groupName}
                      </h3>
                    )}
                    {sGrp.items.map((step) => (
                      <div
                        key={step.id}
                        className="rounded-2xl border border-stone-200/80 bg-stone-50/50 p-4 sm:p-5 space-y-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-3">
                            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-orange-600 text-sm font-bold text-white shrink-0">
                              {step.step_number}
                            </span>
                            <h4 className="text-base font-bold text-stone-900">
                              {step.title || `Schritt ${step.step_number}`}
                            </h4>
                          </div>
                          {step.duration_minutes != null && step.duration_minutes > 0 && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-white border border-stone-200 px-2.5 py-1 text-xs font-semibold text-stone-600">
                              <Clock className="h-3.5 w-3.5 text-orange-500" />
                              {formatDuration(step.duration_minutes)}
                            </span>
                          )}
                        </div>

                        <StepTextRenderer
                          instruction={step.instruction}
                          stepIngredients={step.step_ingredients}
                          scaleFactor={scaleFactor}
                        />

                        {step.image_ids.length > 0 && (
                          <div className="flex flex-wrap gap-3 pt-1">
                            {step.image_ids.map((imgId) => (
                              <img
                                key={imgId}
                                src={getImageUrl(imgId, "medium")}
                                alt={`Schritt ${step.step_number}`}
                                loading="lazy"
                                className="h-36 w-48 rounded-2xl object-cover border border-stone-200"
                              />
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>

            {/* Household Notes & Cooking Log */}
            <div className="rounded-3xl bg-white border border-stone-200 p-6 sm:p-7 shadow-xs space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-xl font-bold text-stone-900">
                    Haushalts-Notizen & Koch-Log
                  </h2>
                  <p className="text-xs text-stone-500">
                    {recipe.cook_count > 0
                      ? `${recipe.cook_count}× gekocht · Zuletzt: ${formatDateTime(recipe.last_cooked_at)}`
                      : "Halte eigene Tipps, Anpassungen oder Koch-Termine für euer Kochbuch fest."}
                  </p>
                </div>

                <button
                  type="button"
                  disabled={addNoteMutation.isPending}
                  onClick={() =>
                    addNoteMutation.mutate({
                      content: noteInput.trim() || "Heute gekocht",
                      note_type: "cooked",
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs sm:text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                >
                  <Flame className="h-4 w-4" />
                  Heute gekocht
                </button>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <textarea
                  rows={2}
                  value={noteInput}
                  onChange={(e) => setNoteInput(e.target.value)}
                  placeholder="Notiz hinzufügen (z. B. 180 °C reichen, mit etwas Zitronensaft verfeinert...)"
                  className="flex-1 rounded-2xl border border-stone-300 px-3.5 py-2.5 text-sm focus:border-orange-500 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={!noteInput.trim() || addNoteMutation.isPending}
                  onClick={() =>
                    addNoteMutation.mutate({ content: noteInput.trim(), note_type: "note" })
                  }
                  className="inline-flex items-center justify-center gap-1.5 rounded-2xl bg-stone-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-stone-800 disabled:opacity-40 cursor-pointer shrink-0"
                >
                  <MessageSquarePlus className="h-4 w-4" />
                  Notiz speichern
                </button>
              </div>

              {notes.length > 0 && (
                <ul className="space-y-3">
                  {notes.map((n) => {
                    const canModify =
                      n.author_id === user?.id || activeHousehold?.role === "owner";
                    const isEditing = editingNoteId === n.id;

                    return (
                      <li
                        key={n.id}
                        className="rounded-2xl border border-stone-200/80 bg-stone-50/60 p-4 space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5">
                            {n.author_avatar_image_id ? (
                              <img
                                src={getImageUrl(n.author_avatar_image_id, "thumb")}
                                alt={n.author_name ?? "Mitglied"}
                                className="h-7 w-7 rounded-full object-cover border border-stone-200"
                              />
                            ) : (
                              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-orange-100 text-[11px] font-bold text-orange-800">
                                {(n.author_name ?? "?").slice(0, 1).toUpperCase()}
                              </span>
                            )}
                            <span className="text-xs font-bold text-stone-800">
                              {n.author_name ?? "Mitglied"}
                            </span>
                            <span
                              className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                                n.note_type === "cooked"
                                  ? "bg-emerald-100 text-emerald-800 border-emerald-200"
                                  : "bg-orange-100 text-orange-800 border-orange-200"
                              }`}
                            >
                              {n.note_type === "cooked" ? "Gekocht" : "Notiz"}
                            </span>
                            <span className="text-[11px] text-stone-500">
                              {formatDateTime(n.cooked_at ?? n.created_at)}
                            </span>
                          </div>

                          {canModify && !isEditing && (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingNoteId(n.id);
                                  setEditingNoteText(n.content);
                                }}
                                className="rounded-lg p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-700 cursor-pointer"
                                title="Bearbeiten"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => deleteNoteMutation.mutate(n.id)}
                                className="rounded-lg p-1 text-stone-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                                title="Löschen"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          )}
                        </div>

                        {isEditing ? (
                          <div className="flex flex-col sm:flex-row gap-2">
                            <input
                              type="text"
                              value={editingNoteText}
                              onChange={(e) => setEditingNoteText(e.target.value)}
                              className="flex-1 rounded-xl border border-stone-300 px-3 py-1.5 text-sm"
                            />
                            <div className="flex gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  updateNoteMutation.mutate({
                                    noteId: n.id,
                                    content: editingNoteText,
                                  })
                                }
                                className="rounded-xl bg-orange-600 px-3 py-1.5 text-xs font-bold text-white cursor-pointer"
                              >
                                Speichern
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingNoteId(null)}
                                className="rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-xs font-semibold text-stone-700 cursor-pointer"
                              >
                                Abbrechen
                              </button>
                            </div>
                          </div>
                        ) : (
                          n.content && (
                            <p className="text-sm text-stone-700 whitespace-pre-wrap">
                              {n.content}
                            </p>
                          )
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        ) : (
          /* ==================== STEP-BY-STEP COOK MODE ==================== */
          activeStep && (
            <div className="rounded-3xl bg-white border border-stone-200 p-6 sm:p-10 shadow-md space-y-6">
              {/* Progress Header */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-2 rounded-full bg-orange-100 px-3.5 py-1 text-xs font-bold text-orange-800">
                    Schritt {cookStepIdx + 1} von {recipe.steps.length}
                  </span>
                  {activeStep.group_name && (
                    <span className="rounded-full bg-stone-100 border border-stone-200 px-3 py-1 text-xs font-semibold text-stone-700">
                      {activeStep.group_name}
                    </span>
                  )}
                </div>
                <span className="text-xs font-semibold text-stone-500">
                  Skaliert auf {formatAmount(scaledYield)} {recipe.yield_unit}
                </span>
              </div>

              {/* Progress Bar */}
              <div className="h-2 w-full overflow-hidden rounded-full bg-stone-100">
                <div
                  className="h-full rounded-full bg-orange-600 transition-all duration-300"
                  style={{ width: `${((cookStepIdx + 1) / recipe.steps.length) * 100}%` }}
                />
              </div>

              <h2 className="text-2xl sm:text-3xl font-extrabold text-stone-900">
                {activeStep.title || `Schritt ${activeStep.step_number}`}
              </h2>

              {/* Step Ingredients Pills */}
              {activeStep.step_ingredients.length > 0 && (
                <div className="rounded-2xl bg-orange-50/70 border border-orange-200 p-4">
                  <span className="block text-xs font-bold uppercase tracking-wider text-orange-700 mb-2">
                    Für diesen Schritt benötigt
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {activeStep.step_ingredients.map((si) => (
                      <span
                        key={si.id}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-white border border-orange-200 px-3 py-1.5 text-sm font-bold text-stone-900 shadow-2xs"
                      >
                        <span className="text-orange-700">
                          {formatAmount(si.resolved_amount * scaleFactor)} {si.unit}
                        </span>
                        <span>{si.ingredient_name}</span>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Large Instruction Text */}
              <StepTextRenderer
                instruction={activeStep.instruction}
                stepIngredients={activeStep.step_ingredients}
                scaleFactor={scaleFactor}
                large
              />

              {/* Built-in Timer for this step */}
              {activeStep.duration_minutes != null && activeStep.duration_minutes > 0 && (
                <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-stone-200 bg-stone-50 p-4">
                  <Timer className="h-5 w-5 text-orange-600" />
                  <span className="text-sm font-bold text-stone-800">
                    Timer: {formatDuration(activeStep.duration_minutes)}
                  </span>
                  {timerSecondsLeft != null ? (
                    <div className="flex items-center gap-2 ml-auto">
                      <span className="font-mono text-xl font-extrabold text-orange-700">
                        {formatTimer(timerSecondsLeft)}
                      </span>
                      <button
                        type="button"
                        onClick={() => setTimerRunning((r) => !r)}
                        className="rounded-xl bg-stone-900 px-3 py-1.5 text-xs font-bold text-white cursor-pointer"
                      >
                        {timerRunning ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setTimerRunning(false);
                          setTimerSecondsLeft(null);
                        }}
                        className="rounded-xl border border-stone-300 bg-white px-3 py-1.5 text-xs font-bold text-stone-700 cursor-pointer"
                      >
                        Reset
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => startStepTimer(activeStep.duration_minutes!)}
                      className="ml-auto inline-flex items-center gap-1.5 rounded-xl bg-orange-600 px-4 py-2 text-xs font-bold text-white hover:bg-orange-700 cursor-pointer"
                    >
                      <Play className="h-3.5 w-3.5" />
                      Timer starten
                    </button>
                  )}
                </div>
              )}

              {/* Step Images */}
              {activeStep.image_ids.length > 0 && (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {activeStep.image_ids.map((imgId) => (
                    <img
                      key={imgId}
                      src={getImageUrl(imgId, "large")}
                      alt={`Schritt ${activeStep.step_number}`}
                      className="max-h-80 w-full rounded-2xl object-cover border border-stone-200"
                    />
                  ))}
                </div>
              )}

              {/* Navigation Buttons */}
              <div className="flex items-center justify-between pt-4 border-t border-stone-200">
                <button
                  type="button"
                  disabled={cookStepIdx === 0}
                  onClick={() => {
                    setCookStepIdx((i) => Math.max(0, i - 1));
                    setTimerSecondsLeft(null);
                    setTimerRunning(false);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-2xl border border-stone-300 bg-white px-5 py-3 text-sm font-bold text-stone-700 hover:bg-stone-100 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft className="h-5 w-5" />
                  Zurück
                </button>

                {cookStepIdx < recipe.steps.length - 1 ? (
                  <button
                    type="button"
                    onClick={() => {
                      setCookStepIdx((i) => i + 1);
                      setTimerSecondsLeft(null);
                      setTimerRunning(false);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-2xl bg-orange-600 px-6 py-3 text-sm font-bold text-white shadow-sm hover:bg-orange-700 cursor-pointer"
                  >
                    Nächster Schritt
                    <ChevronRight className="h-5 w-5" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setViewMode("overview")}
                    className="inline-flex items-center gap-1.5 rounded-2xl bg-emerald-600 px-6 py-3 text-sm font-bold text-white shadow-sm hover:bg-emerald-700 cursor-pointer"
                  >
                    Fertig! Guten Appetit 🎉
                  </button>
                )}
              </div>
            </div>
          )
        )}
      </div>

      {editModalOpen && (
        <RecipeWizardModal
          initialRecipe={recipe}
          onClose={() => setEditModalOpen(false)}
          onSaved={() => {
            setEditModalOpen(false);
            queryClient.invalidateQueries({ queryKey: ["recipe", recipeId] });
          }}
        />
      )}

      <ConfirmDialog
        open={deleteConfirmOpen}
        title="Rezept löschen?"
        description={`Möchtest du „${recipe.title}“ wirklich unwiderruflich löschen?`}
        confirmLabel="Ja, löschen"
        cancelLabel="Abbrechen"
        variant="danger"
        loading={deleteMutation.isPending}
        onConfirm={() => deleteMutation.mutate()}
        onCancel={() => setDeleteConfirmOpen(false)}
      />

      <ShareRecipeModal
        open={shareModalOpen}
        recipeId={recipe.id}
        recipeTitle={recipe.title}
        onClose={() => setShareModalOpen(false)}
      />

      {shoppingModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/60 p-4 backdrop-blur-sm"
          onClick={() => setShoppingModalOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
            className="relative w-full max-w-lg rounded-3xl bg-white dark:bg-stone-900 p-6 shadow-2xl border border-stone-200 dark:border-stone-800 space-y-4 max-h-[88vh] overflow-y-auto"
          >
            <button
              type="button"
              onClick={() => setShoppingModalOpen(false)}
              className="absolute right-4 top-4 rounded-full p-1.5 text-stone-400 hover:bg-stone-100 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
            <div>
              <h3 className="text-lg font-bold text-stone-900">
                Zutaten auf die Einkaufsliste
              </h3>
              <p className="text-xs text-stone-500 mt-0.5">
                Mengen sind bereits auf{" "}
                <strong>
                  {formatAmount(scaledYield)} {recipe.yield_unit}
                </strong>{" "}
                skaliert. Basis-Vorräte sind vorausgewählt abgewählt.
              </p>
            </div>

            <div className="space-y-1.5 max-h-72 overflow-y-auto pr-1">
              {recipe.ingredients.map((ri) => {
                const checked = selectedShopIngIds.includes(ri.id);
                return (
                  <label
                    key={ri.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-stone-200 bg-stone-50/70 px-3 py-2 cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setSelectedShopIngIds((prev) =>
                            e.target.checked
                              ? [...prev, ri.id]
                              : prev.filter((id) => id !== ri.id)
                          )
                        }
                        className="rounded accent-orange-600"
                      />
                      <span className="text-sm font-medium text-stone-900 truncate">
                        {ri.ingredient_name}
                      </span>
                      {ri.is_pantry_staple && (
                        <span className="rounded-full bg-stone-200 px-2 py-0.5 text-[10px] font-semibold text-stone-600">
                          Vorrat
                        </span>
                      )}
                    </div>
                    <span className="text-xs font-bold text-orange-700 shrink-0">
                      {formatAmount(ri.amount * scaleFactor)} {ri.unit}
                    </span>
                  </label>
                );
              })}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-stone-100">
              <button
                type="button"
                onClick={() => setShoppingModalOpen(false)}
                className="rounded-xl border border-stone-200 bg-white px-4 py-2 text-sm font-semibold text-stone-700 cursor-pointer"
              >
                Abbrechen
              </button>
              <button
                type="button"
                disabled={selectedShopIngIds.length === 0 || addToShoppingMutation.isPending}
                onClick={() => addToShoppingMutation.mutate()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-orange-600 px-4 py-2 text-sm font-bold text-white hover:bg-orange-700 disabled:opacity-50 cursor-pointer"
              >
                {addToShoppingMutation.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <ShoppingCart className="h-4 w-4" />
                )}
                {selectedShopIngIds.length} Zutaten hinzufügen
              </button>
            </div>
          </div>
        </div>
      )}
    </Layout>
  );
}
