import type { Difficulty } from "../types";

/** Format scaled numbers with at most 2 decimal places, dropping trailing zeros. */
export function formatAmount(value: number): string {
  if (!Number.isFinite(value)) return "0";
  const rounded = Math.round(value * 100) / 100;
  return new Intl.NumberFormat("de-DE", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(rounded);
}

export function formatDuration(minutes: number | null | undefined): string {
  if (minutes == null || minutes <= 0) return "–";
  if (minutes < 60) return `${minutes} Min.`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m > 0 ? `${h} Std. ${m} Min.` : `${h} Std.`;
}

export function difficultyLabel(diff: Difficulty): string {
  switch (diff) {
    case "easy":
      return "Leicht";
    case "medium":
      return "Mittel";
    case "hard":
      return "Schwer";
  }
}

export function difficultyBadgeClass(diff: Difficulty): string {
  switch (diff) {
    case "easy":
      return "bg-emerald-100 text-emerald-800 border-emerald-200";
    case "medium":
      return "bg-amber-100 text-amber-800 border-amber-200";
    case "hard":
      return "bg-rose-100 text-rose-800 border-rose-200";
  }
}

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/$/, "");

export function getImageUrl(imageId: string, size: "thumb" | "medium" | "large" = "medium"): string {
  return `${API_BASE}/api/v1/images/${imageId}?size=${size}`;
}
