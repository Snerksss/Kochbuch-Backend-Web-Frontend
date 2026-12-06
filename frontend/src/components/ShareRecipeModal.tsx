import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Link2, Loader2, Share2, ShieldOff, Trash2, X } from "lucide-react";
import { api } from "../api/client";
import type { RecipeShareLink, ShareDurationPreset } from "../types";
import { formatDateTime } from "../utils/format";

interface ShareRecipeModalProps {
  open: boolean;
  recipeId: string;
  recipeTitle: string;
  onClose: () => void;
}

const PRESETS: { value: ShareDurationPreset; label: string }[] = [
  { value: "24h", label: "24 Stunden" },
  { value: "7d", label: "7 Tage" },
  { value: "30d", label: "30 Tage" },
  { value: "never", label: "Bis zur Deaktivierung" },
  { value: "custom", label: "Benutzerdefiniert" },
];

export function ShareRecipeModal({
  open,
  recipeId,
  recipeTitle,
  onClose,
}: ShareRecipeModalProps) {
  const queryClient = useQueryClient();

  const [preset, setPreset] = useState<ShareDurationPreset>("7d");
  const [customDate, setCustomDate] = useState("");
  const [label, setLabel] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { data: links = [], isLoading } = useQuery({
    queryKey: ["recipe-shares", recipeId],
    queryFn: () => api.listShareLinks(recipeId),
    enabled: open,
  });

  const createMutation = useMutation({
    mutationFn: () =>
      api.createShareLink(recipeId, {
        duration_preset: preset,
        expires_at: preset === "custom" && customDate ? new Date(customDate).toISOString() : null,
        label: label.trim() || null,
      }),
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: ["recipe-shares", recipeId] });
      setLabel("");
      setError(null);
      copyShareUrl(created);
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : "Freigabe-Link konnte nicht erstellt werden");
    },
  });

  const revokeMutation = useMutation({
    mutationFn: (shareId: string) => api.revokeShareLink(recipeId, shareId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["recipe-shares", recipeId] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (shareId: string) => api.deleteShareLink(recipeId, shareId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["recipe-shares", recipeId] });
    },
  });

  if (!open) return null;

  const getFullUrl = (link: RecipeShareLink) =>
    `${window.location.origin}/share/${link.token}`;

  const copyShareUrl = async (link: RecipeShareLink) => {
    try {
      await navigator.clipboard.writeText(getFullUrl(link));
      setCopiedId(link.id);
      window.setTimeout(() => setCopiedId((prev) => (prev === link.id ? null : prev)), 2000);
    } catch {
      // ignore clipboard errors in restricted environments
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/60 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-2xl rounded-3xl bg-white dark:bg-stone-900 p-6 shadow-2xl border border-stone-200 dark:border-stone-800 space-y-5 max-h-[90vh] overflow-y-auto"
      >
        <button
          type="button"
          onClick={onClose}
          className="absolute right-4 top-4 rounded-full p-1.5 text-stone-400 hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer"
          aria-label="Schließen"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="flex items-start gap-3 pr-8">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-orange-100 dark:bg-orange-950 text-orange-600 dark:text-orange-400">
            <Share2 className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-lg font-bold text-stone-900 dark:text-stone-100">
              Rezept öffentlich teilen (Read-Only)
            </h3>
            <p className="text-xs text-stone-500 mt-0.5">
              Erstelle einen kryptografisch langen Freigabe-Link für „{recipeTitle}“. Empfänger:innen
              können das Rezept ohne Login ansehen, skalieren und nachkochen – Notizen bleiben
              privat.
            </p>
          </div>
        </div>

        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
            {error}
          </div>
        )}

        {/* Create new link */}
        <div className="rounded-2xl border border-stone-200 bg-stone-50/70 p-4 space-y-3">
          <span className="block text-xs font-bold uppercase tracking-wide text-stone-600">
            Gültigkeitsdauer wählen
          </span>
          <div className="flex flex-wrap gap-1.5">
            {PRESETS.map((p) => (
              <button
                key={p.value}
                type="button"
                onClick={() => setPreset(p.value)}
                className={`rounded-xl px-3 py-1.5 text-xs font-semibold border transition cursor-pointer ${
                  preset === p.value
                    ? "bg-orange-600 text-white border-orange-600"
                    : "bg-white text-stone-700 border-stone-200 hover:bg-stone-100"
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {preset === "custom" && (
            <div>
              <label className="block text-xs font-semibold text-stone-600 mb-1">
                Ablaufdatum & Uhrzeit
              </label>
              <input
                type="datetime-local"
                value={customDate}
                onChange={(e) => setCustomDate(e.target.value)}
                className="w-full sm:w-72 rounded-xl border border-stone-300 px-3 py-2 text-sm"
              />
            </div>
          )}

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Optionaler Hinweis (z. B. Für Oma)"
              className="flex-1 rounded-xl border border-stone-300 px-3 py-2 text-sm"
            />
            <button
              type="button"
              disabled={createMutation.isPending || (preset === "custom" && !customDate)}
              onClick={() => createMutation.mutate()}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-orange-600 px-4 py-2 text-sm font-bold text-white hover:bg-orange-700 disabled:opacity-50 cursor-pointer shrink-0"
            >
              {createMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Link2 className="h-4 w-4" />
              )}
              Link erstellen & kopieren
            </button>
          </div>
        </div>

        {/* Existing share links */}
        <div className="space-y-2.5">
          <h4 className="text-xs font-bold uppercase tracking-wide text-stone-500">
            Bestehende Freigabe-Links ({links.length})
          </h4>
          {isLoading ? (
            <div className="flex items-center gap-2 text-xs text-stone-500 py-3">
              <Loader2 className="h-4 w-4 animate-spin" />
              Lade Freigaben...
            </div>
          ) : links.length === 0 ? (
            <p className="text-xs text-stone-500 py-2">
              Noch keine Freigabe-Links für dieses Rezept erstellt.
            </p>
          ) : (
            <div className="space-y-2">
              {links.map((link) => {
                const statusLabel = link.revoked_at
                  ? "Deaktiviert"
                  : link.is_active
                    ? "Aktiv"
                    : "Abgelaufen";
                const statusBadge = link.is_active
                  ? "bg-emerald-100 text-emerald-800 border-emerald-200"
                  : link.revoked_at
                    ? "bg-rose-100 text-rose-800 border-rose-200"
                    : "bg-amber-100 text-amber-800 border-amber-200";

                return (
                  <div
                    key={link.id}
                    className="rounded-2xl border border-stone-200 bg-white p-3.5 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${statusBadge}`}
                        >
                          {statusLabel}
                        </span>
                        {link.label && (
                          <span className="text-xs font-bold text-stone-800 truncate">
                            {link.label}
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] text-stone-500">
                        {link.expires_at
                          ? `Läuft ab: ${formatDateTime(link.expires_at)}`
                          : "Unbefristet bis Deaktivierung"}{" "}
                        · {link.access_count}× aufgerufen
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <code className="flex-1 min-w-0 truncate rounded-xl bg-stone-50 border border-stone-200 px-3 py-1.5 text-xs font-mono text-stone-700 select-all">
                        {getFullUrl(link)}
                      </code>
                      <button
                        type="button"
                        onClick={() => copyShareUrl(link)}
                        className="inline-flex items-center gap-1 rounded-xl border border-stone-200 bg-stone-50 px-3 py-1.5 text-xs font-semibold text-stone-700 hover:bg-stone-100 cursor-pointer"
                      >
                        {copiedId === link.id ? (
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        {copiedId === link.id ? "Kopiert" : "Kopieren"}
                      </button>
                      {link.is_active && (
                        <button
                          type="button"
                          onClick={() => revokeMutation.mutate(link.id)}
                          disabled={revokeMutation.isPending}
                          className="inline-flex items-center gap-1 rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100 cursor-pointer"
                        >
                          <ShieldOff className="h-3.5 w-3.5" />
                          Deaktivieren
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => deleteMutation.mutate(link.id)}
                        disabled={deleteMutation.isPending}
                        title="Eintrag entfernen"
                        className="inline-flex items-center rounded-xl border border-rose-200 bg-rose-50 p-1.5 text-rose-700 hover:bg-rose-100 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
