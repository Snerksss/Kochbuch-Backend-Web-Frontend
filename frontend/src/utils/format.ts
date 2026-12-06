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

export const INGREDIENT_CATEGORY_ORDER: Record<string, number> = {
  produce: 10,
  meat_fish: 20,
  dairy_eggs: 30,
  plant_alternatives: 40,
  bakery_grains: 50,
  flour_baking: 60,
  pasta_rice_legumes: 70,
  canned_jarred: 80,
  spices_herbs: 90,
  oils_sauces: 100,
  nuts_seeds: 110,
  frozen: 120,
  beverages: 130,
  sweets_snacks: 140,
  other: 999,
};

export const INGREDIENT_CATEGORY_LABELS: Record<string, string> = {
  produce: "Obst & Gemüse",
  meat_fish: "Fleisch, Geflügel & Fisch",
  dairy_eggs: "Milchprodukte & Eier",
  plant_alternatives: "Pflanzliche Alternativen",
  bakery_grains: "Brot, Backwaren & Getreide",
  flour_baking: "Mehl & Backzutaten",
  pasta_rice_legumes: "Nudeln, Reis & Hülsenfrüchte",
  canned_jarred: "Konserven & Gläser",
  spices_herbs: "Gewürze & Kräuter",
  oils_sauces: "Öle, Essig & Soßen",
  nuts_seeds: "Nüsse, Samen & Trockenfrüchte",
  frozen: "Tiefkühlkost",
  beverages: "Getränke",
  sweets_snacks: "Süßes & Snacks",
  other: "Sonstiges",
};

export function getIngredientCategoryLabel(category: string | null | undefined): string {
  if (!category) return INGREDIENT_CATEGORY_LABELS.other;
  return INGREDIENT_CATEGORY_LABELS[category] ?? INGREDIENT_CATEGORY_LABELS.other;
}

/**
 * Merge non-consecutive ingredients sharing the same `group_name`, move ungrouped
 * ingredients into a single bucket at the end ("Weitere Zutaten" when mixed with
 * named groups), and sort inside every bucket by ingredient category then A-Z.
 */
export function groupAndSortIngredients<
  T extends { ingredient_name: string; group_name?: string | null; category?: string | null },
>(items: T[]): { groupName: string | null; items: T[] }[] {
  const namedBuckets = new Map<string, { displayName: string; items: T[] }>();
  const ungrouped: T[] = [];

  for (const item of items) {
    const rawGroup = item.group_name?.trim() || "";
    if (!rawGroup) {
      ungrouped.push(item);
      continue;
    }
    const normKey = rawGroup.toLowerCase();
    const existing = namedBuckets.get(normKey);
    if (existing) {
      existing.items.push(item);
    } else {
      namedBuckets.set(normKey, { displayName: rawGroup, items: [item] });
    }
  }

  const sortBucket = (list: T[]) =>
    [...list].sort((a, b) => {
      const catA = INGREDIENT_CATEGORY_ORDER[a.category ?? "other"] ?? 999;
      const catB = INGREDIENT_CATEGORY_ORDER[b.category ?? "other"] ?? 999;
      if (catA !== catB) return catA - catB;
      return a.ingredient_name.localeCompare(b.ingredient_name, "de", { sensitivity: "base" });
    });

  const result: { groupName: string | null; items: T[] }[] = [];
  for (const bucket of namedBuckets.values()) {
    result.push({
      groupName: bucket.displayName,
      items: sortBucket(bucket.items),
    });
  }

  if (ungrouped.length > 0) {
    result.push({
      groupName: namedBuckets.size > 0 ? "Weitere Zutaten" : null,
      items: sortBucket(ungrouped),
    });
  }

  return result;
}
