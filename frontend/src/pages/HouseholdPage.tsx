import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bot,
  Check,
  Copy,
  Download,
  FileText,
  FolderArchive,
  Loader2,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
  UserPlus,
  Users,
} from "lucide-react";
import { api } from "../api/client";
import { BulkImportOutcomeModal } from "../components/BulkImportOutcomeModal";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Layout } from "../components/Layout";
import { useAuth } from "../context/AuthContext";
import type { CookbookImportResult, TrashedHousehold } from "../types";
import { formatDate, getImageUrl } from "../utils/format";

export function HouseholdPage() {
  const { user, activeHousehold, refreshHouseholds, selectHousehold } = useAuth();
  const queryClient = useQueryClient();

  const [inviteCode, setInviteCode] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [joinCode, setJoinCode] = useState("");
  const [newHouseholdName, setNewHouseholdName] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [memberToRemove, setMemberToRemove] = useState<{ id: string; name: string } | null>(null);
  const [exportingType, setExportingType] = useState<"pdf" | "zip" | "agent" | null>(null);
  const [importingZip, setImportingZip] = useState(false);
  const [importZipFile, setImportZipFile] = useState<File | null>(null);
  const [importOutcome, setImportOutcome] = useState<CookbookImportResult | null>(null);
  const [forcingIndices, setForcingIndices] = useState<number[]>([]);
  const [copiedAgentGuide, setCopiedAgentGuide] = useState(false);
  const [trashConfirmOpen, setTrashConfirmOpen] = useState(false);
  const [permanentDeleteTarget, setPermanentDeleteTarget] = useState<TrashedHousehold | null>(null);

  const handleDownloadAgentGuide = async () => {
    setExportingType("agent");
    setError(null);
    setFeedback(null);
    try {
      const { text, filename } = await api.fetchAgentGuide(true);
      const blob = new Blob([text], { type: "text/markdown;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setFeedback("Agent-Anleitung (.md) heruntergeladen!");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Download fehlgeschlagen");
    } finally {
      setExportingType(null);
    }
  };

  const handleCopyAgentGuide = async () => {
    setError(null);
    try {
      const { text } = await api.fetchAgentGuide(true);
      await navigator.clipboard.writeText(text);
      setCopiedAgentGuide(true);
      window.setTimeout(() => setCopiedAgentGuide(false), 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Kopieren fehlgeschlagen");
    }
  };

  const handleExport = async (type: "pdf" | "zip") => {
    setExportingType(type);
    setError(null);
    setFeedback(null);
    try {
      const { blob, filename } = await api.downloadCookbookFile(type);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setFeedback(type === "pdf" ? "Kochbuch-PDF heruntergeladen!" : "Technisches Backup (.zip) heruntergeladen!");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Export fehlgeschlagen");
    } finally {
      setExportingType(null);
    }
  };

  const handleImportZip = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setImportingZip(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await api.importCookbookZip(file);
      queryClient.invalidateQueries({ queryKey: ["recipes"] });
      queryClient.invalidateQueries({ queryKey: ["catalog"] });
      setImportZipFile(file);
      setImportOutcome(res);
      if (res.skipped_duplicates.length === 0) {
        setFeedback(
          `Import erfolgreich: ${res.imported_recipes} Rezepte, ${res.imported_images} Bilder, ${res.created_ingredients} neue Zutaten importiert!`
        );
      } else {
        setFeedback(
          `Import abgeschlossen: ${res.imported_recipes} neu hinzugefügt, ${res.skipped_duplicates.length} Duplikat(e) übersprungen.`
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Bulk-Import fehlgeschlagen");
    } finally {
      setImportingZip(false);
    }
  };

  const handleForceImportDuplicates = async (indices: number[]) => {
    if (!importZipFile || indices.length === 0) return;
    setForcingIndices(indices);
    setError(null);
    try {
      const res = await api.importCookbookZip(importZipFile, {
        only_indices: indices,
        allow_duplicates: true,
      });
      queryClient.invalidateQueries({ queryKey: ["recipes"] });
      queryClient.invalidateQueries({ queryKey: ["catalog"] });
      const forcedSet = new Set(indices);
      setImportOutcome((prev) =>
        prev
          ? {
              ...prev,
              imported_recipes: prev.imported_recipes + res.imported_recipes,
              imported_images: prev.imported_images + res.imported_images,
              created_ingredients: prev.created_ingredients + res.created_ingredients,
              created_labels: prev.created_labels + res.created_labels,
              created_equipment: prev.created_equipment + res.created_equipment,
              added_recipes: [...prev.added_recipes, ...res.added_recipes],
              skipped_duplicates: prev.skipped_duplicates.filter(
                (d) => !forcedSet.has(d.index)
              ),
              skipped_duplicates_count: prev.skipped_duplicates.filter(
                (d) => !forcedSet.has(d.index)
              ).length,
            }
          : res
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Nachimport fehlgeschlagen");
    } finally {
      setForcingIndices([]);
    }
  };

  const { data: members = [] } = useQuery({
    queryKey: ["household-members", activeHousehold?.id],
    queryFn: () => api.listMembers(activeHousehold!.id),
    enabled: Boolean(activeHousehold?.id),
  });

  const { data: trashedHouseholds = [] } = useQuery({
    queryKey: ["households-trash"],
    queryFn: api.listTrashedHouseholds,
  });

  const trashHouseholdMutation = useMutation({
    mutationFn: (householdId: string) => api.deleteHousehold(householdId),
    onSuccess: async (trashed) => {
      setTrashConfirmOpen(false);
      await refreshHouseholds();
      queryClient.invalidateQueries({ queryKey: ["households-trash"] });
      queryClient.invalidateQueries({ queryKey: ["recipes"] });
      setFeedback(
        `Kochbuch „${trashed.name}“ in den Papierkorb verschoben (30 Tage wiederherstellbar).`
      );
      setError(null);
    },
    onError: (err) => setError(err instanceof Error ? err.message : "Löschen fehlgeschlagen"),
  });

  const restoreHouseholdMutation = useMutation({
    mutationFn: (householdId: string) => api.restoreHousehold(householdId),
    onSuccess: async (restored) => {
      await refreshHouseholds();
      selectHousehold(restored.id);
      queryClient.invalidateQueries({ queryKey: ["households-trash"] });
      setFeedback(`Kochbuch „${restored.name}“ wiederhergestellt!`);
      setError(null);
    },
    onError: (err) =>
      setError(err instanceof Error ? err.message : "Wiederherstellung fehlgeschlagen"),
  });

  const permanentDeleteMutation = useMutation({
    mutationFn: (householdId: string) => api.permanentlyDeleteHousehold(householdId),
    onSuccess: () => {
      const deletedName = permanentDeleteTarget?.name ?? "";
      setPermanentDeleteTarget(null);
      queryClient.invalidateQueries({ queryKey: ["households-trash"] });
      setFeedback(`Kochbuch „${deletedName}“ endgültig gelöscht.`);
      setError(null);
    },
    onError: (err) =>
      setError(err instanceof Error ? err.message : "Endgültiges Löschen fehlgeschlagen"),
  });

  const inviteMutation = useMutation({
    mutationFn: () => api.createInvite(activeHousehold!.id),
    onSuccess: (res) => {
      setInviteCode(res.invite_code);
      setError(null);
    },
    onError: (err) => setError(err instanceof Error ? err.message : "Fehler"),
  });

  const joinMutation = useMutation({
    mutationFn: (code: string) => api.joinHousehold(code),
    onSuccess: async (joined) => {
      await refreshHouseholds();
      selectHousehold(joined.id);
      setJoinCode("");
      setFeedback(`Du bist dem Kochbuch „${joined.name}“ beigetreten!`);
      setError(null);
    },
    onError: (err) => setError(err instanceof Error ? err.message : "Beitritt fehlgeschlagen"),
  });

  const createHouseholdMutation = useMutation({
    mutationFn: (name: string) => api.createHousehold(name),
    onSuccess: async (created) => {
      await refreshHouseholds();
      selectHousehold(created.id);
      setNewHouseholdName("");
      setFeedback(`Neues Kochbuch „${created.name}“ erstellt!`);
    },
    onError: (err) => setError(err instanceof Error ? err.message : "Fehler"),
  });

  const removeMemberMutation = useMutation({
    mutationFn: (memberUserId: string) => api.removeMember(activeHousehold!.id, memberUserId),
    onSuccess: () => {
      setMemberToRemove(null);
      queryClient.invalidateQueries({ queryKey: ["household-members", activeHousehold?.id] });
      refreshHouseholds();
    },
  });

  const copyCode = async () => {
    if (!inviteCode) return;
    await navigator.clipboard.writeText(inviteCode);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  return (
    <Layout>
      <div className="max-w-4xl mx-auto space-y-6">
        <div>
          <h1 className="text-2xl font-extrabold text-stone-900">Haushalt & Gemeinsames Kochbuch</h1>
          <p className="text-sm text-stone-500 mt-1">
            Lade deine Partnerin, Freunde oder Familie ein, um Rezepte, Labels und Bewertungen zu teilen.
          </p>
        </div>

        {feedback && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
            {feedback}
          </div>
        )}
        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">
            {error}
          </div>
        )}

        {/* Active Household Members & Invite */}
        {activeHousehold && (
          <div className="rounded-3xl bg-white p-6 shadow-xs border border-stone-200 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-orange-600">
                  Aktives Kochbuch
                </span>
                <h2 className="text-xl font-bold text-stone-900">{activeHousehold.name}</h2>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => inviteMutation.mutate()}
                  disabled={inviteMutation.isPending}
                  className="inline-flex items-center gap-2 rounded-xl bg-orange-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-orange-700 transition cursor-pointer"
                >
                  <UserPlus className="h-4 w-4" />
                  Einladungscode erstellen
                </button>
                {activeHousehold.role === "owner" && (
                  <button
                    type="button"
                    onClick={() => setTrashConfirmOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm font-semibold text-rose-700 hover:bg-rose-100 transition cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" />
                    Kochbuch löschen
                  </button>
                )}
              </div>
            </div>

            {inviteCode && (
              <div className="rounded-2xl border border-orange-200 bg-orange-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold text-orange-800">
                    Einmal-Einladungscode (einmalig nutzbar · gültig für 24 Stunden):
                  </p>
                  <code className="mt-1 block text-lg font-mono font-bold text-stone-900 select-all">
                    {inviteCode}
                  </code>
                </div>
                <button
                  type="button"
                  onClick={copyCode}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-white border border-orange-300 px-3.5 py-2 text-xs font-bold text-orange-800 hover:bg-orange-100 cursor-pointer shrink-0"
                >
                  {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                  {copied ? "Kopiert!" : "Kopieren"}
                </button>
              </div>
            )}

            <div>
              <h3 className="text-sm font-bold text-stone-700 mb-2 flex items-center gap-1.5">
                <Users className="h-4 w-4 text-stone-500" />
                Mitglieder ({members.length})
              </h3>
              <ul className="divide-y divide-stone-100 rounded-2xl border border-stone-200">
                {members.map((m) => (
                  <li key={m.user_id} className="flex items-center justify-between px-4 py-3">
                    <div className="flex items-center gap-3">
                      {m.avatar_image_id ? (
                        <img
                          src={getImageUrl(m.avatar_image_id, "thumb")}
                          alt={m.display_name}
                          className="h-9 w-9 rounded-full object-cover border border-stone-200 shrink-0"
                        />
                      ) : (
                        <span className="flex h-9 w-9 items-center justify-center rounded-full bg-orange-100 text-xs font-bold text-orange-800 shrink-0">
                          {m.display_name.slice(0, 1).toUpperCase()}
                        </span>
                      )}
                      <div>
                        <p className="text-sm font-semibold text-stone-900">
                          {m.display_name}{" "}
                          {m.user_id === user?.id && (
                            <span className="text-xs font-normal text-stone-400">(Du)</span>
                          )}
                        </p>
                        <p className="text-xs text-stone-500">{m.email}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="rounded-full bg-stone-100 px-2.5 py-0.5 text-xs font-semibold text-stone-600">
                        {m.role === "owner" ? "Eigentümer" : "Mitglied"}
                      </span>
                      {activeHousehold.role === "owner" && m.user_id !== user?.id && (
                        <button
                          type="button"
                          onClick={() => setMemberToRemove({ id: m.user_id, name: m.display_name })}
                          className="rounded-lg p-1.5 text-stone-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                          title="Mitglied entfernen"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {/* Join or Create Household */}
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <div className="rounded-3xl bg-white p-6 shadow-xs border border-stone-200 space-y-3">
            <h3 className="text-base font-bold text-stone-900">Einem Kochbuch beitreten</h3>
            <p className="text-xs text-stone-500">
              Hast du einen Einladungscode bekommen? Gib ihn hier ein.
            </p>
            <div className="flex gap-2">
              <input
                type="text"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value)}
                placeholder="Einladungscode..."
                className="flex-1 rounded-xl border border-stone-300 px-3 py-2 text-sm"
              />
              <button
                type="button"
                disabled={!joinCode.trim() || joinMutation.isPending}
                onClick={() => joinMutation.mutate(joinCode.trim())}
                className="rounded-xl bg-stone-900 px-4 py-2 text-sm font-semibold text-white hover:bg-stone-800 disabled:opacity-40 cursor-pointer"
              >
                Beitreten
              </button>
            </div>
          </div>

          <div className="rounded-3xl bg-white p-6 shadow-xs border border-stone-200 space-y-3">
            <h3 className="text-base font-bold text-stone-900">Neues Kochbuch anlegen</h3>
            <p className="text-xs text-stone-500">
              Erstelle ein zusätzliches Kochbuch (z. B. für eine WG oder Familie).
            </p>
            <div className="flex gap-2">
              <input
                type="text"
                value={newHouseholdName}
                onChange={(e) => setNewHouseholdName(e.target.value)}
                placeholder="Name des Kochbuchs..."
                className="flex-1 rounded-xl border border-stone-300 px-3 py-2 text-sm"
              />
              <button
                type="button"
                disabled={!newHouseholdName.trim() || createHouseholdMutation.isPending}
                onClick={() => createHouseholdMutation.mutate(newHouseholdName.trim())}
                className="inline-flex items-center gap-1 rounded-xl bg-stone-900 px-4 py-2 text-sm font-semibold text-white hover:bg-stone-800 disabled:opacity-40 cursor-pointer"
              >
                <Plus className="h-4 w-4" />
                Erstellen
              </button>
            </div>
          </div>
        </div>

        {/* Export & Bulk Import */}
        {activeHousehold && (
          <div className="rounded-3xl bg-white p-6 shadow-xs border border-stone-200 space-y-4">
            <div>
              <h3 className="text-base font-bold text-stone-900">Kochbuch Export & Bulk-Import</h3>
              <p className="text-xs text-stone-500 mt-0.5">
                Exportiere dein komplettes Kochbuch als schön gestaltetes Druck-PDF (jedes Rezept auf einer eigenen Seite) oder als technisches ZIP-Backup inkl. aller Bilder für späteren Bulk-Import.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                disabled={exportingType !== null}
                onClick={() => handleExport("pdf")}
                className="inline-flex items-center gap-2 rounded-xl bg-orange-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-orange-700 disabled:opacity-50 transition cursor-pointer"
              >
                {exportingType === "pdf" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <FileText className="h-4 w-4" />
                )}
                Als PDF exportieren
              </button>

              <button
                type="button"
                disabled={exportingType !== null}
                onClick={() => handleExport("zip")}
                className="inline-flex items-center gap-2 rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-sm font-semibold text-stone-700 hover:bg-stone-100 disabled:opacity-50 transition cursor-pointer"
              >
                {exportingType === "zip" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <FolderArchive className="h-4 w-4" />
                )}
                <Download className="h-3.5 w-3.5" />
                Technischer Export (.zip)
              </button>

              <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-stone-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-stone-800 transition">
                {importingZip ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Upload className="h-4 w-4" />
                )}
                {importingZip ? "Importiert..." : "Bulk-Import (.zip)"}
                <input
                  type="file"
                  accept=".zip,application/zip"
                  className="hidden"
                  disabled={importingZip}
                  onChange={handleImportZip}
                />
              </label>

              <button
                type="button"
                disabled={exportingType !== null}
                onClick={handleDownloadAgentGuide}
                className="inline-flex items-center gap-2 rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-sm font-semibold text-stone-700 hover:bg-stone-100 disabled:opacity-50 transition cursor-pointer"
              >
                {exportingType === "agent" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Bot className="h-4 w-4 text-orange-600" />
                )}
                Agent-Anleitung (.md)
              </button>

              <button
                type="button"
                onClick={handleCopyAgentGuide}
                className="inline-flex items-center gap-2 rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-sm font-semibold text-stone-700 hover:bg-stone-100 transition cursor-pointer"
              >
                {copiedAgentGuide ? (
                  <Check className="h-4 w-4 text-emerald-600" />
                ) : (
                  <Copy className="h-4 w-4" />
                )}
                {copiedAgentGuide ? "Prompt kopiert!" : "Agent-Prompt kopieren"}
              </button>
            </div>
          </div>
        )}

        {/* Trash (30-day recovery) */}
        {trashedHouseholds.length > 0 && (
          <div className="rounded-3xl bg-white p-6 shadow-xs border border-stone-200 space-y-4">
            <div>
              <h3 className="text-base font-bold text-stone-900 flex items-center gap-2">
                <Trash2 className="h-4 w-4 text-rose-600" />
                Papierkorb ({trashedHouseholds.length})
              </h3>
              <p className="text-xs text-stone-500 mt-0.5">
                Gelöschte Kochbücher bleiben 30 Tage im Papierkorb wiederherstellbar und werden
                danach automatisch endgültig gelöscht.
              </p>
            </div>
            <ul className="divide-y divide-stone-100 rounded-2xl border border-stone-200">
              {trashedHouseholds.map((th) => (
                <li
                  key={th.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3.5"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-stone-900">{th.name}</span>
                      <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-800">
                        Noch {th.days_remaining} {th.days_remaining === 1 ? "Tag" : "Tage"}
                      </span>
                    </div>
                    <p className="text-xs text-stone-500 mt-0.5">
                      {th.recipe_count} Rezepte · {th.member_count} Mitglieder · Gelöscht am{" "}
                      {formatDate(th.deleted_at)} (endgültig am {formatDate(th.purge_at)})
                    </p>
                  </div>
                  {th.role === "owner" && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={restoreHouseholdMutation.isPending}
                        onClick={() => restoreHouseholdMutation.mutate(th.id)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Wiederherstellen
                      </button>
                      <button
                        type="button"
                        onClick={() => setPermanentDeleteTarget(th)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-700 hover:bg-rose-100 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Sofort löschen
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

      </div>

      <ConfirmDialog
        open={Boolean(memberToRemove)}
        title="Mitglied entfernen?"
        description={`Möchtest du „${memberToRemove?.name ?? ""}“ wirklich aus diesem Kochbuch entfernen?`}
        confirmLabel="Entfernen"
        cancelLabel="Abbrechen"
        variant="danger"
        loading={removeMemberMutation.isPending}
        onConfirm={() => memberToRemove && removeMemberMutation.mutate(memberToRemove.id)}
        onCancel={() => setMemberToRemove(null)}
      />

      <ConfirmDialog
        open={trashConfirmOpen}
        title="Kochbuch in den Papierkorb verschieben?"
        description={`Möchtest du „${activeHousehold?.name ?? ""}“ in den Papierkorb verschieben? Du kannst es 30 Tage lang wiederherstellen, danach wird es samt Rezepten und Bildern endgültig gelöscht.`}
        confirmLabel="In den Papierkorb"
        cancelLabel="Abbrechen"
        variant="danger"
        loading={trashHouseholdMutation.isPending}
        onConfirm={() => activeHousehold && trashHouseholdMutation.mutate(activeHousehold.id)}
        onCancel={() => setTrashConfirmOpen(false)}
      />

      <ConfirmDialog
        open={Boolean(permanentDeleteTarget)}
        title="Kochbuch endgültig löschen?"
        description={`„${permanentDeleteTarget?.name ?? ""}“ inkl. aller ${permanentDeleteTarget?.recipe_count ?? 0} Rezepte und Bilder wird sofort und unwiderruflich gelöscht.`}
        confirmLabel="Endgültig löschen"
        cancelLabel="Abbrechen"
        variant="danger"
        loading={permanentDeleteMutation.isPending}
        onConfirm={() =>
          permanentDeleteTarget && permanentDeleteMutation.mutate(permanentDeleteTarget.id)
        }
        onCancel={() => setPermanentDeleteTarget(null)}
      />

      <BulkImportOutcomeModal
        open={Boolean(importOutcome)}
        fileName={importZipFile?.name ?? "import.zip"}
        result={importOutcome}
        forcingIndices={forcingIndices}
        onForceImport={handleForceImportDuplicates}
        onClose={() => {
          setImportOutcome(null);
          setImportZipFile(null);
        }}
      />
    </Layout>
  );
}
