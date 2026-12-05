import React, { useState } from "react";
import { ArrowRight, ChefHat, KeyRound, Loader2, Moon, ShieldCheck, Sun } from "lucide-react";
import { api, ApiError } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { useTheme } from "../context/ThemeContext";

export function AuthPage() {
  const { login, register } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [registerStep, setRegisterStep] = useState<1 | 2>(1);
  const [registrationKey, setRegistrationKey] = useState("");
  const [registrationToken, setRegistrationToken] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [householdName, setHouseholdName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const switchMode = (nextMode: "login" | "register") => {
    setMode(nextMode);
    setError(null);
    setRegisterStep(1);
    setRegistrationToken(null);
  };

  const resetToKeyStep = () => {
    setRegisterStep(1);
    setRegistrationToken(null);
    setError(null);
  };

  const handleValidateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = registrationKey.trim();
    if (!trimmed) {
      setError("Bitte gib deinen Einmal-Key ein.");
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const res = await api.validateRegistrationKey(trimmed);
      setRegistrationToken(res.registration_token);
      setRegisterStep(2);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Einmal-Key konnte nicht geprüft werden");
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (mode === "login") {
        await login(email, password);
      } else {
        if (!registrationToken) {
          setRegisterStep(1);
          setError("Bitte prüfe zuerst einen gültigen Einmal-Key.");
          return;
        }
        await register(
          registrationToken,
          email,
          password,
          displayName,
          householdName || undefined
        );
      }
    } catch (err) {
      if (mode === "register" && err instanceof ApiError && err.status === 400) {
        setRegisterStep(1);
        setRegistrationToken(null);
      }
      setError(err instanceof Error ? err.message : "Anmeldung fehlgeschlagen");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="relative min-h-screen flex items-center justify-center bg-gradient-to-br from-orange-50 via-stone-50 to-amber-50 dark:from-stone-950 dark:via-stone-900 dark:to-stone-950 p-4 transition-colors">
      <button
        type="button"
        onClick={toggleTheme}
        title={theme === "dark" ? "Hellmodus" : "Dunkelmodus"}
        className="absolute right-4 top-4 rounded-xl border border-stone-200 dark:border-stone-700 bg-white/80 dark:bg-stone-800/80 p-2.5 text-stone-600 dark:text-stone-300 hover:bg-white dark:hover:bg-stone-800 cursor-pointer"
      >
        {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
      </button>

      <div className="w-full max-w-md rounded-3xl bg-white dark:bg-stone-900 p-8 shadow-xl border border-stone-200/80 dark:border-stone-800">
        <div className="flex flex-col items-center text-center mb-7">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-orange-500 to-amber-600 text-white shadow-md mb-3">
            <ChefHat className="h-8 w-8" />
          </div>
          <h1 className="text-2xl font-extrabold tracking-tight text-stone-900 dark:text-stone-100">Küchenbuch</h1>
          <p className="text-sm text-stone-500 dark:text-stone-400 mt-1">
            Eure Lieblingsrezepte an einem Ort – zum Kochen, Backen & Entdecken
          </p>
        </div>

        <div className="grid grid-cols-2 rounded-xl bg-stone-100 dark:bg-stone-800 p-1 mb-6 text-sm font-semibold">
          <button
            type="button"
            onClick={() => switchMode("login")}
            className={`rounded-lg py-2 transition cursor-pointer ${
              mode === "login"
                ? "bg-white dark:bg-stone-700 text-stone-900 dark:text-stone-100 shadow-xs"
                : "text-stone-500 dark:text-stone-400"
            }`}
          >
            Anmelden
          </button>
          <button
            type="button"
            onClick={() => switchMode("register")}
            className={`rounded-lg py-2 transition cursor-pointer ${
              mode === "register"
                ? "bg-white dark:bg-stone-700 text-stone-900 dark:text-stone-100 shadow-xs"
                : "text-stone-500 dark:text-stone-400"
            }`}
          >
            Registrieren
          </button>
        </div>

        {mode === "register" && (
          <div className="grid grid-cols-2 gap-2 mb-5">
            <div
              className={`rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                registerStep === 1
                  ? "border-orange-300 bg-orange-50 text-orange-800"
                  : "border-emerald-200 bg-emerald-50 text-emerald-800"
              }`}
            >
              1. Einmal-Key
            </div>
            <div
              className={`rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                registerStep === 2
                  ? "border-orange-300 bg-orange-50 text-orange-800"
                  : "border-stone-200 bg-stone-50 text-stone-500"
              }`}
            >
              2. Account-Daten
            </div>
          </div>
        )}

        {error && (
          <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm font-medium text-rose-700">
            {error}
          </div>
        )}

        {mode === "register" && registerStep === 1 ? (
          <form onSubmit={handleValidateKey} className="space-y-4">
            <div className="rounded-2xl border border-orange-200 bg-orange-50/70 px-4 py-3 text-xs text-orange-900 leading-relaxed">
              Für die Registrierung wird ein <strong>Einmal-Key</strong> benötigt. Diesen findest du
              im Profil eines bereits registrierten Nutzers.
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-stone-600 mb-1">
                Einmal-Key
              </label>
              <div className="relative">
                <KeyRound className="h-4 w-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  required
                  autoComplete="off"
                  value={registrationKey}
                  onChange={(e) => setRegistrationKey(e.target.value)}
                  placeholder="z. B. ABCD-EFGH-JKLM"
                  className="w-full rounded-xl border border-stone-300 pl-10 pr-3.5 py-2.5 text-sm font-mono tracking-wider focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/20"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-orange-600 py-3 text-sm font-bold text-white shadow-sm hover:bg-orange-700 disabled:opacity-60 transition cursor-pointer"
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ArrowRight className="h-4 w-4" />
              )}
              Einmal-Key prüfen
            </button>
          </form>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === "register" && (
              <>
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800">
                    <ShieldCheck className="h-4 w-4 shrink-0" />
                    Einmal-Key bestätigt
                  </span>
                  <button
                    type="button"
                    onClick={resetToKeyStep}
                    className="text-xs font-bold text-emerald-800 underline hover:opacity-80 cursor-pointer"
                  >
                    Anderen Key eingeben
                  </button>
                </div>

                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wide text-stone-600 mb-1">
                    Dein Name
                  </label>
                  <input
                    type="text"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="z. B. Simon"
                    className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/20"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wide text-stone-600 mb-1">
                    Name eures Kochbuchs (optional)
                  </label>
                  <input
                    type="text"
                    value={householdName}
                    onChange={(e) => setHouseholdName(e.target.value)}
                    placeholder="z. B. Unser Kochbuch"
                    className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/20"
                  />
                </div>
              </>
            )}

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-stone-600 mb-1">
                E-Mail
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@beispiel.de"
                className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/20"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-stone-600 mb-1">
                Passwort
              </label>
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Mindestens 8 Zeichen"
                className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/20"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-orange-600 py-3 text-sm font-bold text-white shadow-sm hover:bg-orange-700 disabled:opacity-60 transition cursor-pointer"
            >
              {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
              {mode === "login" ? "Anmelden" : "Account erstellen"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
