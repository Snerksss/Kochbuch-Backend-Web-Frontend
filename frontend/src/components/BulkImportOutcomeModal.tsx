import { Link } from "react-router-dom";
import {
  AlertCircle,
  CheckCircle2,
  CopyPlus,
  ExternalLink,
  FolderArchive,
  Loader2,
  Plus,
  X,
} from "lucide-react";
import type { CookbookImportResult } from "../types";

interface BulkImportOutcomeModalProps {
  open: boolean;
  fileName: string;
  result: CookbookImportResult | null;
  forcingIndices: number[];
  onForceImport: (indices: number[]) => void;
  onClose: () => void;
}

export function BulkImportOutcomeModal({
  open,
  fileName,
  result,
  forcingIndices,
  onForceImport,
  onClose,
}: BulkImportOutcomeModalProps) {
  if (!open || !result) return null;

  const isForcingAny = forcingIndices.length > 0;
  const remainingIndices = result.skipped_duplicates.map((d) => d.index);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/60 p-4 backdrop-blur-sm"
      onClick={() => !isForcingAny && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        className="relative flex w-full max-w-2xl flex-col overflow-hidden rounded-3xl bg-white dark:bg-stone-900 shadow-2xl border border-stone-200 dark:border-stone-800 max-h-[90vh]"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-stone-200 dark:border-stone-800 px-6 py-4">
          <div className="flex items-start gap-3 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-orange-100 dark:bg-orange-950 text-orange-600 dark:text-orange-400">
              <FolderArchive className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-lg font-bold text-stone-900 dark:text-stone-100">
                Bulk-Import Ergebnis
              </h3>
              <p className="text-xs text-stone-500 truncate">{fileName}</p>
            </div>
          </div>
          <button
            type="button"
            disabled={isForcingAny}
            onClick={onClose}
            className="rounded-full p-1.5 text-stone-400 hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer disabled:opacity-40"
            aria-label="Schließen"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Summary Stats */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-3 text-center">
              <span className="block text-xl font-extrabold text-emerald-800">
                {result.imported_recipes}
              </span>
              <span className="block text-[11px] font-semibold text-emerald-700">
                Neu hinzugefügt
              </span>
            </div>
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3 text-center">
              <span className="block text-xl font-extrabold text-amber-800">
                {result.skipped_duplicates.length}
              </span>
              <span className="block text-[11px] font-semibold text-amber-700">
                Duplikate übersprungen
              </span>
            </div>
            <div className="rounded-2xl border border-stone-200 bg-stone-50 p-3 text-center">
              <span className="block text-xl font-extrabold text-stone-900">
                {result.imported_images}
              </span>
              <span className="block text-[11px] font-semibold text-stone-500">Bilder</span>
            </div>
            <div className="rounded-2xl border border-stone-200 bg-stone-50 p-3 text-center">
              <span className="block text-xl font-extrabold text-stone-900">
                {result.created_ingredients}
              </span>
              <span className="block text-[11px] font-semibold text-stone-500">
                Neue Zutaten
              </span>
            </div>
          </div>

          {/* Added Recipes */}
          <div className="space-y-2.5">
            <h4 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-emerald-700">
              <CheckCircle2 className="h-4 w-4" />
              Neu hinzugefügt ({result.added_recipes.length})
            </h4>
            {result.added_recipes.length === 0 ? (
              <p className="rounded-2xl border border-stone-200 bg-stone-50/70 px-4 py-3 text-xs text-stone-500">
                Es wurden keine neuen Rezepte importiert.
              </p>
            ) : (
              <ul className="divide-y divide-stone-100 rounded-2xl border border-stone-200 bg-white">
                {result.added_recipes.map((item) => (
                  <li
                    key={`${item.index}-${item.recipe_id}`}
                    className="flex items-center justify-between gap-3 px-4 py-2.5"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-sm font-semibold text-stone-900 truncate">
                        {item.title}
                      </span>
                      {item.status === "draft" && (
                        <span className="rounded-full bg-stone-100 border border-stone-200 px-2 py-0.5 text-[10px] font-bold text-stone-600 shrink-0">
                          Entwurf
                        </span>
                      )}
                    </div>
                    <Link
                      to={`/recipes/${item.recipe_id}`}
                      onClick={onClose}
                      className="inline-flex items-center gap-1 text-xs font-bold text-orange-700 hover:underline shrink-0"
                    >
                      Öffnen
                      <ExternalLink className="h-3.5 w-3.5" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Skipped Duplicates */}
          {result.skipped_duplicates.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-amber-700">
                  <AlertCircle className="h-4 w-4" />
                  Nicht hinzugefügt – 1:1 bereits vorhanden ({result.skipped_duplicates.length})
                </h4>

                {result.skipped_duplicates.length > 1 && (
                  <button
                    type="button"
                    disabled={isForcingAny}
                    onClick={() => onForceImport(remainingIndices)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-800 hover:bg-amber-100 disabled:opacity-50 cursor-pointer"
                  >
                    {isForcingAny ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <CopyPlus className="h-3.5 w-3.5" />
                    )}
                    Alle trotzdem hinzufügen
                  </button>
                )}
              </div>
              <p className="text-xs text-stone-500">
                Diese Rezepte stimmen inhaltlich (Titel, Zutaten, Schritte, Zeiten & Labels;
                ohne Bilder) exakt mit bereits vorhandenen Rezepten überein. Du kannst einzelne
                Einträge trotzdem als Kopie hinzufügen.
              </p>

              <ul className="divide-y divide-stone-100 rounded-2xl border border-amber-200 bg-amber-50/40">
                {result.skipped_duplicates.map((dup) => {
                  const loadingThis = forcingIndices.includes(dup.index);
                  return (
                    <li
                      key={dup.index}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-stone-900 truncate">
                            {dup.title}
                          </span>
                          <span className="text-[11px] text-stone-500">
                            ({dup.ingredient_count} Zutaten · {dup.step_count} Schritte)
                          </span>
                        </div>
                        <Link
                          to={`/recipes/${dup.existing_recipe_id}`}
                          onClick={onClose}
                          className="inline-flex items-center gap-1 text-xs font-medium text-orange-700 hover:underline mt-0.5"
                        >
                          Vorhandenes Rezept „{dup.existing_recipe_title}“ ansehen
                          <ExternalLink className="h-3 w-3" />
                        </Link>
                      </div>

                      <button
                        type="button"
                        disabled={isForcingAny}
                        onClick={() => onForceImport([dup.index])}
                        className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-stone-900 px-3.5 py-2 text-xs font-bold text-white hover:bg-stone-800 disabled:opacity-50 cursor-pointer shrink-0"
                      >
                        {loadingThis ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Plus className="h-3.5 w-3.5" />
                        )}
                        Trotzdem hinzufügen
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end border-t border-stone-200 dark:border-stone-800 bg-stone-50/80 px-6 py-3.5">
          <button
            type="button"
            disabled={isForcingAny}
            onClick={onClose}
            className="rounded-xl bg-orange-600 px-5 py-2 text-sm font-bold text-white hover:bg-orange-700 disabled:opacity-50 cursor-pointer"
          >
            Fertig
          </button>
        </div>
      </div>
    </div>
  );
}
