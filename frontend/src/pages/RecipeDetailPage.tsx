import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Bell,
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
  Printer,
  RotateCcw,
  Share2,
  ShoppingCart,
  Sun,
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

interface StepTimer {
  stepId: string;
  stepIndex: number;
  stepNumber: number;
  label: string;
  remainingSec: number;
  endsAt: number | null;
  running: boolean;
  finished: boolean;
}

function playTimerChime(): void {
  try {
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = [880, 1174.66, 1318.51];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      const start = ctx.currentTime + idx * 0.18;
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.22, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.45);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.46);
    });
    window.setTimeout(() => {
      ctx.close().catch(() => {});
    }, 1500);
  } catch {
    // ignore Web Audio errors on restricted devices
  }
}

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

  // Parallel timestamp-based step timers (persist across step navigation)
  const [stepTimers, setStepTimers] = useState<Record<string, StepTimer>>({});

  // Local ingredient checklist state (for mise-en-place)
  const [checkedIngIds, setCheckedIngIds] = useState<Record<string, boolean>>({});

  // Screen Wake Lock state for Cook Mode
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);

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

  // Acquire & maintain Screen Wake Lock while in Cook Mode
  useEffect(() => {
    if (viewMode !== "cook") {
      if (wakeLockRef.current) {
        wakeLockRef.current.release().catch(() => {});
        wakeLockRef.current = null;
      }
      setWakeLockActive(false);
      return;
    }

    let cancelled = false;
    const requestWakeLock = async () => {
      try {
        const nav = navigator as Navigator & {
          wakeLock?: { request: (type: "screen") => Promise<{ release: () => Promise<void>; addEventListener?: (e: string, cb: () => void) => void }> };
        };
        if (!nav.wakeLock) return;
        const sentinel = await nav.wakeLock.request("screen");
        if (cancelled) {
          sentinel.release().catch(() => {});
          return;
        }
        wakeLockRef.current = sentinel;
        setWakeLockActive(true);
        sentinel.addEventListener?.("release", () => {
          if (!cancelled) setWakeLockActive(false);
        });
      } catch {
        if (!cancelled) setWakeLockActive(false);
      }
    };

    requestWakeLock();
    const handleVisibility = () => {
      if (document.visibilityState === "visible" && viewMode === "cook") {
        requestWakeLock();
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", handleVisibility);
      if (wakeLockRef.current) {
        wakeLockRef.current.release().catch(() => {});
        wakeLockRef.current = null;
      }
      setWakeLockActive(false);
    };
  }, [viewMode]);

  // Drift-free timestamp ticker for all running step timers
  const hasRunningTimers = Object.values(stepTimers).some((t) => t.running);
  useEffect(() => {
    if (!hasRunningTimers) return;
    const id = window.setInterval(() => {
      const now = Date.now();
      let anyJustFinished = false;
      setStepTimers((prev) => {
        let changed = false;
        const next: Record<string, StepTimer> = {};
        for (const [k, timer] of Object.entries(prev)) {
          if (!timer.running || timer.endsAt == null) {
            next[k] = timer;
            continue;
          }
          const rem = Math.max(0, Math.ceil((timer.endsAt - now) / 1000));
          if (rem <= 0) {
            anyJustFinished = true;
            changed = true;
            next[k] = {
              ...timer,
              remainingSec: 0,
              endsAt: null,
              running: false,
              finished: true,
            };
          } else if (rem !== timer.remainingSec) {
            changed = true;
            next[k] = { ...timer, remainingSec: rem };
          } else {
            next[k] = timer;
          }
        }
        return changed ? next : prev;
      });
      if (anyJustFinished) {
        playTimerChime();
      }
    }, 500);
    return () => window.clearInterval(id);
  }, [hasRunningTimers]);

  const toggleCheckedIngredient = useCallback((id: string) => {
    setCheckedIngIds((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);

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

  const startStepTimer = (step: { id: string; step_number: number; title?: string | null }, stepIdx: number, minutes: number) => {
    const secs = Math.max(1, Math.round(minutes * 60));
    setStepTimers((prev) => ({
      ...prev,
      [step.id]: {
        stepId: step.id,
        stepIndex: stepIdx,
        stepNumber: step.step_number,
        label: step.title || `Schritt ${step.step_number}`,
        remainingSec: secs,
        endsAt: Date.now() + secs * 1000,
        running: true,
        finished: false,
      },
    }));
  };

  const toggleStepTimer = (stepId: string) => {
    setStepTimers((prev) => {
      const current = prev[stepId];
      if (!current || current.remainingSec <= 0) return prev;
      if (current.running) {
        const rem = current.endsAt
          ? Math.max(0, Math.ceil((current.endsAt - Date.now()) / 1000))
          : current.remainingSec;
        return {
          ...prev,
          [stepId]: { ...current, remainingSec: rem, endsAt: null, running: false },
        };
      }
      return {
        ...prev,
        [stepId]: {
          ...current,
          endsAt: Date.now() + current.remainingSec * 1000,
          running: true,
          finished: false,
        },
      };
    });
  };

  const removeStepTimer = (stepId: string) => {
    setStepTimers((prev) => {
      const next = { ...prev };
      delete next[stepId];
      return next;
    });
  };

  const formatTimer = (secs: number) => {
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = secs % 60;
    if (h > 0) {
      return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    }
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  };

  const activeTimersList = Object.values(stepTimers);
  const checkedCount = Object.values(checkedIngIds).filter(Boolean).length;

  return (
    <Layout>
      <div className="mx-auto max-w-5xl space-y-6">
        {/* Top Bar */}
        <div className="no-print flex flex-wrap items-center justify-between gap-3">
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
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white p-2 sm:px-3 sm:py-2 text-xs sm:text-sm font-semibold text-stone-700 hover:bg-stone-100 cursor-pointer"
              title="Rezept drucken"
            >
              <Printer className="h-4 w-4" />
              <span className="hidden md:inline">Drucken</span>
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
                      className="no-print inline-flex items-center gap-1 rounded-xl border border-orange-200 bg-orange-50 px-3 py-2 text-xs font-bold text-orange-700 hover:bg-orange-100 cursor-pointer"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Reset
                    </button>
                  )}
                  {checkedCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setCheckedIngIds({})}
                      className="no-print inline-flex items-center gap-1 rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs font-semibold text-stone-600 hover:bg-stone-100 cursor-pointer"
                    >
                      Abhaken zurücksetzen ({checkedCount})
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
                        const isChecked = Boolean(checkedIngIds[ri.id]);

                        return (
                          <div
                            key={ri.id}
                            className={`flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 transition ${
                              isChecked
                                ? "border-emerald-200 bg-emerald-50/50 opacity-70"
                                : "border-stone-100 bg-stone-50/70 hover:border-orange-200"
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <button
                                type="button"
                                onClick={() => toggleCheckedIngredient(ri.id)}
                                aria-label={
                                  isChecked
                                    ? `${ri.ingredient_name} wieder als offen markieren`
                                    : `${ri.ingredient_name} abhaken`
                                }
                                className={`no-print flex h-5 w-5 shrink-0 items-center justify-center rounded-md border-2 transition cursor-pointer ${
                                  isChecked
                                    ? "border-emerald-600 bg-emerald-600 text-white"
                                    : "border-stone-300 bg-white hover:border-orange-500"
                                }`}
                              >
                                {isChecked && <Check className="h-3.5 w-3.5" />}
                              </button>
                              <div className="min-w-0">
                                <span
                                  className={`font-semibold ${
                                    isChecked ? "line-through text-stone-500" : "text-stone-900"
                                  }`}
                                >
                                  {ri.ingredient_name}
                                </span>
                                {ri.note && (
                                  <span className="ml-1.5 text-xs text-stone-500">({ri.note})</span>
                                )}
                                <span className="block text-[11px] text-stone-400">
                                  {getIngredientCategoryLabel(ri.category)}
                                </span>
                              </div>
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
                  {wakeLockActive && (
                    <span
                      className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 px-2.5 py-1 text-[11px] font-semibold text-amber-800"
                      title="Display bleibt im Koch-Modus aktiv"
                    >
                      <Sun className="h-3 w-3" />
                      Bildschirm an
                    </span>
                  )}
                </div>
                <span className="text-xs font-semibold text-stone-500">
                  Skaliert auf {formatAmount(scaledYield)} {recipe.yield_unit}
                </span>
              </div>

              {/* Active / Finished Timers Bar across all steps */}
              {activeTimersList.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-stone-200 bg-stone-50 px-3.5 py-2.5">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-stone-500 mr-1">
                    Aktive Timer:
                  </span>
                  {activeTimersList.map((t) => (
                    <div
                      key={t.stepId}
                      className={`inline-flex items-center gap-2 rounded-xl border px-3 py-1 text-xs font-bold ${
                        t.finished
                          ? "border-emerald-300 bg-emerald-50 text-emerald-800 animate-pulse"
                          : "border-orange-200 bg-white text-stone-800"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setCookStepIdx(t.stepIndex)}
                        className="inline-flex items-center gap-1.5 hover:underline cursor-pointer"
                        title={`Zu Schritt ${t.stepNumber} springen`}
                      >
                        {t.finished ? (
                          <Bell className="h-3.5 w-3.5 text-emerald-600" />
                        ) : (
                          <Timer className="h-3.5 w-3.5 text-orange-600" />
                        )}
                        <span>S{t.stepNumber}:</span>
                        <span className="font-mono">
                          {t.finished ? "Fertig!" : formatTimer(t.remainingSec)}
                        </span>
                      </button>
                      {!t.finished && (
                        <button
                          type="button"
                          onClick={() => toggleStepTimer(t.stepId)}
                          className="text-stone-500 hover:text-stone-900 cursor-pointer"
                          title={t.running ? "Pausieren" : "Fortsetzen"}
                        >
                          {t.running ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => removeStepTimer(t.stepId)}
                        className="text-stone-400 hover:text-rose-600 cursor-pointer"
                        title="Timer entfernen"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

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
              {activeStep.duration_minutes != null && activeStep.duration_minutes > 0 && (() => {
                const currentTimer = stepTimers[activeStep.id];
                return (
                  <div
                    className={`flex flex-wrap items-center gap-3 rounded-2xl border p-4 ${
                      currentTimer?.finished
                        ? "border-emerald-300 bg-emerald-50"
                        : "border-stone-200 bg-stone-50"
                    }`}
                  >
                    {currentTimer?.finished ? (
                      <Bell className="h-5 w-5 text-emerald-600 animate-bounce" />
                    ) : (
                      <Timer className="h-5 w-5 text-orange-600" />
                    )}
                    <span className="text-sm font-bold text-stone-800">
                      {currentTimer?.finished
                        ? "Timer abgelaufen!"
                        : `Timer: ${formatDuration(activeStep.duration_minutes)}`}
                    </span>
                    {currentTimer ? (
                      <div className="flex items-center gap-2 ml-auto">
                        <span
                          className={`font-mono text-xl font-extrabold ${
                            currentTimer.finished ? "text-emerald-700" : "text-orange-700"
                          }`}
                        >
                          {formatTimer(currentTimer.remainingSec)}
                        </span>
                        {!currentTimer.finished && (
                          <button
                            type="button"
                            onClick={() => toggleStepTimer(activeStep.id)}
                            className="rounded-xl bg-stone-900 px-3 py-1.5 text-xs font-bold text-white cursor-pointer"
                          >
                            {currentTimer.running ? (
                              <Pause className="h-4 w-4" />
                            ) : (
                              <Play className="h-4 w-4" />
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => removeStepTimer(activeStep.id)}
                          className="rounded-xl border border-stone-300 bg-white px-3 py-1.5 text-xs font-bold text-stone-700 cursor-pointer"
                        >
                          {currentTimer.finished ? "OK" : "Reset"}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          startStepTimer(activeStep, cookStepIdx, activeStep.duration_minutes!)
                        }
                        className="ml-auto inline-flex items-center gap-1.5 rounded-xl bg-orange-600 px-4 py-2 text-xs font-bold text-white hover:bg-orange-700 cursor-pointer"
                      >
                        <Play className="h-3.5 w-3.5" />
                        Timer starten
                      </button>
                    )}
                  </div>
                );
              })()}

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
                  onClick={() => setCookStepIdx((i) => Math.max(0, i - 1))}
                  className="inline-flex items-center gap-1.5 rounded-2xl border border-stone-300 bg-white px-5 py-3 text-sm font-bold text-stone-700 hover:bg-stone-100 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft className="h-5 w-5" />
                  Zurück
                </button>

                {cookStepIdx < recipe.steps.length - 1 ? (
                  <button
                    type="button"
                    onClick={() => setCookStepIdx((i) => i + 1)}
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
