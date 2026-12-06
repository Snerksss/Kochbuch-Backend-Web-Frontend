import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  BookOpen,
  ChefHat,
  ChevronLeft,
  ChevronRight,
  Clock,
  Minus,
  Moon,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Sun,
  Timer,
  Wrench,
} from "lucide-react";
import { api } from "../api/client";
import { StepTextRenderer } from "../components/StepTextRenderer";
import { useTheme } from "../context/ThemeContext";
import {
  difficultyBadgeClass,
  difficultyLabel,
  formatAmount,
  formatDateTime,
  formatDuration,
  getIngredientCategoryLabel,
  getSharedImageUrl,
  groupAndSortIngredients,
  groupByGroupName,
} from "../utils/format";

export function SharedRecipePage() {
  const { token } = useParams<{ token: string }>();
  const { theme, toggleTheme } = useTheme();

  const [viewMode, setViewMode] = useState<"overview" | "cook">("overview");
  const [cookStepIdx, setCookStepIdx] = useState(0);
  const [scaleFactor, setScaleFactor] = useState(1);
  const [editingIngId, setEditingIngId] = useState<string | null>(null);
  const [editingIngValue, setEditingIngValue] = useState("");

  const [timerSecondsLeft, setTimerSecondsLeft] = useState<number | null>(null);
  const [timerRunning, setTimerRunning] = useState(false);

  const {
    data: recipe,
    isLoading,
    error,
  } = useQuery({
    queryKey: ["public-share", token],
    queryFn: () => api.getPublicSharedRecipe(token!),
    enabled: Boolean(token),
    retry: false,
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

  const formatTimer = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  };

  return (
    <div className="min-h-screen flex flex-col bg-stone-50 text-stone-900 dark:bg-stone-950 dark:text-stone-100 transition-colors">
      <header className="sticky top-0 z-30 border-b border-stone-200/80 dark:border-stone-800 bg-white/90 dark:bg-stone-900/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Link
            to="/"
            className="flex items-center gap-2.5 text-orange-700 dark:text-orange-400 hover:opacity-90"
          >
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-orange-500 to-amber-600 text-white shadow-sm">
              <ChefHat className="h-5 w-5" />
            </div>
            <div>
              <span className="text-base font-bold tracking-tight block leading-tight">
                Küchenbuch
              </span>
              <span className="text-[11px] font-medium text-stone-500 block">
                Geteiltes Rezept (Schreibgeschützt)
              </span>
            </div>
          </Link>

          <div className="flex items-center gap-2">
            {recipe?.expires_at && (
              <span className="hidden sm:inline-flex items-center rounded-full bg-stone-100 border border-stone-200 px-3 py-1 text-xs font-medium text-stone-600">
                Gültig bis {formatDateTime(recipe.expires_at)}
              </span>
            )}
            <button
              type="button"
              onClick={toggleTheme}
              title={theme === "dark" ? "Hellmodus aktivieren" : "Dunkelmodus aktivieren"}
              aria-label="Design umschalten"
              className="inline-flex items-center justify-center rounded-lg p-2 text-stone-500 dark:text-stone-400 hover:bg-stone-100 dark:hover:bg-stone-800 transition cursor-pointer"
            >
              {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-6 sm:px-6">
        {isLoading ? (
          <div className="space-y-6 animate-pulse">
            <div className="h-72 rounded-3xl bg-stone-200" />
            <div className="h-40 rounded-3xl bg-stone-200" />
          </div>
        ) : error || !recipe || !token ? (
          <div className="mx-auto max-w-lg rounded-3xl bg-white border border-stone-200 p-8 text-center shadow-xs space-y-3 mt-10">
            <ChefHat className="h-12 w-12 text-stone-400 mx-auto" />
            <h1 className="text-xl font-bold text-stone-900">
              Dieser Freigabe-Link ist nicht verfügbar
            </h1>
            <p className="text-sm text-stone-500">
              {error instanceof Error
                ? error.message
                : "Der Link ist abgelaufen, wurde deaktiviert oder existiert nicht."}
            </p>
          </div>
        ) : (
          (() => {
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

            const ingredientGroups = groupAndSortIngredients(recipe.ingredients);
            const stepGroups = groupByGroupName(recipe.steps);
            const hasStepGroups = stepGroups.some((g) => g.groupName !== null);
            const activeStep = recipe.steps[cookStepIdx];

            return (
              <div className="space-y-6">
                {/* Mode Toggle */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="inline-flex rounded-xl bg-stone-200/80 p-1 text-xs sm:text-sm font-semibold">
                    <button
                      type="button"
                      onClick={() => setViewMode("overview")}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition cursor-pointer ${
                        viewMode === "overview"
                          ? "bg-white text-stone-900 shadow-xs"
                          : "text-stone-600"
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
                        viewMode === "cook"
                          ? "bg-orange-600 text-white shadow-xs"
                          : "text-stone-600"
                      }`}
                    >
                      <ChefHat className="h-4 w-4" />
                      Koch-Modus
                    </button>
                  </div>
                </div>

                {viewMode === "overview" ? (
                  <div className="space-y-6">
                    {/* Hero Card */}
                    <div className="overflow-hidden rounded-3xl bg-white border border-stone-200 shadow-xs">
                      {recipe.cover_image_id && (
                        <div className="h-64 sm:h-80 w-full overflow-hidden bg-stone-100">
                          <img
                            src={getSharedImageUrl(token, recipe.cover_image_id, "large")}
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

                    {/* Ingredients Card */}
                    <div className="rounded-3xl bg-white border border-stone-200 p-6 sm:p-7 shadow-xs space-y-5">
                      <div className="flex flex-wrap items-center justify-between gap-4">
                        <div>
                          <h2 className="text-xl font-bold text-stone-900">Zutaten</h2>
                          <p className="text-xs text-stone-500">
                            Klicke auf eine beliebige Zutat, um alle Mengen live umzurechnen.
                          </p>
                        </div>

                        <div className="flex items-center gap-2">
                          <div className="inline-flex items-center rounded-2xl border border-stone-200 bg-stone-50 p-1">
                            <button
                              type="button"
                              onClick={() => adjustYieldBy(-1)}
                              className="rounded-xl p-2 text-stone-700 hover:bg-white cursor-pointer"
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
                              className="rounded-xl p-2 text-stone-700 hover:bg-white cursor-pointer"
                              aria-label="Mehr"
                            >
                              <Plus className="h-4 w-4" />
                            </button>
                          </div>

                          {Math.abs(scaleFactor - 1) > 0.001 && (
                            <button
                              type="button"
                              onClick={() => setScaleFactor(1)}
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
                          <div key={grp.groupName ?? `grp-${gIdx}`} className="space-y-2.5">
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
                                    className="flex items-center justify-between gap-3 rounded-2xl border border-stone-100 bg-stone-50/70 px-4 py-3"
                                  >
                                    <div className="min-w-0">
                                      <span className="font-semibold text-stone-900">
                                        {ri.ingredient_name}
                                      </span>
                                      {ri.note && (
                                        <span className="ml-1.5 text-xs text-stone-500">
                                          ({ri.note})
                                        </span>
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
                                        <span className="text-xs font-bold text-stone-600">
                                          {ri.unit}
                                        </span>
                                      </div>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setEditingIngId(ri.id);
                                          setEditingIngValue(
                                            String(Math.round(scaledAmt * 100) / 100)
                                          );
                                        }}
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

                    {/* Steps */}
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
                          <div key={sGrp.groupName ?? `sgrp-${gIdx}`} className="space-y-4">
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
                                        src={getSharedImageUrl(token, imgId, "medium")}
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
                  </div>
                ) : (
                  activeStep && (
                    <div className="rounded-3xl bg-white border border-stone-200 p-6 sm:p-10 shadow-md space-y-6">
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

                      <div className="h-2 w-full overflow-hidden rounded-full bg-stone-100">
                        <div
                          className="h-full rounded-full bg-orange-600 transition-all duration-300"
                          style={{
                            width: `${((cookStepIdx + 1) / recipe.steps.length) * 100}%`,
                          }}
                        />
                      </div>

                      <h2 className="text-2xl sm:text-3xl font-extrabold text-stone-900">
                        {activeStep.title || `Schritt ${activeStep.step_number}`}
                      </h2>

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

                      <StepTextRenderer
                        instruction={activeStep.instruction}
                        stepIngredients={activeStep.step_ingredients}
                        scaleFactor={scaleFactor}
                        large
                      />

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
                                {timerRunning ? (
                                  <Pause className="h-4 w-4" />
                                ) : (
                                  <Play className="h-4 w-4" />
                                )}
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
                              onClick={() => {
                                setTimerSecondsLeft(activeStep.duration_minutes! * 60);
                                setTimerRunning(true);
                              }}
                              className="ml-auto inline-flex items-center gap-1.5 rounded-xl bg-orange-600 px-4 py-2 text-xs font-bold text-white hover:bg-orange-700 cursor-pointer"
                            >
                              <Play className="h-3.5 w-3.5" />
                              Timer starten
                            </button>
                          )}
                        </div>
                      )}

                      {activeStep.image_ids.length > 0 && (
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                          {activeStep.image_ids.map((imgId) => (
                            <img
                              key={imgId}
                              src={getSharedImageUrl(token, imgId, "large")}
                              alt={`Schritt ${activeStep.step_number}`}
                              className="max-h-80 w-full rounded-2xl object-cover border border-stone-200"
                            />
                          ))}
                        </div>
                      )}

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
            );
          })()
        )}
      </main>
    </div>
  );
}
