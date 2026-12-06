import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Camera,
  Check,
  Copy,
  KeyRound,
  Loader2,
  RefreshCw,
  Save,
  ShieldAlert,
  Trash2,
  User as UserIcon,
  UserPlus,
} from "lucide-react";
import { api } from "../api/client";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Layout } from "../components/Layout";
import { useAuth } from "../context/AuthContext";
import { getImageUrl } from "../utils/format";

export function ProfilePage() {
  const { user, refreshUser, logout } = useAuth();
  const queryClient = useQueryClient();

  const [logoutAllConfirmOpen, setLogoutAllConfirmOpen] = useState(false);
  const [loggingOutAll, setLoggingOutAll] = useState(false);

  const [copiedRegKey, setCopiedRegKey] = useState(false);
  const [regKeyErr, setRegKeyErr] = useState<string | null>(null);

  const {
    data: registrationKeyInfo,
    isLoading: loadingRegKey,
    error: loadRegKeyError,
  } = useQuery({
    queryKey: ["registration-key"],
    queryFn: () => api.getRegistrationKey(),
    staleTime: 0,
    refetchOnWindowFocus: true,
  });

  const regenerateKeyMutation = useMutation({
    mutationFn: () => api.regenerateRegistrationKey(),
    onSuccess: (data) => {
      queryClient.setQueryData(["registration-key"], data);
      setRegKeyErr(null);
      setCopiedRegKey(false);
    },
    onError: (err) => {
      setRegKeyErr(err instanceof Error ? err.message : "Key konnte nicht erneuert werden");
    },
  });

  const copyRegistrationKey = async () => {
    if (!registrationKeyInfo?.registration_key) return;
    await navigator.clipboard.writeText(registrationKeyInfo.registration_key);
    setCopiedRegKey(true);
    window.setTimeout(() => setCopiedRegKey(false), 2000);
  };

  const [displayName, setDisplayName] = useState(user?.display_name ?? "");
  const [email, setEmail] = useState(user?.email ?? "");
  const [emailPassword, setEmailPassword] = useState("");
  const [avatarImageId, setAvatarImageId] = useState<string | null>(
    user?.avatar_image_id ?? null
  );
  const [uploadingAvatar, setUploadingAvatar] = useState(false);

  const [savingProfile, setSavingProfile] = useState(false);
  const [profileMsg, setProfileMsg] = useState<string | null>(null);
  const [profileErr, setProfileErr] = useState<string | null>(null);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [logoutOthers, setLogoutOthers] = useState(false);
  const [savingPw, setSavingPw] = useState(false);
  const [pwMsg, setPwMsg] = useState<string | null>(null);
  const [pwErr, setPwErr] = useState<string | null>(null);

  const emailChanged = email.trim().toLowerCase() !== (user?.email ?? "").toLowerCase();

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingAvatar(true);
    setProfileErr(null);
    setProfileMsg(null);
    try {
      const uploaded = await api.uploadImage(file);
      await api.updateProfile({ avatar_image_id: uploaded.id });
      setAvatarImageId(uploaded.id);
      await refreshUser();
      setProfileMsg("Profilbild aktualisiert!");
    } catch (err) {
      setProfileErr(err instanceof Error ? err.message : "Upload fehlgeschlagen");
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleRemoveAvatar = async () => {
    setProfileErr(null);
    setProfileMsg(null);
    try {
      await api.updateProfile({ avatar_image_id: null });
      setAvatarImageId(null);
      await refreshUser();
      setProfileMsg("Profilbild entfernt.");
    } catch (err) {
      setProfileErr(err instanceof Error ? err.message : "Fehler beim Entfernen");
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileErr(null);
    setProfileMsg(null);

    if (emailChanged && !emailPassword) {
      setProfileErr("Bitte gib dein aktuelles Passwort ein, um die E-Mail-Adresse zu ändern.");
      return;
    }

    setSavingProfile(true);
    try {
      await api.updateProfile({
        display_name: displayName.trim(),
        email: email.trim(),
        current_password: emailChanged ? emailPassword : undefined,
      });
      await refreshUser();
      setEmailPassword("");
      setProfileMsg("Profil erfolgreich gespeichert!");
    } catch (err) {
      setProfileErr(err instanceof Error ? err.message : "Speichern fehlgeschlagen");
    } finally {
      setSavingProfile(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwErr(null);
    setPwMsg(null);

    if (newPassword !== confirmPassword) {
      setPwErr("Die neuen Passwörter stimmen nicht überein.");
      return;
    }

    setSavingPw(true);
    try {
      await api.changePassword({
        current_password: currentPassword,
        new_password: newPassword,
        logout_other_sessions: logoutOthers,
      });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPwMsg("Passwort erfolgreich geändert!");
    } catch (err) {
      setPwErr(err instanceof Error ? err.message : "Passwort konnte nicht geändert werden");
    } finally {
      setSavingPw(false);
    }
  };

  const initials = (user?.display_name ?? "?")
    .split(" ")
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  return (
    <Layout>
      <div className="max-w-3xl mx-auto space-y-6">
        <div>
          <h1 className="text-2xl font-extrabold text-stone-900">Mein Profil</h1>
          <p className="text-sm text-stone-500 mt-1">
            Bearbeite deinen Namen, dein Profilbild, deine E-Mail-Adresse oder dein Passwort.
          </p>
        </div>

        {/* Avatar & Basic Profile */}
        <div className="rounded-3xl bg-white p-6 sm:p-8 shadow-xs border border-stone-200 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center gap-5">
            <div className="relative h-24 w-24 shrink-0">
              {avatarImageId ? (
                <img
                  src={getImageUrl(avatarImageId, "thumb")}
                  alt={user?.display_name ?? "Profilbild"}
                  className="h-24 w-24 rounded-full object-cover border-2 border-orange-200 shadow-xs"
                />
              ) : (
                <div className="flex h-24 w-24 items-center justify-center rounded-full bg-gradient-to-br from-orange-500 to-amber-500 text-2xl font-extrabold text-white shadow-xs">
                  {initials}
                </div>
              )}
              <label className="absolute -bottom-1 -right-1 flex h-9 w-9 cursor-pointer items-center justify-center rounded-full bg-stone-900 text-white shadow-md hover:bg-stone-800 transition">
                {uploadingAvatar ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Camera className="h-4 w-4" />
                )}
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  disabled={uploadingAvatar}
                  onChange={handleAvatarUpload}
                />
              </label>
            </div>

            <div className="space-y-1.5">
              <h2 className="text-lg font-bold text-stone-900">{user?.display_name}</h2>
              <p className="text-sm text-stone-500">{user?.email}</p>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-stone-200 bg-stone-50 px-3 py-1.5 text-xs font-semibold text-stone-700 hover:bg-stone-100">
                  <Camera className="h-3.5 w-3.5" />
                  Neues Profilbild
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    disabled={uploadingAvatar}
                    onChange={handleAvatarUpload}
                  />
                </label>
                {avatarImageId && (
                  <button
                    type="button"
                    onClick={handleRemoveAvatar}
                    className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Entfernen
                  </button>
                )}
              </div>
            </div>
          </div>

          {profileMsg && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800 flex items-center gap-2">
              <Check className="h-4 w-4" />
              {profileMsg}
            </div>
          )}
          {profileErr && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">
              {profileErr}
            </div>
          )}

          <form onSubmit={handleSaveProfile} className="space-y-4 pt-2 border-t border-stone-100">
            <h3 className="text-sm font-bold text-stone-800 flex items-center gap-1.5">
              <UserIcon className="h-4 w-4 text-orange-600" />
              Persönliche Daten
            </h3>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-stone-500 mb-1">
                  Anzeigename
                </label>
                <input
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/20"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-stone-500 mb-1">
                  E-Mail-Adresse
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/20"
                />
              </div>
            </div>

            {emailChanged && (
              <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 space-y-2">
                <label className="block text-xs font-bold text-amber-900">
                  Zur Bestätigung der neuen E-Mail-Adresse bitte aktuelles Passwort eingeben:
                </label>
                <input
                  type="password"
                  required
                  value={emailPassword}
                  onChange={(e) => setEmailPassword(e.target.value)}
                  placeholder="Aktuelles Passwort"
                  className="w-full sm:w-80 rounded-xl border border-amber-300 bg-white px-3.5 py-2 text-sm focus:border-orange-500 focus:outline-none"
                />
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingProfile}
                className="inline-flex items-center gap-2 rounded-xl bg-orange-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-orange-700 disabled:opacity-50 cursor-pointer"
              >
                {savingProfile ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Save className="h-4 w-4" />
                )}
                Änderungen speichern
              </button>
            </div>
          </form>
        </div>

        {/* One-Time Registration Key */}
        <div className="rounded-3xl bg-white p-6 sm:p-8 shadow-xs border border-stone-200 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-stone-900 flex items-center gap-2">
                <UserPlus className="h-4 w-4 text-orange-600" />
                Einmal-Key zur Registrierung
              </h3>
              <p className="text-xs text-stone-500 mt-1 max-w-xl">
                Mit diesem persönlichen Einmal-Key kann sich eine weitere Person neu registrieren.
                Sobald der Key verwendet wurde, wird hier automatisch ein neuer Einmal-Key für dich
                erzeugt.
              </p>
            </div>
            {registrationKeyInfo && (
              <span className="rounded-full bg-stone-100 px-3 py-1 text-xs font-semibold text-stone-600">
                Bereits eingeladen: {registrationKeyInfo.used_count}
              </span>
            )}
          </div>

          {(regKeyErr || loadRegKeyError) && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">
              {regKeyErr ??
                (loadRegKeyError instanceof Error
                  ? loadRegKeyError.message
                  : "Einmal-Key konnte nicht geladen werden")}
            </div>
          )}

          {loadingRegKey ? (
            <div className="flex items-center gap-2 text-sm text-stone-500 py-2">
              <Loader2 className="h-4 w-4 animate-spin" />
              Lade Einmal-Key...
            </div>
          ) : registrationKeyInfo ? (
            <div className="rounded-2xl border border-orange-200 bg-orange-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-orange-800">
                  Dein aktueller Einmal-Key (genau 1× gültig):
                </p>
                <code className="mt-1 block text-lg font-mono font-bold tracking-wider text-stone-900 select-all">
                  {registrationKeyInfo.registration_key}
                </code>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={copyRegistrationKey}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-white border border-orange-300 px-3.5 py-2 text-xs font-bold text-orange-800 hover:bg-orange-100 cursor-pointer"
                >
                  {copiedRegKey ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                  {copiedRegKey ? "Kopiert!" : "Kopieren"}
                </button>
                <button
                  type="button"
                  onClick={() => regenerateKeyMutation.mutate()}
                  disabled={regenerateKeyMutation.isPending}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-3.5 py-2 text-xs font-bold text-white hover:bg-stone-800 disabled:opacity-50 cursor-pointer"
                >
                  {regenerateKeyMutation.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  Neuen Key generieren
                </button>
              </div>
            </div>
          ) : null}
        </div>

        {/* Password Change */}
        <div className="rounded-3xl bg-white p-6 sm:p-8 shadow-xs border border-stone-200 space-y-4">
          <h3 className="text-base font-bold text-stone-900 flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-orange-600" />
            Passwort ändern
          </h3>

          {pwMsg && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800 flex items-center gap-2">
              <Check className="h-4 w-4" />
              {pwMsg}
            </div>
          )}
          {pwErr && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">
              {pwErr}
            </div>
          )}

          <form onSubmit={handleChangePassword} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-stone-500 mb-1">
                Aktuelles Passwort
              </label>
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-full sm:w-96 rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm focus:border-orange-500 focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-stone-500 mb-1">
                  Neues Passwort (mind. 8 Zeichen)
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm focus:border-orange-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-stone-500 mb-1">
                  Neues Passwort bestätigen
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm focus:border-orange-500 focus:outline-none"
                />
              </div>
            </div>

            <label className="inline-flex items-center gap-2 text-xs font-medium text-stone-600 cursor-pointer">
              <input
                type="checkbox"
                checked={logoutOthers}
                onChange={(e) => setLogoutOthers(e.target.checked)}
                className="rounded accent-orange-600"
              />
              Andere angemeldete Geräte automatisch abmelden
            </label>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingPw}
                className="inline-flex items-center gap-2 rounded-xl bg-stone-900 px-5 py-2.5 text-sm font-bold text-white hover:bg-stone-800 disabled:opacity-50 cursor-pointer"
              >
                {savingPw && <Loader2 className="h-4 w-4 animate-spin" />}
                Passwort aktualisieren
              </button>
            </div>
          </form>
        </div>

        {/* Security: Logout all devices */}
        <div className="rounded-3xl bg-white p-6 sm:p-8 shadow-xs border border-stone-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <ShieldAlert className="h-5 w-5 text-stone-500 mt-0.5 shrink-0" />
            <div>
              <h3 className="text-sm font-bold text-stone-900">Sicherheit & Aktive Sitzungen</h3>
              <p className="text-xs text-stone-500">
                Melde alle eingeloggten Geräte ab und invalidiere alle aktiven Auth-Tokens sofort.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setLogoutAllConfirmOpen(true)}
            className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-xs font-bold text-rose-700 hover:bg-rose-100 cursor-pointer shrink-0"
          >
            Alle Geräte abmelden
          </button>
        </div>
      </div>

      <ConfirmDialog
        open={logoutAllConfirmOpen}
        title="Alle Geräte abmelden?"
        description="Alle aktiven Sitzungen und Auth-Tokens auf sämtlichen Geräten werden sofort widerrufen. Du wirst anschließend ebenfalls abgemeldet."
        confirmLabel="Alle abmelden"
        cancelLabel="Abbrechen"
        variant="danger"
        loading={loggingOutAll}
        onConfirm={async () => {
          setLoggingOutAll(true);
          try {
            await api.logoutAll();
            await logout();
          } finally {
            setLoggingOutAll(false);
            setLogoutAllConfirmOpen(false);
          }
        }}
        onCancel={() => setLogoutAllConfirmOpen(false)}
      />
    </Layout>
  );
}
