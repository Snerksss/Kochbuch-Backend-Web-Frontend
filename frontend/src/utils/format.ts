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

export function getSharedImageUrl(
  token: string,
  imageId: string,
  size: "thumb" | "medium" | "large" = "medium"
): string {
  return `${API_BASE}/api/v1/share/${encodeURIComponent(token)}/images/${imageId}?size=${size}`;
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "–";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("de-DE", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "–";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("de-DE", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(d);
}

/**
 * Group ingredients or steps by optional `group_name`, preserving order of first appearance.
 */
export function groupByGroupName<T extends { group_name?: string | null }>(
  items: T[]
): { groupName: string | null; items: T[] }[] {
  const groups: { groupName: string | null; items: T[] }[] = [];
  for (const item of items) {
    const key = item.group_name?.trim() || null;
    const last = groups[groups.length - 1];
    if (last && last.groupName === key) {
      last.items.push(item);
    } else {
      groups.push({ groupName: key, items: [item] });
    }
  }
  return groups;
}
