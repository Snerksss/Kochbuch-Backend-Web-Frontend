import React, { useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  ImagePlus,
  Plus,
  Save,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { api } from "../api/client";
import type {
  Difficulty,
  Ingredient,
  RecipeDetail,
  RecipePayload,
  RecipeStatus,
  TimeMode,
  YieldType,
} from "../types";
import { formatAmount, getImageUrl } from "../utils/format";
import { NewIngredientModal } from "./NewIngredientModal";
import { StepTextRenderer } from "./StepTextRenderer";

interface RecipeWizardModalProps {
  initialRecipe?: RecipeDetail | null;
  onClose: () => void;
  onSaved: (recipe: RecipeDetail) => void;
}

interface WizardIngredient {
  clientId: string;
  ingredientId: string;
  ingredientName: string;
  amount: number;
  unit: string;
  note: string;
  groupName: string;
}

interface WizardStepIngredient {
  id: string;
  recipeIngredientClientId: string;
  allocationMode: "percent" | "amount";
  allocationValue: number;
  placeholderKey: string;
}

interface WizardStep {
  id: string;
  groupName: string;
  title: string;
  instruction: string;
  durationMinutes: string;
  durationType: "active" | "passive";
  stepIngredients: WizardStepIngredient[];
  imageIds: string[];
}

const COMMON_UNITS = ["g", "kg", "ml", "l", "Stück", "EL", "TL", "Prise", "Packung", "Bund", "Tasse"];
const LABEL_COLORS = ["#ea580c", "#d97706", "#059669", "#0284c7", "#7c3aed", "#db2777", "#e11d48"];

function uid(prefix = "id"): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}`;
}

export function RecipeWizardModal({ initialRecipe, onClose, onSaved }: RecipeWizardModalProps) {
  const queryClient = useQueryClient();

  const [wizardStep, setWizardStep] = useState(0); // 0: Basis, 1: Zutaten, 2: Steps, 3: Vorschau
  const [recipeId, setRecipeId] = useState<string | null>(initialRecipe?.id ?? null);
  const [error, setError] = useState<string | null>(null);
  const [draftSavedHint, setDraftSavedHint] = useState<string | null>(null);

  // Step 0: Basic info
  const [title, setTitle] = useState(initialRecipe?.title ?? "");
  const [description, setDescription] = useState(initialRecipe?.description ?? "");
  const [coverImageId, setCoverImageId] = useState<string | null>(
    initialRecipe?.cover_image_id ?? null
  );
  const [yieldType, setYieldType] = useState<YieldType>(initialRecipe?.yield_type ?? "servings");
  const [yieldValue, setYieldValue] = useState<string>(
    String(initialRecipe?.yield_value ?? 4)
  );
  const [yieldUnit, setYieldUnit] = useState(initialRecipe?.yield_unit ?? "Personen");
  const [difficulty, setDifficulty] = useState<Difficulty>(initialRecipe?.difficulty ?? "medium");
  const [timeMode, setTimeMode] = useState<TimeMode>(initialRecipe?.time_mode ?? "auto");
  const [totalTimeMinutes, setTotalTimeMinutes] = useState<string>(
    initialRecipe?.total_time_minutes != null ? String(initialRecipe.total_time_minutes) : ""
  );
  const [selectedLabelIds, setSelectedLabelIds] = useState<string[]>(
    initialRecipe?.labels.map((l) => l.id) ?? []
  );
  const [selectedEquipmentIds, setSelectedEquipmentIds] = useState<string[]>(
    initialRecipe?.equipment.map((e) => e.id) ?? []
  );

  // Inline create label / equipment
  const [newLabelName, setNewLabelName] = useState("");
  const [newLabelColor, setNewLabelColor] = useState(LABEL_COLORS[0]);
  const [newEquipmentName, setNewEquipmentName] = useState("");

  // Step 1: Ingredients
  const [ingredients, setIngredients] = useState<WizardIngredient[]>(() => {
    if (!initialRecipe) return [];
    return initialRecipe.ingredients.map((ri) => ({
      clientId: ri.id,
      ingredientId: ri.ingredient_id,
      ingredientName: ri.ingredient_name,
      amount: ri.amount,
      unit: ri.unit,
      note: ri.note ?? "",
      groupName: ri.group_name ?? "",
    }));
  });
  const [ingSearch, setIngSearch] = useState("");
  const [ingAmount, setIngAmount] = useState("100");
  const [ingUnit, setIngUnit] = useState("g");
  const [ingNote, setIngNote] = useState("");
  const [ingGroup, setIngGroup] = useState("");
  const [selectedCatalogIng, setSelectedCatalogIng] = useState<{ id: string; name: string } | null>(
    null
  );
  const [newIngWizardOpen, setNewIngWizardOpen] = useState(false);
  const [newIngInitialName, setNewIngInitialName] = useState("");
  const [pendingIngAdd, setPendingIngAdd] = useState<{
    amount: number;
    unit: string;
    note: string;
    groupName: string;
  } | null>(null);

  // Step 2: Steps
  const [steps, setSteps] = useState<WizardStep[]>(() => {
    if (!initialRecipe || initialRecipe.steps.length === 0) {
      return [
        {
          id: uid("step"),
          groupName: "",
          title: "",
          instruction: "",
          durationMinutes: "",
          durationType: "active",
          stepIngredients: [],
          imageIds: [],
        },
      ];
    }
    return initialRecipe.steps.map((s) => ({
      id: s.id,
      groupName: s.group_name ?? "",
      title: s.title ?? "",
      instruction: s.instruction,
      durationMinutes: s.duration_minutes != null ? String(s.duration_minutes) : "",
      durationType: s.duration_type,
      stepIngredients: s.step_ingredients.map((si) => ({
        id: si.id,
        recipeIngredientClientId: si.recipe_ingredient_id,
        allocationMode: si.allocation_mode,
        allocationValue: si.allocation_value,
        placeholderKey: si.placeholder_key,
      })),
      imageIds: s.image_ids,
    }));
  });

  // Per-step ingredient picker state
  const [pickerStepId, setPickerStepId] = useState<string | null>(null);
  const [pickerIngClientId, setPickerIngClientId] = useState<string>("");
  const [pickerMode, setPickerMode] = useState<"percent" | "amount">("percent");
  const [pickerValue, setPickerValue] = useState<number>(100);
  const [uploadingCover, setUploadingCover] = useState(false);
  const [uploadingStepId, setUploadingStepId] = useState<string | null>(null);

  const instructionRefs = useRef<Record<string, HTMLTextAreaElement | null>>({});

  // Catalog queries
  const { data: catalogLabels = [] } = useQuery({
    queryKey: ["catalog", "labels"],
    queryFn: api.listLabels,
  });
  const { data: catalogEquipment = [] } = useQuery({
    queryKey: ["catalog", "equipment"],
    queryFn: api.listEquipment,
  });
  const { data: catalogIngredients = [] } = useQuery({
    queryKey: ["catalog", "ingredients", ingSearch],
    queryFn: () => api.listIngredients(ingSearch || undefined),
  });

  const createLabelMutation = useMutation({
    mutationFn: ({ name, color }: { name: string; color: string }) => api.createLabel(name, color),
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: ["catalog", "labels"] });
      setSelectedLabelIds((prev) => (prev.includes(created.id) ? prev : [...prev, created.id]));
      setNewLabelName("");
    },
  });

  const createEquipmentMutation = useMutation({
    mutationFn: (name: string) => api.createEquipment(name),
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: ["catalog", "equipment"] });
      setSelectedEquipmentIds((prev) => (prev.includes(created.id) ? prev : [...prev, created.id]));
      setNewEquipmentName("");
    },
  });

  const groupSuggestions = useMemo(() => {
    const set = new Set<string>();
    for (const i of ingredients) {
      if (i.groupName.trim()) set.add(i.groupName.trim());
    }
    for (const s of steps) {
      if (s.groupName.trim()) set.add(s.groupName.trim());
    }
    return Array.from(set);
  }, [ingredients, steps]);

  // Compute remaining percentage for each ingredient across all steps
  const usedPercentByIng = useMemo(() => {
    const map: Record<string, number> = {};
    for (const ing of ingredients) map[ing.clientId] = 0;
    for (const st of steps) {
      for (const si of st.stepIngredients) {
        const base = ingredients.find((i) => i.clientId === si.recipeIngredientClientId);
        if (!base) continue;
        const pct =
          si.allocationMode === "percent"
            ? si.allocationValue
            : base.amount > 0
              ? (si.allocationValue / base.amount) * 100
              : 0;
        map[base.clientId] = (map[base.clientId] ?? 0) + pct;
      }
    }
    return map;
  }, [ingredients, steps]);

  const autoTotalTime = useMemo(
    () =>
      steps.reduce((acc, s) => {
        const n = parseInt(s.durationMinutes, 10);
        return acc + (Number.isFinite(n) && n > 0 ? n : 0);
      }, 0),
    [steps]
  );

  const handleCoverUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingCover(true);
    setError(null);
    try {
      const uploaded = await api.uploadImage(file);
      setCoverImageId(uploaded.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Bild-Upload fehlgeschlagen");
    } finally {
      setUploadingCover(false);
    }
  };

  const handleStepImageUpload = async (stepId: string, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingStepId(stepId);
    setError(null);
    try {
      const uploaded = await api.uploadImage(file);
      setSteps((prev) =>
        prev.map((s) => (s.id === stepId ? { ...s, imageIds: [...s.imageIds, uploaded.id] } : s))
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Bild-Upload fehlgeschlagen");
    } finally {
      setUploadingStepId(null);
    }
  };

  const appendIngredientRow = (
    ing: { id: string; name: string },
    amountNum: number,
    unit: string,
    note: string,
    groupName: string
  ) => {
    setError(null);
    setIngredients((prev) => [
      ...prev,
      {
        clientId: uid("ing"),
        ingredientId: ing.id,
        ingredientName: ing.name,
        amount: amountNum,
        unit: unit.trim() || "g",
        note: note.trim(),
        groupName: groupName.trim(),
      },
    ]);
    setSelectedCatalogIng(null);
    setIngSearch("");
    setIngAmount("100");
    setIngNote("");
  };

  const handleAddIngredient = async () => {
    const amountNum = parseFloat(ingAmount.replace(",", "."));
    if (!Number.isFinite(amountNum) || amountNum <= 0) {
      setError("Bitte eine gültige Menge > 0 angeben.");
      return;
    }

    let target = selectedCatalogIng;
    if (!target) {
      const trimmed = ingSearch.trim();
      if (!trimmed) {
        setError("Bitte eine Zutat auswählen oder eingeben.");
        return;
      }
      const exact = catalogIngredients.find(
        (c) => c.name.toLowerCase() === trimmed.toLowerCase()
      );
      if (exact) {
        target = { id: exact.id, name: exact.name };
      } else {
        // Launch New Ingredient Wizard so user assigns category & global/household scope
        setPendingIngAdd({
          amount: amountNum,
          unit: ingUnit.trim() || "g",
          note: ingNote.trim(),
          groupName: ingGroup.trim(),
        });
        setNewIngInitialName(trimmed);
        setNewIngWizardOpen(true);
        return;
      }
    }

    appendIngredientRow(target, amountNum, ingUnit, ingNote, ingGroup);
  };

  const handleWizardIngredientCreated = (created: Ingredient) => {
    setNewIngWizardOpen(false);
    if (pendingIngAdd) {
      appendIngredientRow(
        { id: created.id, name: created.name },
        pendingIngAdd.amount,
        pendingIngAdd.unit,
        pendingIngAdd.note,
        pendingIngAdd.groupName
      );
      setPendingIngAdd(null);
    } else {
      setSelectedCatalogIng({ id: created.id, name: created.name });
      setIngSearch(created.name);
    }
  };

  const openIngredientPicker = (stepId: string) => {
    if (ingredients.length === 0) return;
    const first = ingredients[0];
    const remainingPct = Math.max(5, Math.min(100, Math.round(100 - (usedPercentByIng[first.clientId] ?? 0))));
    setPickerStepId(stepId);
    setPickerIngClientId(first.clientId);
    setPickerMode("percent");
    setPickerValue(remainingPct > 0 ? remainingPct : 100);
  };

  const handleSelectPickerIngredient = (clientId: string) => {
    setPickerIngClientId(clientId);
    const ing = ingredients.find((i) => i.clientId === clientId);
    if (!ing) return;
    const remPct = Math.max(5, Math.min(100, Math.round(100 - (usedPercentByIng[clientId] ?? 0))));
    if (pickerMode === "percent") {
      setPickerValue(remPct);
    } else {
      setPickerValue(Math.round(((ing.amount * remPct) / 100) * 100) / 100 || ing.amount);
    }
  };

  const togglePickerMode = () => {
    const ing = ingredients.find((i) => i.clientId === pickerIngClientId);
    if (!ing) return;
    if (pickerMode === "percent") {
      const absVal = Math.round(((ing.amount * pickerValue) / 100) * 100) / 100;
      setPickerMode("amount");
      setPickerValue(absVal > 0 ? absVal : ing.amount);
    } else {
      const pctVal = ing.amount > 0 ? Math.round((pickerValue / ing.amount) * 100) : 100;
      setPickerMode("percent");
      setPickerValue(Math.max(1, Math.min(100, pctVal)));
    }
  };

  const insertIngredientIntoStep = (stepId: string) => {
    const ing = ingredients.find((i) => i.clientId === pickerIngClientId);
    if (!ing || pickerValue <= 0) return;

    setSteps((prev) =>
      prev.map((s) => {
        if (s.id !== stepId) return s;
        const nextIndex = s.stepIngredients.length + 1;
        const placeholderKey = `ZUTAT${nextIndex}`;
        const token = `{{${placeholderKey}}}`;

        // Insert at cursor position if textarea ref is available
        const ta = instructionRefs.current[stepId];
        let nextInstruction = s.instruction;
        if (ta) {
          const start = ta.selectionStart ?? nextInstruction.length;
          const end = ta.selectionEnd ?? nextInstruction.length;
          const prefix = start > 0 && !nextInstruction[start - 1].match(/\s/) ? " " : "";
          const suffix = end < nextInstruction.length && !nextInstruction[end].match(/\s/) ? " " : "";
          nextInstruction =
            nextInstruction.slice(0, start) + prefix + token + suffix + nextInstruction.slice(end);
        } else {
          nextInstruction = nextInstruction ? `${nextInstruction} ${token}` : token;
        }

        return {
          ...s,
          instruction: nextInstruction,
          stepIngredients: [
            ...s.stepIngredients,
            {
              id: uid("si"),
              recipeIngredientClientId: ing.clientId,
              allocationMode: pickerMode,
              allocationValue: pickerValue,
              placeholderKey,
            },
          ],
        };
      })
    );
    setPickerStepId(null);
  };

  const buildPayload = (status: RecipeStatus): RecipePayload => {
    const parsedYield = parseFloat(yieldValue.replace(",", "."));
    const parsedManualTime = parseInt(totalTimeMinutes, 10);

    return {
      title: title.trim() || "Unbenannter Entwurf",
      description: description.trim() || null,
      status,
      cover_image_id: coverImageId,
      yield_type: yieldType,
      yield_value: Number.isFinite(parsedYield) && parsedYield > 0 ? parsedYield : 4,
      yield_unit: yieldUnit.trim() || (yieldType === "servings" ? "Personen" : "Stück"),
      difficulty,
      time_mode: timeMode,
      total_time_minutes:
        timeMode === "auto"
          ? autoTotalTime
          : Number.isFinite(parsedManualTime) && parsedManualTime >= 0
            ? parsedManualTime
            : null,
      label_ids: selectedLabelIds,
      equipment_ids: selectedEquipmentIds,
      ingredients: ingredients.map((ing, idx) => ({
        client_id: ing.clientId,
        ingredient_id: ing.ingredientId,
        amount: ing.amount,
        unit: ing.unit,
        note: ing.note || null,
        group_name: ing.groupName.trim() || null,
        sort_order: idx,
      })),
      steps: steps
        .filter((s) => s.instruction.trim() || s.title.trim() || s.imageIds.length > 0)
        .map((s, idx) => ({
          step_number: idx + 1,
          group_name: s.groupName.trim() || null,
          title: s.title.trim() || null,
          instruction: s.instruction,
          duration_minutes: s.durationMinutes ? parseInt(s.durationMinutes, 10) : null,
          duration_type: s.durationType,
          step_ingredients: s.stepIngredients.map((si) => ({
            recipe_ingredient_ref: si.recipeIngredientClientId,
            allocation_mode: si.allocationMode,
            allocation_value: si.allocationValue,
            placeholder_key: si.placeholderKey,
          })),
          image_ids: s.imageIds,
        })),
    };
  };

  const saveMutation = useMutation({
    mutationFn: async (status: RecipeStatus) => {
      const payload = buildPayload(status);
      if (recipeId) {
        return api.updateRecipe(recipeId, payload);
      }
      return api.createRecipe(payload);
    },
    onSuccess: (saved, status) => {
      setRecipeId(saved.id);
      queryClient.invalidateQueries({ queryKey: ["recipes"] });
      queryClient.invalidateQueries({ queryKey: ["recipe", saved.id] });
      if (status === "draft") {
        setDraftSavedHint("Entwurf gespeichert!");
        window.setTimeout(() => setDraftSavedHint(null), 2500);
      } else {
        onSaved(saved);
      }
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : "Speichern fehlgeschlagen");
    },
  });

  const handleSave = (status: RecipeStatus) => {
    setError(null);
    if (status === "published" && !title.trim()) {
      setError("Bitte gib dem Rezept einen Titel.");
      setWizardStep(0);
      return;
    }
    saveMutation.mutate(status);
  };

  const STEP_LABELS = ["1. Basisdaten", "2. Zutaten", "3. Zubereitung", "4. Vorschau"];

  const pickerIngObj = ingredients.find((i) => i.clientId === pickerIngClientId);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/60 p-2 sm:p-4 backdrop-blur-sm">
      <div className="flex max-h-[94vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl border border-stone-200">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-stone-200 px-5 py-4 sm:px-6">
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-stone-900">
              {initialRecipe ? "Rezept bearbeiten" : "Neues Rezept erstellen"}
            </h2>
            <p className="text-xs text-stone-500">
              Schritt für Schritt – jederzeit als Entwurf speicherbar
            </p>
          </div>
          <div className="flex items-center gap-2">
            {draftSavedHint && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800">
                <Check className="h-3.5 w-3.5" />
                {draftSavedHint}
              </span>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-full p-2 text-stone-400 hover:bg-stone-100 hover:text-stone-700 cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Stepper Bar */}
        <div className="grid grid-cols-4 border-b border-stone-200 bg-stone-50/70">
          {STEP_LABELS.map((label, idx) => (
            <button
              key={label}
              type="button"
              onClick={() => setWizardStep(idx)}
              className={`py-3 px-2 text-center text-xs sm:text-sm font-semibold border-b-2 transition cursor-pointer ${
                wizardStep === idx
                  ? "border-orange-600 text-orange-700 bg-white"
                  : idx < wizardStep
                    ? "border-emerald-500 text-emerald-700 hover:bg-white/60"
                    : "border-transparent text-stone-500 hover:text-stone-700"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-6">
          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">
              {error}
            </div>
          )}

          {/* ==================== STEP 0: BASISDATEN ==================== */}
          {wizardStep === 0 && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
                <div className="md:col-span-2 space-y-4">
                  <div>
                    <label className="block text-sm font-semibold text-stone-700 mb-1">
                      Rezeptname *
                    </label>
                    <input
                      type="text"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="z. B. Fluffige Vanille-Waffeln"
                      className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/20"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-stone-700 mb-1">
                      Kurzbeschreibung
                    </label>
                    <textarea
                      rows={3}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder="Warum liebt ihr dieses Rezept? Tipps, Beilagen..."
                      className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/20"
                    />
                  </div>
                </div>

                {/* Cover Image Upload */}
                <div>
                  <label className="block text-sm font-semibold text-stone-700 mb-1">
                    Titelbild
                  </label>
                  <div className="relative flex h-44 w-full flex-col items-center justify-center overflow-hidden rounded-2xl border-2 border-dashed border-stone-300 bg-stone-50 hover:border-orange-400 transition">
                    {coverImageId ? (
                      <>
                        <img
                          src={getImageUrl(coverImageId, "medium")}
                          alt="Titelbild"
                          className="h-full w-full object-cover"
                        />
                        <button
                          type="button"
                          onClick={() => setCoverImageId(null)}
                          className="absolute right-2 top-2 rounded-full bg-stone-900/70 p-1.5 text-white hover:bg-stone-900 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </>
                    ) : (
                      <label className="flex h-full w-full cursor-pointer flex-col items-center justify-center p-4 text-center">
                        <ImagePlus className="h-8 w-8 text-stone-400 mb-2" />
                        <span className="text-xs font-semibold text-stone-600">
                          {uploadingCover ? "Wird hochgeladen..." : "Foto hochladen"}
                        </span>
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={handleCoverUpload}
                          disabled={uploadingCover}
                        />
                      </label>
                    )}
                  </div>
                </div>
              </div>

              {/* Yield (Portionen vs Anzahl) + Difficulty */}
              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                <div className="rounded-2xl border border-stone-200 bg-stone-50/70 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold text-stone-700">Menge / Ausbeute</span>
                    <div className="inline-flex rounded-lg bg-stone-200/80 p-0.5 text-xs font-semibold">
                      <button
                        type="button"
                        onClick={() => {
                          setYieldType("servings");
                          setYieldUnit("Personen");
                        }}
                        className={`rounded-md px-2.5 py-1 transition cursor-pointer ${
                          yieldType === "servings" ? "bg-white text-stone-900 shadow-xs" : "text-stone-600"
                        }`}
                      >
                        Personen
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setYieldType("count");
                          if (yieldUnit === "Personen") setYieldUnit("Stück");
                        }}
                        className={`rounded-md px-2.5 py-1 transition cursor-pointer ${
                          yieldType === "count" ? "bg-white text-stone-900 shadow-xs" : "text-stone-600"
                        }`}
                      >
                        Anzahl / Stück
                      </button>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="number"
                      min="0.5"
                      step="0.5"
                      value={yieldValue}
                      onChange={(e) => setYieldValue(e.target.value)}
                      className="w-24 rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm font-semibold"
                    />
                    <input
                      type="text"
                      value={yieldUnit}
                      onChange={(e) => setYieldUnit(e.target.value)}
                      placeholder={yieldType === "servings" ? "Personen" : "z. B. Waffeln, Gläser"}
                      className="flex-1 rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm"
                    />
                  </div>
                </div>

                <div className="rounded-2xl border border-stone-200 bg-stone-50/70 p-4 space-y-3">
                  <span className="block text-sm font-semibold text-stone-700">Schwierigkeit</span>
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        ["easy", "Leicht"],
                        ["medium", "Mittel"],
                        ["hard", "Schwer"],
                      ] as const
                    ).map(([val, lbl]) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => setDifficulty(val)}
                        className={`rounded-xl border py-2 text-sm font-semibold transition cursor-pointer ${
                          difficulty === val
                            ? "border-orange-500 bg-orange-600 text-white shadow-xs"
                            : "border-stone-200 bg-white text-stone-700 hover:bg-stone-100"
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Time Mode */}
              <div className="rounded-2xl border border-stone-200 bg-stone-50/70 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <span className="text-sm font-semibold text-stone-700 flex items-center gap-1.5">
                    <Clock className="h-4 w-4 text-orange-600" />
                    Zubereitungszeit
                  </span>
                  <p className="text-xs text-stone-500">
                    Manuell angeben oder automatisch aus allen Schritten summieren
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <div className="inline-flex rounded-lg bg-stone-200/80 p-0.5 text-xs font-semibold">
                    <button
                      type="button"
                      onClick={() => setTimeMode("auto")}
                      className={`rounded-md px-2.5 py-1 cursor-pointer ${
                        timeMode === "auto" ? "bg-white text-stone-900 shadow-xs" : "text-stone-600"
                      }`}
                    >
                      Auto ({autoTotalTime} Min.)
                    </button>
                    <button
                      type="button"
                      onClick={() => setTimeMode("manual")}
                      className={`rounded-md px-2.5 py-1 cursor-pointer ${
                        timeMode === "manual" ? "bg-white text-stone-900 shadow-xs" : "text-stone-600"
                      }`}
                    >
                      Manuell
                    </button>
                  </div>
                  {timeMode === "manual" && (
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min="0"
                        value={totalTimeMinutes}
                        onChange={(e) => setTotalTimeMinutes(e.target.value)}
                        placeholder="30"
                        className="w-20 rounded-xl border border-stone-300 bg-white px-2.5 py-1.5 text-sm"
                      />
                      <span className="text-xs font-medium text-stone-600">Min.</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Labels */}
              <div className="space-y-2.5">
                <label className="block text-sm font-semibold text-stone-700">Labels</label>
                <div className="flex flex-wrap gap-2">
                  {catalogLabels.map((lbl) => {
                    const active = selectedLabelIds.includes(lbl.id);
                    return (
                      <button
                        key={lbl.id}
                        type="button"
                        onClick={() =>
                          setSelectedLabelIds((prev) =>
                            active ? prev.filter((x) => x !== lbl.id) : [...prev, lbl.id]
                          )
                        }
                        className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold border transition cursor-pointer ${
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
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <input
                    type="text"
                    value={newLabelName}
                    onChange={(e) => setNewLabelName(e.target.value)}
                    placeholder="Neues Label hinzufügen..."
                    className="rounded-xl border border-stone-300 px-3 py-1.5 text-xs w-48"
                  />
                  <div className="flex items-center gap-1">
                    {LABEL_COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setNewLabelColor(c)}
                        className={`h-5 w-5 rounded-full cursor-pointer ${
                          newLabelColor === c ? "ring-2 ring-offset-1 ring-stone-900" : ""
                        }`}
                        style={{ backgroundColor: c }}
                      />
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={!newLabelName.trim() || createLabelMutation.isPending}
                    onClick={() =>
                      createLabelMutation.mutate({
                        name: newLabelName.trim(),
                        color: newLabelColor,
                      })
                    }
                    className="inline-flex items-center gap-1 rounded-xl bg-stone-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-stone-800 disabled:opacity-40 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Label anlegen
                  </button>
                </div>
              </div>

              {/* Equipment */}
              <div className="space-y-2.5">
                <label className="block text-sm font-semibold text-stone-700">
                  Benötigte Geräte
                </label>
                <div className="flex flex-wrap gap-2">
                  {catalogEquipment.map((eq) => {
                    const active = selectedEquipmentIds.includes(eq.id);
                    return (
                      <button
                        key={eq.id}
                        type="button"
                        onClick={() =>
                          setSelectedEquipmentIds((prev) =>
                            active ? prev.filter((x) => x !== eq.id) : [...prev, eq.id]
                          )
                        }
                        className={`rounded-xl px-3 py-1.5 text-xs font-semibold border transition cursor-pointer ${
                          active
                            ? "bg-stone-900 text-white border-stone-900"
                            : "bg-white text-stone-700 border-stone-200 hover:border-stone-400"
                        }`}
                      >
                        {eq.name}
                      </button>
                    );
                  })}
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="text"
                    value={newEquipmentName}
                    onChange={(e) => setNewEquipmentName(e.target.value)}
                    placeholder="Neues Gerät (z. B. Kontaktgrill)..."
                    className="rounded-xl border border-stone-300 px-3 py-1.5 text-xs w-56"
                  />
                  <button
                    type="button"
                    disabled={!newEquipmentName.trim() || createEquipmentMutation.isPending}
                    onClick={() => createEquipmentMutation.mutate(newEquipmentName.trim())}
                    className="inline-flex items-center gap-1 rounded-xl bg-stone-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-stone-800 disabled:opacity-40 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Gerät anlegen
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ==================== STEP 1: ZUTATEN ==================== */}
          {wizardStep === 1 && (
            <div className="space-y-5">
              <div className="rounded-2xl border border-orange-200 bg-orange-50/50 p-4 space-y-3">
                <h3 className="text-sm font-bold text-stone-800">Zutat hinzufügen</h3>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                  <div className="sm:col-span-5 relative">
                    <label className="block text-xs font-medium text-stone-600 mb-1">
                      Zutat (suchen oder neu eintippen)
                    </label>
                    <input
                      type="text"
                      value={selectedCatalogIng ? selectedCatalogIng.name : ingSearch}
                      onChange={(e) => {
                        setSelectedCatalogIng(null);
                        setIngSearch(e.target.value);
                      }}
                      placeholder="z. B. Mehl, Eier, Vanillezucker..."
                      className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm focus:border-orange-500 focus:outline-none"
                    />
                    {ingSearch.trim() && !selectedCatalogIng && (
                      <div className="absolute left-0 right-0 top-full z-20 mt-1 max-h-48 overflow-y-auto rounded-xl border border-stone-200 bg-white shadow-lg">
                        {catalogIngredients.slice(0, 8).map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => {
                              setSelectedCatalogIng({ id: item.id, name: item.name });
                              setIngSearch(item.name);
                            }}
                            className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-orange-50 cursor-pointer"
                          >
                            <span>{item.name}</span>
                            {item.is_global && (
                              <span className="text-[10px] text-stone-400">Standard</span>
                            )}
                          </button>
                        ))}
                        {!catalogIngredients.some(
                          (c) => c.name.toLowerCase() === ingSearch.trim().toLowerCase()
                        ) && (
                          <button
                            type="button"
                            onClick={() => {
                              setPendingIngAdd(null);
                              setNewIngInitialName(ingSearch.trim());
                              setNewIngWizardOpen(true);
                            }}
                            className="w-full border-t border-stone-100 px-3 py-2 text-left text-xs text-orange-700 font-semibold hover:bg-orange-50 cursor-pointer"
                          >
                            + „{ingSearch.trim()}“ als neue Zutat mit Kategorie anlegen…
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-stone-600 mb-1">Menge</label>
                    <input
                      type="number"
                      min="0.01"
                      step="any"
                      value={ingAmount}
                      onChange={(e) => setIngAmount(e.target.value)}
                      className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-stone-600 mb-1">Einheit</label>
                    <input
                      list="common-units"
                      value={ingUnit}
                      onChange={(e) => setIngUnit(e.target.value)}
                      className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm"
                    />
                    <datalist id="common-units">
                      {COMMON_UNITS.map((u) => (
                        <option key={u} value={u} />
                      ))}
                    </datalist>
                  </div>

                  <div className="sm:col-span-3">
                    <label className="block text-xs font-medium text-stone-600 mb-1">
                      Notiz (optional)
                    </label>
                    <input
                      type="text"
                      value={ingNote}
                      onChange={(e) => setIngNote(e.target.value)}
                      placeholder="z. B. gesiebt"
                      className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="sm:col-span-6">
                    <label className="block text-xs font-medium text-stone-600 mb-1">
                      Zutaten-Gruppe (optional)
                    </label>
                    <input
                      type="text"
                      list="recipe-group-suggestions"
                      value={ingGroup}
                      onChange={(e) => setIngGroup(e.target.value)}
                      placeholder="z. B. Für den Teig, Für die Sauce..."
                      className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm"
                    />
                  </div>
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleAddIngredient}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-orange-600 px-4 py-2 text-sm font-semibold text-white hover:bg-orange-700 cursor-pointer"
                  >
                    <Plus className="h-4 w-4" />
                    Zutat hinzufügen
                  </button>
                </div>
              </div>

              {/* Ingredient List */}
              <div className="space-y-2">
                <h3 className="text-sm font-bold text-stone-700">
                  Zutatenliste ({ingredients.length})
                </h3>
                {ingredients.length === 0 ? (
                  <p className="rounded-2xl border border-dashed border-stone-300 py-10 text-center text-sm text-stone-500">
                    Noch keine Zutaten hinzugefügt. Füge oben deine erste Zutat hinzu!
                  </p>
                ) : (
                  <ul className="divide-y divide-stone-100 rounded-2xl border border-stone-200 bg-white">
                    {ingredients.map((ing) => (
                      <li
                        key={ing.clientId}
                        className="flex items-center justify-between gap-3 px-4 py-3"
                      >
                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                          <span className="rounded-lg bg-orange-100 px-2.5 py-1 text-sm font-bold text-orange-800 shrink-0">
                            {formatAmount(ing.amount)} {ing.unit}
                          </span>
                          <span className="font-semibold text-stone-900 truncate">
                            {ing.ingredientName}
                          </span>
                          {ing.note && (
                            <span className="text-xs text-stone-500 truncate">({ing.note})</span>
                          )}
                          {ing.groupName && (
                            <span className="rounded-full bg-stone-100 border border-stone-200 px-2 py-0.5 text-[11px] font-semibold text-stone-600">
                              {ing.groupName}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setIngredients((prev) =>
                              prev.filter((i) => i.clientId !== ing.clientId)
                            )
                          }
                          className="rounded-lg p-1.5 text-stone-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}

          {/* ==================== STEP 2: ZUBEREITUNGSSCHRITTE ==================== */}
          {wizardStep === 2 && (
            <div className="space-y-5">
              {steps.map((st, idx) => (
                <div
                  key={st.id}
                  className="rounded-2xl border border-stone-200 bg-white p-4 sm:p-5 shadow-2xs space-y-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 flex-1">
                      <span className="flex h-7 w-7 items-center justify-center rounded-full bg-orange-600 text-xs font-bold text-white shrink-0">
                        {idx + 1}
                      </span>
                      <input
                        type="text"
                        value={st.title}
                        onChange={(e) =>
                          setSteps((prev) =>
                            prev.map((x) => (x.id === st.id ? { ...x, title: e.target.value } : x))
                          )
                        }
                        placeholder={`Schritt ${idx + 1} Titel (optional, z. B. Teig anrühren)`}
                        className="flex-1 rounded-xl border border-stone-200 px-3 py-1.5 text-sm font-semibold focus:border-orange-500 focus:outline-none"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5 text-stone-400" />
                        <input
                          type="number"
                          min="0"
                          value={st.durationMinutes}
                          onChange={(e) =>
                            setSteps((prev) =>
                              prev.map((x) =>
                                x.id === st.id ? { ...x, durationMinutes: e.target.value } : x
                              )
                            )
                          }
                          placeholder="Min."
                          className="w-16 rounded-lg border border-stone-200 px-2 py-1 text-xs"
                        />
                      </div>
                      {steps.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setSteps((prev) => prev.filter((x) => x.id !== st.id))}
                          className="rounded-lg p-1.5 text-stone-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div>
                    <input
                      type="text"
                      list="recipe-group-suggestions"
                      value={st.groupName}
                      onChange={(e) =>
                        setSteps((prev) =>
                          prev.map((x) =>
                            x.id === st.id ? { ...x, groupName: e.target.value } : x
                          )
                        )
                      }
                      placeholder="Schritt-Gruppe (optional, z. B. Teig zubereiten, Backen & Glasur)"
                      className="w-full sm:w-80 rounded-xl border border-stone-200 px-3 py-1.5 text-xs focus:border-orange-500 focus:outline-none"
                    />
                  </div>

                  {/* Step Instruction Textarea */}
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                      <span className="text-xs font-semibold text-stone-600">
                        Anleitung (Zutaten-Platzhalter wie {"{{ZUTAT1}}"} werden automatisch skaliert)
                      </span>
                      <button
                        type="button"
                        disabled={ingredients.length === 0}
                        onClick={() =>
                          pickerStepId === st.id
                            ? setPickerStepId(null)
                            : openIngredientPicker(st.id)
                        }
                        className="inline-flex items-center gap-1 rounded-lg bg-orange-100 px-2.5 py-1 text-xs font-semibold text-orange-800 hover:bg-orange-200 disabled:opacity-40 cursor-pointer"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        Zutat einfügen
                      </button>
                    </div>

                    {/* Inline Ingredient Picker with Slider & % / Unit Toggle */}
                    {pickerStepId === st.id && pickerIngObj && (
                      <div className="mb-3 rounded-xl border border-orange-300 bg-orange-50 p-3.5 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <select
                            value={pickerIngClientId}
                            onChange={(e) => handleSelectPickerIngredient(e.target.value)}
                            className="rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-sm font-semibold"
                          >
                            {ingredients.map((ing) => {
                              const rem = Math.max(
                                0,
                                Math.round(100 - (usedPercentByIng[ing.clientId] ?? 0))
                              );
                              return (
                                <option key={ing.clientId} value={ing.clientId}>
                                  {ing.ingredientName} ({formatAmount(ing.amount)} {ing.unit} · noch{" "}
                                  {rem}% übrig)
                                </option>
                              );
                            })}
                          </select>

                          <button
                            type="button"
                            onClick={togglePickerMode}
                            className="rounded-lg border border-orange-300 bg-white px-3 py-1.5 text-xs font-bold text-orange-800 hover:bg-orange-100 cursor-pointer"
                          >
                            Modus: {pickerMode === "percent" ? "Prozent (%)" : `Menge (${pickerIngObj.unit})`}{" "}
                            ⇄ Wechseln
                          </button>
                        </div>

                        <div className="flex items-center gap-3">
                          <input
                            type="range"
                            min={pickerMode === "percent" ? 5 : Math.max(0.1, pickerIngObj.amount / 20)}
                            max={pickerMode === "percent" ? 100 : pickerIngObj.amount}
                            step={pickerMode === "percent" ? 5 : Math.max(0.1, pickerIngObj.amount / 20)}
                            value={pickerValue}
                            onChange={(e) => setPickerValue(parseFloat(e.target.value))}
                            className="flex-1 accent-orange-600"
                          />
                          <div className="flex items-center gap-1">
                            <input
                              type="number"
                              min="0.01"
                              step="any"
                              value={pickerValue}
                              onChange={(e) => setPickerValue(parseFloat(e.target.value) || 0)}
                              className="w-20 rounded-lg border border-stone-300 bg-white px-2 py-1 text-sm font-bold text-right"
                            />
                            <span className="text-xs font-bold text-stone-700 w-10">
                              {pickerMode === "percent" ? "%" : pickerIngObj.unit}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center justify-between text-xs text-stone-600">
                          <span>
                            Ergibt:{" "}
                            <strong className="text-orange-900">
                              {pickerMode === "percent"
                                ? `${formatAmount((pickerIngObj.amount * pickerValue) / 100)} ${pickerIngObj.unit}`
                                : `${formatAmount(pickerValue)} ${pickerIngObj.unit} (${Math.round(
                                    (pickerValue / pickerIngObj.amount) * 100
                                  )}%)`}
                            </strong>{" "}
                            {pickerIngObj.ingredientName}
                          </span>
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => setPickerStepId(null)}
                              className="rounded-lg px-2.5 py-1 text-stone-600 hover:bg-white cursor-pointer"
                            >
                              Abbrechen
                            </button>
                            <button
                              type="button"
                              onClick={() => insertIngredientIntoStep(st.id)}
                              className="rounded-lg bg-orange-600 px-3 py-1 font-semibold text-white hover:bg-orange-700 cursor-pointer"
                            >
                              In Text einfügen
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    <textarea
                      ref={(el) => {
                        instructionRefs.current[st.id] = el;
                      }}
                      rows={3}
                      value={st.instruction}
                      onChange={(e) =>
                        setSteps((prev) =>
                          prev.map((x) =>
                            x.id === st.id ? { ...x, instruction: e.target.value } : x
                          )
                        )
                      }
                      placeholder="z. B. Rühre {{ZUTAT1}} mit {{ZUTAT2}} glatt..."
                      className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm focus:border-orange-500 focus:outline-none"
                    />

                    {/* Live rendered preview */}
                    {st.stepIngredients.length > 0 && st.instruction.includes("{{") && (
                      <div className="mt-2 rounded-xl bg-stone-50 px-3.5 py-2.5 border border-stone-200/80">
                        <span className="block text-[10px] font-bold uppercase tracking-wider text-stone-400 mb-1">
                          Vorschau
                        </span>
                        <StepTextRenderer
                          instruction={st.instruction}
                          scaleFactor={1}
                          stepIngredients={st.stepIngredients.map((si) => {
                            const base = ingredients.find(
                              (i) => i.clientId === si.recipeIngredientClientId
                            );
                            const baseAmt = base?.amount ?? 0;
                            const resolved =
                              si.allocationMode === "percent"
                                ? (baseAmt * si.allocationValue) / 100
                                : si.allocationValue;
                            return {
                              id: si.id,
                              recipe_ingredient_id: si.recipeIngredientClientId,
                              ingredient_id: base?.ingredientId ?? "",
                              ingredient_name: base?.ingredientName ?? "?",
                              unit: base?.unit ?? "",
                              base_ingredient_amount: baseAmt,
                              allocation_mode: si.allocationMode,
                              allocation_value: si.allocationValue,
                              resolved_amount: resolved,
                              placeholder_key: si.placeholderKey,
                            };
                          })}
                        />
                      </div>
                    )}
                  </div>

                  {/* Step Images */}
                  <div className="flex flex-wrap items-center gap-2.5">
                    {st.imageIds.map((imgId) => (
                      <div
                        key={imgId}
                        className="relative h-16 w-16 overflow-hidden rounded-xl border border-stone-200"
                      >
                        <img
                          src={getImageUrl(imgId, "thumb")}
                          alt="Schritt-Bild"
                          className="h-full w-full object-cover"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setSteps((prev) =>
                              prev.map((x) =>
                                x.id === st.id
                                  ? { ...x, imageIds: x.imageIds.filter((i) => i !== imgId) }
                                  : x
                              )
                            )
                          }
                          className="absolute right-0.5 top-0.5 rounded-full bg-stone-900/75 p-0.5 text-white cursor-pointer"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-dashed border-stone-300 px-3 py-2 text-xs font-semibold text-stone-600 hover:border-orange-400 hover:text-orange-700">
                      <ImagePlus className="h-4 w-4" />
                      {uploadingStepId === st.id ? "Lädt..." : "Step-Foto"}
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        disabled={uploadingStepId === st.id}
                        onChange={(e) => handleStepImageUpload(st.id, e)}
                      />
                    </label>
                  </div>
                </div>
              ))}

              <button
                type="button"
                onClick={() =>
                  setSteps((prev) => [
                    ...prev,
                    {
                      id: uid("step"),
                      groupName: "",
                      title: "",
                      instruction: "",
                      durationMinutes: "",
                      durationType: "active",
                      stepIngredients: [],
                      imageIds: [],
                    },
                  ])
                }
                className="flex w-full items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-stone-300 py-3.5 text-sm font-semibold text-stone-600 hover:border-orange-400 hover:text-orange-700 transition cursor-pointer"
              >
                <Plus className="h-4 w-4" />
                Weiteren Schritt hinzufügen
              </button>
            </div>
          )}

          {/* ==================== STEP 3: VORSCHAU ==================== */}
          {wizardStep === 3 && (
            <div className="space-y-5">
              <div className="rounded-2xl border border-stone-200 bg-stone-50 p-5 space-y-3">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h3 className="text-xl font-bold text-stone-900">
                      {title.trim() || "Kein Titel angegeben"}
                    </h3>
                    {description && <p className="text-sm text-stone-600 mt-1">{description}</p>}
                  </div>
                  {coverImageId && (
                    <img
                      src={getImageUrl(coverImageId, "thumb")}
                      alt={title}
                      className="h-20 w-24 rounded-xl object-cover shrink-0"
                    />
                  )}
                </div>
                <div className="flex flex-wrap gap-2 text-xs font-semibold text-stone-600">
                  <span className="rounded-lg bg-white px-2.5 py-1 border border-stone-200">
                    {yieldValue} {yieldUnit}
                  </span>
                  <span className="rounded-lg bg-white px-2.5 py-1 border border-stone-200">
                    {ingredients.length} Zutaten
                  </span>
                  <span className="rounded-lg bg-white px-2.5 py-1 border border-stone-200">
                    {steps.filter((s) => s.instruction.trim() || s.title.trim()).length} Schritte
                  </span>
                  <span className="rounded-lg bg-white px-2.5 py-1 border border-stone-200">
                    Zeit:{" "}
                    {timeMode === "auto"
                      ? `${autoTotalTime} Min. (Auto)`
                      : totalTimeMinutes
                        ? `${totalTimeMinutes} Min.`
                        : "–"}
                  </span>
                </div>
              </div>
              <p className="text-sm text-stone-600">
                Alles bereit? Du kannst das Rezept jetzt veröffentlichen oder als Entwurf speichern,
                um später weiterzuarbeiten.
              </p>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-stone-200 bg-stone-50/80 px-5 py-4 sm:px-6">
          <button
            type="button"
            disabled={saveMutation.isPending}
            onClick={() => handleSave("draft")}
            className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-4 py-2 text-sm font-semibold text-stone-700 hover:bg-stone-100 cursor-pointer"
          >
            <Save className="h-4 w-4" />
            Als Entwurf speichern
          </button>

          <div className="flex items-center gap-2">
            {wizardStep > 0 && (
              <button
                type="button"
                onClick={() => setWizardStep((s) => s - 1)}
                className="inline-flex items-center gap-1 rounded-xl border border-stone-300 bg-white px-4 py-2 text-sm font-semibold text-stone-700 hover:bg-stone-100 cursor-pointer"
              >
                <ChevronLeft className="h-4 w-4" />
                Zurück
              </button>
            )}

            {wizardStep < 3 ? (
              <button
                type="button"
                onClick={() => setWizardStep((s) => s + 1)}
                className="inline-flex items-center gap-1 rounded-xl bg-stone-900 px-5 py-2 text-sm font-semibold text-white hover:bg-stone-800 cursor-pointer"
              >
                Weiter
                <ChevronRight className="h-4 w-4" />
              </button>
            ) : (
              <button
                type="button"
                disabled={saveMutation.isPending}
                onClick={() => handleSave("published")}
                className="inline-flex items-center gap-1.5 rounded-xl bg-orange-600 px-5 py-2 text-sm font-bold text-white shadow-sm hover:bg-orange-700 disabled:opacity-50 cursor-pointer"
              >
                <Check className="h-4 w-4" />
                {saveMutation.isPending ? "Speichert..." : "Rezept veröffentlichen"}
              </button>
            )}
          </div>
        </div>
      </div>

      <datalist id="recipe-group-suggestions">
        {groupSuggestions.map((g) => (
          <option key={g} value={g} />
        ))}
      </datalist>

      <NewIngredientModal
        open={newIngWizardOpen}
        initialName={newIngInitialName}
        onClose={() => {
          setNewIngWizardOpen(false);
          setPendingIngAdd(null);
        }}
        onCreated={handleWizardIngredientCreated}
      />
    </div>
  );
}
