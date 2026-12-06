import React, { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { BookOpen, ChefHat, LogOut, Moon, Plus, ShoppingCart, Sun, Users } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useTheme } from "../context/ThemeContext";
import { getImageUrl } from "../utils/format";
import { RecipeWizardModal } from "./RecipeWizardModal";

interface LayoutProps {
  children: React.ReactNode;
  onNewRecipe?: () => void;
}

export function Layout({ children, onNewRecipe }: LayoutProps) {
  const { user, households, activeHousehold, selectHousehold, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const location = useLocation();
  const navigate = useNavigate();
  const [wizardOpen, setWizardOpen] = useState(false);

  const handleNewRecipeClick = () => {
    if (!activeHousehold) return;
    if (onNewRecipe) {
      onNewRecipe();
    } else {
      setWizardOpen(true);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-stone-50 text-stone-900 dark:bg-stone-950 dark:text-stone-100 transition-colors">
      {/* Top Navigation */}
      <header className="sticky top-0 z-30 border-b border-stone-200/80 dark:border-stone-800 bg-white/90 dark:bg-stone-900/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">
          <div className="flex items-center gap-4 min-w-0">
            <Link
              to="/"
              className="flex items-center gap-2.5 text-orange-700 dark:text-orange-400 hover:text-orange-800 dark:hover:text-orange-300 transition shrink-0"
            >
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-orange-500 to-amber-600 text-white shadow-sm">
                <ChefHat className="h-5 w-5" />
              </div>
              <span className="text-lg font-bold tracking-tight hidden sm:inline">
                Küchenbuch
              </span>
            </Link>

            {households.length > 0 && (
              <select
                value={activeHousehold?.id ?? ""}
                onChange={(e) => selectHousehold(e.target.value)}
                aria-label="Kochbuch wählen"
                className="max-w-[160px] sm:max-w-[220px] truncate rounded-lg border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800 px-2.5 py-1.5 text-sm font-medium text-stone-700 dark:text-stone-200 focus:border-orange-500 focus:outline-none"
              >
                {households.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          <nav className="flex items-center gap-1.5 sm:gap-2">
            <Link
              to="/"
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                location.pathname === "/"
                  ? "bg-orange-50 dark:bg-orange-950/60 text-orange-700 dark:text-orange-300"
                  : "text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800"
              }`}
            >
              <BookOpen className="h-4 w-4" />
              <span className="hidden md:inline">Rezepte</span>
            </Link>

            <Link
              to="/shopping-list"
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                location.pathname === "/shopping-list"
                  ? "bg-orange-50 dark:bg-orange-950/60 text-orange-700 dark:text-orange-300"
                  : "text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800"
              }`}
            >
              <ShoppingCart className="h-4 w-4" />
              <span className="hidden md:inline">Einkaufsliste</span>
            </Link>

            <Link
              to="/household"
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                location.pathname === "/household"
                  ? "bg-orange-50 dark:bg-orange-950/60 text-orange-700 dark:text-orange-300"
                  : "text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800"
              }`}
            >
              <Users className="h-4 w-4" />
              <span className="hidden md:inline">Haushalt</span>
            </Link>

            <button
              type="button"
              onClick={handleNewRecipeClick}
              disabled={!activeHousehold}
              title={
                activeHousehold
                  ? "Neues Rezept erstellen"
                  : "Bitte zuerst ein Kochbuch anlegen oder wiederherstellen"
              }
              className="inline-flex items-center gap-1.5 rounded-xl bg-orange-600 px-3.5 py-2 text-sm font-semibold text-white shadow-sm hover:bg-orange-700 active:scale-[0.98] disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span className="hidden sm:inline">Neues Rezept</span>
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              title={theme === "dark" ? "Hellmodus aktivieren" : "Dunkelmodus aktivieren"}
              aria-label="Design umschalten"
              className="inline-flex items-center justify-center rounded-lg p-2 text-stone-500 dark:text-stone-400 hover:bg-stone-100 dark:hover:bg-stone-800 hover:text-stone-800 dark:hover:text-stone-100 transition cursor-pointer"
            >
              {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            <div className="ml-1 flex items-center gap-1.5 border-l border-stone-200 dark:border-stone-800 pl-2 sm:pl-3">
              <Link
                to="/profile"
                title="Profil bearbeiten"
                className={`inline-flex items-center gap-2 rounded-xl px-2 py-1 text-sm font-medium transition ${
                  location.pathname === "/profile"
                    ? "bg-orange-50 dark:bg-orange-950/60 text-orange-700 dark:text-orange-300"
                    : "text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800"
                }`}
              >
                {user?.avatar_image_id ? (
                  <img
                    src={getImageUrl(user.avatar_image_id, "thumb")}
                    alt={user.display_name}
                    className="h-7 w-7 rounded-full object-cover border border-stone-200 dark:border-stone-700"
                  />
                ) : (
                  <span className="flex h-7 w-7 items-center justify-center rounded-full bg-orange-100 dark:bg-orange-950 text-xs font-bold text-orange-800 dark:text-orange-300">
                    {(user?.display_name ?? "?").slice(0, 1).toUpperCase()}
                  </span>
                )}
                <span className="hidden lg:inline">{user?.display_name}</span>
              </Link>
              <button
                type="button"
                onClick={logout}
                title="Abmelden"
                className="inline-flex items-center justify-center rounded-lg p-2 text-stone-500 dark:text-stone-400 hover:bg-stone-100 dark:hover:bg-stone-800 hover:text-stone-800 dark:hover:text-stone-100 transition cursor-pointer"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          </nav>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
        {children}
      </main>

      {wizardOpen && (
        <RecipeWizardModal
          onClose={() => setWizardOpen(false)}
          onSaved={(saved) => {
            setWizardOpen(false);
            navigate(`/recipes/${saved.id}`);
          }}
        />
      )}
    </div>
  );
}
