import React, { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Globe, Home, Loader2, Sparkles, X } from "lucide-react";
import { api } from "../api/client";
import type { Ingredient } from "../types";

interface NewIngredientModalProps {
  open: boolean;
  initialName: string;
  onClose: () => void;
  onCreated: (ingredient: Ingredient) => void;
}

export function NewIngredientModal({
  open,
  initialName,
  onClose,
  onCreated,
}: NewIngredientModalProps) {
  const queryClient = useQueryClient();

  const [name, setName] = useState(initialName);
  const [category, setCategory] = useState("produce");
  const [isPantryStaple, setIsPantryStaple] = useState(false);
  const [scope, setScope] = useState<"household" | "global">("household");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setName(initialName);
      setCategory("produce");
      setIsPantryStaple(false);
      setScope("household");
      setError(null);
    }
  }, [open, initialName]);

  const { data: categories = [] } = useQuery({
    queryKey: ["catalog", "ingredient-categories"],
    queryFn: api.listIngredientCategories,
    enabled: open,
    staleTime: 60 * 60 * 1000,
  });

  const createMutation = useMutation({
    mutationFn: () =>
      api.createIngredient({
        name: name.trim(),
        category,
        is_pantry_staple: isPantryStaple,
        scope,
      }),
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: ["catalog", "ingredients"] });
      onCreated(created);
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : "Zutat konnte nicht angelegt werden");
    },
  });

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError("Bitte gib einen Namen für die Zutat ein.");
      return;
    }
    setError(null);
    createMutation.mutate();
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-stone-950/65 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-lg rounded-3xl bg-white dark:bg-stone-900 p-6 shadow-2xl border border-stone-200 dark:border-stone-800 space-y-5 max-h-[90vh] overflow-y-auto"
      >
        <button
          type="button"
          onClick={onClose}
          className="absolute right-4 top-4 rounded-full p-1.5 text-stone-400 hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer"
          aria-label="Schließen"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-orange-100 dark:bg-orange-950 text-orange-600 dark:text-orange-400">
            <Sparkles className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-lg font-bold text-stone-900 dark:text-stone-100">
              Neue Zutat anlegen
            </h3>
            <p className="text-xs text-stone-500 mt-0.5">
              Diese Zutat gibt es noch nicht im Katalog. Ordne ihr eine Supermarkt-Kategorie zu und
              wähle, ob sie für alle oder nur für euer Kochbuch sichtbar sein soll.
            </p>
          </div>
        </div>

        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-bold uppercase tracking-wide text-stone-500 mb-1">
              Name der Zutat
            </label>
            <input
              type="text"
              required
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="z. B. Dinkelmehl Type 630"
              className="w-full rounded-xl border border-stone-300 px-3.5 py-2 text-sm focus:border-orange-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-bold uppercase tracking-wide text-stone-500 mb-1.5">
              Einkaufs-Kategorie
            </label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm font-medium focus:border-orange-500 focus:outline-none"
            >
              {categories.length > 0 ? (
                categories.map((cat) => (
                  <option key={cat.key} value={cat.key}>
                    {cat.label}
                  </option>
                ))
              ) : (
                <option value="other">Sonstiges</option>
              )}
            </select>
          </div>

          <label className="flex items-start gap-2.5 rounded-2xl border border-stone-200 bg-stone-50/70 p-3 cursor-pointer">
            <input
              type="checkbox"
              checked={isPantryStaple}
              onChange={(e) => setIsPantryStaple(e.target.checked)}
              className="mt-0.5 rounded accent-orange-600"
            />
            <div>
              <span className="block text-xs font-bold text-stone-800">
                Basis-Vorrat (Pantry Staple)
              </span>
              <span className="block text-[11px] text-stone-500">
                Wird beim Whitelist-Filter optional ignoriert und beim Übertragen in die
                Einkaufsliste standardmäßig übersprungen (z. B. Gewürze, Öl, Wasser).
              </span>
            </div>
          </label>

          <div>
            <span className="block text-xs font-bold uppercase tracking-wide text-stone-500 mb-1.5">
              Sichtbarkeit
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setScope("household")}
                className={`flex items-start gap-2.5 rounded-2xl border p-3 text-left transition cursor-pointer ${
                  scope === "household"
                    ? "border-orange-400 bg-orange-50 text-orange-900"
                    : "border-stone-200 bg-white text-stone-700 hover:bg-stone-50"
                }`}
              >
                <Home className="h-4 w-4 shrink-0 mt-0.5 text-orange-600" />
                <div>
                  <span className="block text-xs font-bold">Privat im Haushalt</span>
                  <span className="block text-[11px] opacity-80">
                    Nur in diesem Kochbuch sichtbar.
                  </span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setScope("global")}
                className={`flex items-start gap-2.5 rounded-2xl border p-3 text-left transition cursor-pointer ${
                  scope === "global"
                    ? "border-orange-400 bg-orange-50 text-orange-900"
                    : "border-stone-200 bg-white text-stone-700 hover:bg-stone-50"
                }`}
              >
                <Globe className="h-4 w-4 shrink-0 mt-0.5 text-orange-600" />
                <div>
                  <span className="block text-xs font-bold">Für alle freigeben</span>
                  <span className="block text-[11px] opacity-80">
                    Steht allen Nutzer:innen global zur Verfügung.
                  </span>
                </div>
              </button>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-stone-100">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-stone-200 bg-white px-4 py-2 text-sm font-semibold text-stone-700 hover:bg-stone-100 cursor-pointer"
            >
              Abbrechen
            </button>
            <button
              type="submit"
              disabled={createMutation.isPending}
              className="inline-flex items-center gap-1.5 rounded-xl bg-orange-600 px-4 py-2 text-sm font-bold text-white hover:bg-orange-700 disabled:opacity-50 cursor-pointer"
            >
              {createMutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              Zutat anlegen & übernehmen
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
