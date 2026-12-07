import React, { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  CheckCheck,
  Loader2,
  Pencil,
  Plus,
  ShoppingCart,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { api } from "../api/client";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Layout } from "../components/Layout";
import { NewIngredientModal } from "../components/NewIngredientModal";
import { useAuth } from "../context/AuthContext";
import type { Ingredient, ShoppingListItem, ShoppingListResponse } from "../types";
import { formatAmount } from "../utils/format";

export function ShoppingListPage() {
  const { activeHousehold } = useAuth();
  const queryClient = useQueryClient();

  const [itemSearch, setItemSearch] = useState("");
  const [selectedIng, setSelectedIng] = useState<Ingredient | null>(null);
  const [amount, setAmount] = useState("");
  const [unit, setUnit] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [clearAllConfirmOpen, setClearAllConfirmOpen] = useState(false);

  const [newIngModalOpen, setNewIngModalOpen] = useState(false);
  const [pendingAddAfterWizard, setPendingAddAfterWizard] = useState(false);

  // Inline edit state
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editAmount, setEditAmount] = useState("");
  const [editUnit, setEditUnit] = useState("");
  const [editNote, setEditNote] = useState("");

  const listQueryKey = ["shopping-list", activeHousehold?.id] as const;

  const { data: listData, isLoading } = useQuery({
    queryKey: listQueryKey,
    queryFn: api.getShoppingList,
    enabled: Boolean(activeHousehold?.id),
    refetchInterval: 10_000,
    refetchIntervalInBackground: false,
  });

  const { data: catalogIngredients = [] } = useQuery({
    queryKey: ["catalog", "ingredients", itemSearch],
    queryFn: () => api.listIngredients(itemSearch || undefined),
    enabled: Boolean(activeHousehold?.id) && itemSearch.trim().length > 0 && !selectedIng,
  });

  const addMutation = useMutation({
    mutationFn: api.addShoppingItem,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["shopping-list"] });
      setItemSearch("");
      setSelectedIng(null);
      setAmount("");
      setUnit("");
      setNote("");
      setError(null);
    },
    onError: (err) => setError(err instanceof Error ? err.message : "Konnte nicht hinzugefügt werden"),
  });

  const toggleMutation = useMutation({
    mutationFn: ({ id, is_checked }: { id: string; is_checked: boolean }) =>
      api.updateShoppingItem(id, { is_checked }),
    onMutate: async ({ id, is_checked }) => {
      await queryClient.cancelQueries({ queryKey: listQueryKey });
      const previous = queryClient.getQueryData<ShoppingListResponse>(listQueryKey);
      if (previous) {
        const nextItems = previous.items.map((item) =>
          item.id === id ? { ...item, is_checked } : item
        );
        const checkedCount = nextItems.filter((i) => i.is_checked).length;
        queryClient.setQueryData<ShoppingListResponse>(listQueryKey, {
          items: nextItems,
          checked_count: checkedCount,
          unchecked_count: nextItems.length - checkedCount,
        });
      }
      return { previous };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous) {
        queryClient.setQueryData(listQueryKey, ctx.previous);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["shopping-list"] });
    },
  });

  const updateItemMutation = useMutation({
    mutationFn: ({
      id,
      body,
    }: {
      id: string;
      body: { custom_name?: string; amount?: number; unit?: string; note?: string };
    }) => api.updateShoppingItem(id, body),
    onSuccess: () => {
      setEditingItemId(null);
      queryClient.invalidateQueries({ queryKey: ["shopping-list"] });
    },
    onError: (err) =>
      setError(err instanceof Error ? err.message : "Eintrag konnte nicht aktualisiert werden"),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deleteShoppingItem(id),
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: listQueryKey });
      const previous = queryClient.getQueryData<ShoppingListResponse>(listQueryKey);
      if (previous) {
        const nextItems = previous.items.filter((item) => item.id !== id);
        const checkedCount = nextItems.filter((i) => i.is_checked).length;
        queryClient.setQueryData<ShoppingListResponse>(listQueryKey, {
          items: nextItems,
          checked_count: checkedCount,
          unchecked_count: nextItems.length - checkedCount,
        });
      }
      return { previous };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous) {
        queryClient.setQueryData(listQueryKey, ctx.previous);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["shopping-list"] });
    },
  });

  const startEditItem = (item: ShoppingListItem) => {
    setEditingItemId(item.id);
    setEditName(item.display_name);
    setEditAmount(item.amount != null ? String(item.amount) : "");
    setEditUnit(item.unit ?? "");
    setEditNote(item.note ?? "");
    setError(null);
  };

  const saveEditItem = (item: ShoppingListItem) => {
    const body: { custom_name?: string; amount?: number; unit?: string; note?: string } = {
      unit: editUnit.trim(),
      note: editNote.trim(),
    };
    if (item.ingredient_id == null && editName.trim()) {
      body.custom_name = editName.trim();
    }
    if (editAmount.trim()) {
      const parsed = parseFloat(editAmount.trim().replace(",", "."));
      if (!Number.isFinite(parsed) || parsed <= 0) {
        setError("Bitte eine gültige Menge > 0 eingeben.");
        return;
      }
      body.amount = parsed;
    }
    updateItemMutation.mutate({ id: item.id, body });
  };

  const clearCheckedMutation = useMutation({
    mutationFn: api.clearCheckedShoppingItems,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["shopping-list"] });
    },
  });

  const clearAllMutation = useMutation({
    mutationFn: api.clearShoppingList,
    onSuccess: () => {
      setClearAllConfirmOpen(false);
      queryClient.invalidateQueries({ queryKey: ["shopping-list"] });
    },
  });

  const parseAmount = (): number | null => {
    const trimmed = amount.trim();
    if (!trimmed) return null;
    const n = parseFloat(trimmed.replace(",", "."));
    return Number.isFinite(n) && n > 0 ? n : null;
  };

  const handleQuickAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = itemSearch.trim();
    if (!selectedIng && !trimmedName) {
      setError("Bitte eine Zutat oder einen Artikel eingeben.");
      return;
    }

    const parsedAmt = parseAmount();
    if (amount.trim() && parsedAmt == null) {
      setError("Bitte eine gültige Menge > 0 eingeben.");
      return;
    }

    if (selectedIng) {
      addMutation.mutate({
        ingredient_id: selectedIng.id,
        amount: parsedAmt,
        unit: unit.trim() || null,
        note: note.trim() || null,
        merge_existing: true,
      });
      return;
    }

    const exact = catalogIngredients.find(
      (c) => c.name.toLowerCase() === trimmedName.toLowerCase()
    );
    if (exact) {
      addMutation.mutate({
        ingredient_id: exact.id,
        amount: parsedAmt,
        unit: unit.trim() || null,
        note: note.trim() || null,
        merge_existing: true,
      });
      return;
    }

    // Add as custom free-text article directly if user submits form
    addMutation.mutate({
      custom_name: trimmedName,
      category: "other",
      amount: parsedAmt,
      unit: unit.trim() || null,
      note: note.trim() || null,
      merge_existing: true,
    });
  };

  const groupedUnchecked = useMemo(() => {
    const items = (listData?.items ?? []).filter((i) => !i.is_checked);
    const groups: { category: string; label: string; items: ShoppingListItem[] }[] = [];
    for (const item of items) {
      const last = groups[groups.length - 1];
      if (last && last.category === item.category) {
        last.items.push(item);
      } else {
        groups.push({ category: item.category, label: item.category_label, items: [item] });
      }
    }
    return groups;
  }, [listData]);

  const checkedItems = useMemo(
    () => (listData?.items ?? []).filter((i) => i.is_checked),
    [listData]
  );

  if (!activeHousehold) {
    return (
      <Layout>
        <div className="mx-auto max-w-xl rounded-3xl bg-white border border-stone-200 p-8 text-center space-y-3">
          <ShoppingCart className="h-10 w-10 text-stone-400 mx-auto" />
          <h1 className="text-xl font-bold text-stone-900">Kein aktives Kochbuch</h1>
          <p className="text-sm text-stone-500">
            Erstelle ein Kochbuch oder stelle eines aus dem Papierkorb wieder her, um die
            Einkaufsliste zu nutzen.
          </p>
          <Link
            to="/household"
            className="inline-flex items-center rounded-xl bg-orange-600 px-4 py-2 text-sm font-bold text-white hover:bg-orange-700"
          >
            Zu Haushalt & Kochbuch
          </Link>
        </div>
      </Layout>
    );
  }

  return (
    <Layout>
      <div className="mx-auto max-w-4xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-extrabold text-stone-900 flex items-center gap-2">
              <ShoppingCart className="h-6 w-6 text-orange-600" />
              Einkaufsliste
            </h1>
            <p className="text-sm text-stone-500 mt-0.5">
              Gemeinsame Liste für „{activeHousehold.name}“ – automatisch nach Supermarkt-Abteilung
              sortiert.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {checkedItems.length > 0 && (
              <button
                type="button"
                disabled={clearCheckedMutation.isPending}
                onClick={() => clearCheckedMutation.mutate()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3.5 py-2 text-xs font-semibold text-stone-700 hover:bg-stone-100 cursor-pointer"
              >
                <CheckCheck className="h-4 w-4 text-emerald-600" />
                Erledigte entfernen ({checkedItems.length})
              </button>
            )}
            {(listData?.items.length ?? 0) > 0 && (
              <button
                type="button"
                onClick={() => setClearAllConfirmOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 cursor-pointer"
              >
                <Trash2 className="h-4 w-4" />
                Liste leeren
              </button>
            )}
          </div>
        </div>

        {/* Add item card */}
        <form
          onSubmit={handleQuickAdd}
          className="rounded-3xl bg-white border border-stone-200 p-5 shadow-xs space-y-3"
        >
          <h2 className="text-sm font-bold text-stone-800">Artikel oder Zutat hinzufügen</h2>
          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-medium text-rose-700">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
            <div className="sm:col-span-5 relative">
              <input
                type="text"
                value={selectedIng ? selectedIng.name : itemSearch}
                onChange={(e) => {
                  setSelectedIng(null);
                  setItemSearch(e.target.value);
                }}
                placeholder="Zutat suchen oder Artikel (z. B. Küchenrolle)..."
                className="w-full rounded-xl border border-stone-300 px-3.5 py-2 text-sm focus:border-orange-500 focus:outline-none"
              />

              {itemSearch.trim() && !selectedIng && (
                <div className="absolute left-0 right-0 top-full z-20 mt-1 max-h-56 overflow-y-auto rounded-xl border border-stone-200 bg-white shadow-lg">
                  {catalogIngredients.slice(0, 8).map((ing) => (
                    <button
                      key={ing.id}
                      type="button"
                      onClick={() => {
                        setSelectedIng(ing);
                        setItemSearch(ing.name);
                      }}
                      className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-orange-50 cursor-pointer"
                    >
                      <span>{ing.name}</span>
                      <span className="text-[11px] text-stone-400">
                        {ing.is_global ? "Katalog" : "Privat"}
                      </span>
                    </button>
                  ))}
                  {!catalogIngredients.some(
                    (c) => c.name.toLowerCase() === itemSearch.trim().toLowerCase()
                  ) && (
                    <button
                      type="button"
                      onClick={() => {
                        setPendingAddAfterWizard(true);
                        setNewIngModalOpen(true);
                      }}
                      className="flex w-full items-center gap-1.5 border-t border-stone-100 px-3 py-2 text-left text-xs font-semibold text-orange-700 hover:bg-orange-50 cursor-pointer"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      „{itemSearch.trim()}“ als neue Zutat mit Kategorie anlegen…
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="sm:col-span-2">
              <input
                type="number"
                min="0.01"
                step="any"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="Menge"
                className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm"
              />
            </div>

            <div className="sm:col-span-2">
              <input
                type="text"
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
                placeholder="Einheit (g, Stück)"
                className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm"
              />
            </div>

            <div className="sm:col-span-3 flex gap-2">
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Notiz..."
                className="flex-1 min-w-0 rounded-xl border border-stone-300 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                disabled={addMutation.isPending}
                className="inline-flex items-center gap-1 rounded-xl bg-orange-600 px-4 py-2 text-sm font-bold text-white hover:bg-orange-700 disabled:opacity-50 cursor-pointer shrink-0"
              >
                {addMutation.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Plus className="h-4 w-4" />
                )}
                Hinzu
              </button>
            </div>
          </div>
        </form>

        {/* Shopping List Content */}
        {isLoading ? (
          <div className="space-y-3 animate-pulse">
            <div className="h-24 rounded-3xl bg-stone-200" />
            <div className="h-24 rounded-3xl bg-stone-200" />
          </div>
        ) : (listData?.items.length ?? 0) === 0 ? (
          <div className="rounded-3xl border-2 border-dashed border-stone-300 bg-white/60 py-14 px-4 text-center space-y-2">
            <ShoppingCart className="h-10 w-10 text-stone-400 mx-auto" />
            <h3 className="text-base font-bold text-stone-800">Die Einkaufsliste ist leer</h3>
            <p className="text-xs text-stone-500 max-w-md mx-auto">
              Füge oben einzelne Artikel hinzu oder öffne ein Rezept und klicke auf „Auf die
              Einkaufsliste“.
            </p>
          </div>
        ) : (
          <div className="space-y-5">
            {groupedUnchecked.map((group) => (
              <div
                key={group.category}
                className="rounded-3xl bg-white border border-stone-200 p-5 shadow-xs space-y-3"
              >
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-orange-700">
                    {group.label}
                  </h2>
                  <span className="text-xs font-semibold text-stone-400">
                    {group.items.length}
                  </span>
                </div>
                <ul className="divide-y divide-stone-100">
                  {group.items.map((item) => {
                    const isEditing = editingItemId === item.id;
                    if (isEditing) {
                      return (
                        <li key={item.id} className="py-3 first:pt-0 last:pb-0 space-y-2">
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                            {item.ingredient_id == null ? (
                              <input
                                type="text"
                                value={editName}
                                onChange={(e) => setEditName(e.target.value)}
                                placeholder="Artikelname"
                                className="sm:col-span-4 rounded-lg border border-stone-300 px-2.5 py-1.5 text-sm focus:border-orange-500 focus:outline-none"
                              />
                            ) : (
                              <div className="sm:col-span-4 flex items-center text-sm font-semibold text-stone-900">
                                {item.display_name}
                              </div>
                            )}
                            <input
                              type="text"
                              inputMode="decimal"
                              value={editAmount}
                              onChange={(e) => setEditAmount(e.target.value)}
                              placeholder="Menge"
                              className="sm:col-span-2 rounded-lg border border-stone-300 px-2.5 py-1.5 text-sm focus:border-orange-500 focus:outline-none"
                            />
                            <input
                              type="text"
                              value={editUnit}
                              onChange={(e) => setEditUnit(e.target.value)}
                              placeholder="Einheit"
                              className="sm:col-span-2 rounded-lg border border-stone-300 px-2.5 py-1.5 text-sm focus:border-orange-500 focus:outline-none"
                            />
                            <input
                              type="text"
                              value={editNote}
                              onChange={(e) => setEditNote(e.target.value)}
                              placeholder="Notiz"
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  saveEditItem(item);
                                }
                                if (e.key === "Escape") setEditingItemId(null);
                              }}
                              className="sm:col-span-4 rounded-lg border border-stone-300 px-2.5 py-1.5 text-sm focus:border-orange-500 focus:outline-none"
                            />
                          </div>
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingItemId(null)}
                              className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2.5 py-1 text-xs font-semibold text-stone-600 hover:bg-stone-100 cursor-pointer"
                            >
                              <X className="h-3.5 w-3.5" />
                              Abbrechen
                            </button>
                            <button
                              type="button"
                              disabled={updateItemMutation.isPending}
                              onClick={() => saveEditItem(item)}
                              className="inline-flex items-center gap-1 rounded-lg bg-orange-600 px-3 py-1 text-xs font-semibold text-white hover:bg-orange-700 disabled:opacity-50 cursor-pointer"
                            >
                              <Check className="h-3.5 w-3.5" />
                              Speichern
                            </button>
                          </div>
                        </li>
                      );
                    }
                    return (
                      <li
                        key={item.id}
                        className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            toggleMutation.mutate({ id: item.id, is_checked: !item.is_checked })
                          }
                          className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer group"
                        >
                          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md border-2 border-stone-300 group-hover:border-orange-500 transition" />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-baseline gap-2">
                              {item.amount != null && (
                                <span className="text-sm font-bold text-orange-700">
                                  {formatAmount(item.amount)} {item.unit ?? ""}
                                </span>
                              )}
                              <span className="text-sm font-semibold text-stone-900">
                                {item.display_name}
                              </span>
                              {item.note && (
                                <span className="text-xs text-stone-500">({item.note})</span>
                              )}
                            </div>
                            {item.source_recipe_title && (
                              <span className="block text-[11px] text-stone-400 truncate">
                                aus: {item.source_recipe_title}
                              </span>
                            )}
                          </div>
                        </button>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => startEditItem(item)}
                            className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700 cursor-pointer"
                            title="Eintrag bearbeiten"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteMutation.mutate(item.id)}
                            className="rounded-lg p-1.5 text-stone-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                            title="Eintrag entfernen"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}

            {checkedItems.length > 0 && (
              <div className="rounded-3xl bg-white/70 border border-stone-200 p-5 space-y-3">
                <h2 className="text-xs font-bold uppercase tracking-wider text-stone-500">
                  Erledigt ({checkedItems.length})
                </h2>
                <ul className="divide-y divide-stone-100">
                  {checkedItems.map((item) => (
                    <li
                      key={item.id}
                      className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0 opacity-65"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          toggleMutation.mutate({ id: item.id, is_checked: false })
                        }
                        className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-emerald-600 text-white">
                          <Check className="h-3.5 w-3.5" />
                        </span>
                        <span className="text-sm font-medium text-stone-600 line-through truncate">
                          {item.amount != null ? `${formatAmount(item.amount)} ${item.unit ?? ""} ` : ""}
                          {item.display_name}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteMutation.mutate(item.id)}
                        className="rounded-lg p-1.5 text-stone-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer shrink-0"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>

      <NewIngredientModal
        open={newIngModalOpen}
        initialName={itemSearch.trim()}
        onClose={() => {
          setNewIngModalOpen(false);
          setPendingAddAfterWizard(false);
        }}
        onCreated={(created) => {
          setNewIngModalOpen(false);
          if (pendingAddAfterWizard) {
            setPendingAddAfterWizard(false);
            addMutation.mutate({
              ingredient_id: created.id,
              amount: parseAmount(),
              unit: unit.trim() || null,
              note: note.trim() || null,
              merge_existing: true,
            });
          } else {
            setSelectedIng(created);
            setItemSearch(created.name);
          }
        }}
      />

      <ConfirmDialog
        open={clearAllConfirmOpen}
        title="Einkaufsliste komplett leeren?"
        description="Alle offenen und erledigten Einträge auf der Einkaufsliste werden unwiderruflich entfernt."
        confirmLabel="Alles leeren"
        cancelLabel="Abbrechen"
        variant="danger"
        loading={clearAllMutation.isPending}
        onConfirm={() => clearAllMutation.mutate()}
        onCancel={() => setClearAllConfirmOpen(false)}
      />
    </Layout>
  );
}
