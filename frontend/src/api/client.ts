import type {
  CookbookImportResult,
  Equipment,
  Household,
  HouseholdMember,
  Ingredient,
  IngredientCategory,
  IngredientFilterMode,
  InviteResponse,
  Label,
  PaginatedRecipesResult,
  PublicSharedRecipe,
  RecipeDetail,
  RecipeNote,
  RecipeNoteType,
  RecipePayload,
  RecipeShareLink,
  RecipeSummary,
  RegistrationKeyInfo,
  ShareDurationPreset,
  ShoppingListFromRecipeResponse,
  ShoppingListItem,
  ShoppingListResponse,
  TokenResponse,
  TrashedHousehold,
  UploadedImage,
  User,
  ValidateRegistrationKeyResponse,
} from "../types";

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/$/, "");
const ACCESS_TOKEN_KEY = "rezepte_access_token";
const HOUSEHOLD_ID_KEY = "rezepte_household_id";

export function getStoredToken(): string | null {
  return localStorage.getItem(ACCESS_TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) {
    localStorage.setItem(ACCESS_TOKEN_KEY, token);
  } else {
    localStorage.removeItem(ACCESS_TOKEN_KEY);
  }
}

export function getStoredHouseholdId(): string | null {
  return localStorage.getItem(HOUSEHOLD_ID_KEY);
}

export function setStoredHouseholdId(id: string | null): void {
  if (id) {
    localStorage.setItem(HOUSEHOLD_ID_KEY, id);
  } else {
    localStorage.removeItem(HOUSEHOLD_ID_KEY);
  }
}

let refreshPromise: Promise<string | null> | null = null;

async function tryRefreshAccessToken(): Promise<string | null> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    try {
      const resp = await fetch(`${API_BASE}/api/v1/auth/refresh`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      if (!resp.ok) {
        setStoredToken(null);
        return null;
      }
      const data: TokenResponse = await resp.json();
      setStoredToken(data.access_token);
      return data.access_token;
    } catch {
      return null;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function requestRaw(
  path: string,
  options: RequestInit = {},
  retryOn401 = true
): Promise<Response> {
  const headers = new Headers(options.headers);
  const token = getStoredToken();
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  const hhId = getStoredHouseholdId();
  if (hhId) {
    headers.set("X-Household-Id", hhId);
  }
  if (!(options.body instanceof FormData) && options.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const resp = await fetch(`${API_BASE}/api/v1${path}`, {
    ...options,
    headers,
    credentials: "include",
  });

  if (resp.status === 401 && retryOn401 && !path.startsWith("/auth/")) {
    const newToken = await tryRefreshAccessToken();
    if (newToken) {
      return requestRaw(path, options, false);
    }
  }

  if (!resp.ok) {
    let detail = `Fehler (${resp.status})`;
    try {
      const errBody = await resp.json();
      if (errBody?.detail) {
        detail = typeof errBody.detail === "string" ? errBody.detail : JSON.stringify(errBody.detail);
      }
    } catch {
      // ignore json parse error
    }
    throw new ApiError(resp.status, detail);
  }

  return resp;
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  retryOn401 = true
): Promise<T> {
  const resp = await requestRaw(path, options, retryOn401);
  if (resp.status === 204) {
    return undefined as T;
  }
  return resp.json() as Promise<T>;
}

export interface RecipeListParams {
  q?: string;
  status?: "published" | "draft" | "all";
  label_ids?: string[];
  equipment_ids?: string[];
  ingredient_ids?: string[];
  ingredient_mode?: IngredientFilterMode;
  ignore_pantry_staples?: boolean;
  difficulty?: string;
  max_time?: number;
  min_rating?: number;
  limit?: number;
  offset?: number;
}

function buildRecipeListPath(params: RecipeListParams = {}): string {
  const sp = new URLSearchParams();
  if (params.q) sp.set("q", params.q);
  if (params.status) sp.set("status", params.status);
  params.label_ids?.forEach((id) => sp.append("label_ids", id));
  params.equipment_ids?.forEach((id) => sp.append("equipment_ids", id));
  params.ingredient_ids?.forEach((id) => sp.append("ingredient_ids", id));
  if (params.ingredient_mode) sp.set("ingredient_mode", params.ingredient_mode);
  if (params.ignore_pantry_staples) sp.set("ignore_pantry_staples", "true");
  if (params.difficulty) sp.set("difficulty", params.difficulty);
  if (params.max_time) sp.set("max_time", String(params.max_time));
  if (params.min_rating) sp.set("min_rating", String(params.min_rating));
  if (params.limit != null) sp.set("limit", String(params.limit));
  if (params.offset != null) sp.set("offset", String(params.offset));
  const qs = sp.toString();
  return `/recipes${qs ? `?${qs}` : ""}`;
}

export const api = {
  // Auth
  validateRegistrationKey: (registration_key: string) =>
    request<ValidateRegistrationKeyResponse>(
      "/auth/register/validate-key",
      { method: "POST", body: JSON.stringify({ registration_key }) },
      false
    ),

  register: (body: {
    registration_token: string;
    email: string;
    password: string;
    display_name: string;
    household_name?: string;
  }) => request<TokenResponse>("/auth/register", { method: "POST", body: JSON.stringify(body) }, false),

  getRegistrationKey: () => request<RegistrationKeyInfo>("/auth/registration-key"),

  regenerateRegistrationKey: () =>
    request<RegistrationKeyInfo>("/auth/registration-key/regenerate", { method: "POST" }),

  login: (body: { email: string; password: string }) =>
    request<TokenResponse>("/auth/login", { method: "POST", body: JSON.stringify(body) }, false),

  logout: () => request<void>("/auth/logout", { method: "POST" }),
  logoutAll: () => request<void>("/auth/logout-all", { method: "POST" }),
  me: () => request<User>("/auth/me"),
  updateProfile: (body: {
    display_name?: string;
    email?: string;
    avatar_image_id?: string | null;
    current_password?: string;
  }) => request<User>("/auth/me", { method: "PATCH", body: JSON.stringify(body) }),
  changePassword: (body: {
    current_password: string;
    new_password: string;
    logout_other_sessions?: boolean;
  }) => request<void>("/auth/me/password", { method: "PUT", body: JSON.stringify(body) }),

  // Households
  listHouseholds: () => request<Household[]>("/households"),
  listTrashedHouseholds: () => request<TrashedHousehold[]>("/households/trash"),
  createHousehold: (name: string) =>
    request<Household>("/households", { method: "POST", body: JSON.stringify({ name }) }),
  deleteHousehold: (householdId: string) =>
    request<TrashedHousehold>(`/households/${householdId}`, { method: "DELETE" }),
  restoreHousehold: (householdId: string) =>
    request<Household>(`/households/${householdId}/restore`, { method: "POST" }),
  permanentlyDeleteHousehold: (householdId: string) =>
    request<void>(`/households/${householdId}/permanent`, { method: "DELETE" }),
  listMembers: (householdId: string) =>
    request<HouseholdMember[]>(`/households/${householdId}/members`),
  createInvite: (householdId: string) =>
    request<InviteResponse>(`/households/${householdId}/invites`, { method: "POST" }),
  joinHousehold: (invite_code: string) =>
    request<Household>("/households/join", {
      method: "POST",
      body: JSON.stringify({ invite_code }),
    }),
  removeMember: (householdId: string, userId: string) =>
    request<void>(`/households/${householdId}/members/${userId}`, { method: "DELETE" }),

  // Catalog
  listIngredientCategories: () =>
    request<IngredientCategory[]>("/catalog/ingredient-categories"),
  listIngredients: (q?: string, category?: string) => {
    const sp = new URLSearchParams();
    if (q) sp.set("q", q);
    if (category) sp.set("category", category);
    const qs = sp.toString();
    return request<Ingredient[]>(`/catalog/ingredients${qs ? `?${qs}` : ""}`);
  },
  createIngredient: (body: {
    name: string;
    category?: string;
    is_pantry_staple?: boolean;
    scope?: "household" | "global";
  }) =>
    request<Ingredient>("/catalog/ingredients", {
      method: "POST",
      body: JSON.stringify({
        name: body.name,
        category: body.category ?? "other",
        is_pantry_staple: body.is_pantry_staple ?? false,
        scope: body.scope ?? "household",
      }),
    }),

  listLabels: () => request<Label[]>("/catalog/labels"),
  createLabel: (name: string, color: string) =>
    request<Label>("/catalog/labels", { method: "POST", body: JSON.stringify({ name, color }) }),
  deleteLabel: (id: string) => request<void>(`/catalog/labels/${id}`, { method: "DELETE" }),

  listEquipment: () => request<Equipment[]>("/catalog/equipment"),
  createEquipment: (name: string) =>
    request<Equipment>("/catalog/equipment", { method: "POST", body: JSON.stringify({ name }) }),
  deleteEquipment: (id: string) => request<void>(`/catalog/equipment/${id}`, { method: "DELETE" }),

  // Recipes
  listRecipes: (params: RecipeListParams = {}) =>
    request<RecipeSummary[]>(buildRecipeListPath(params)),

  listRecipesPage: async (params: RecipeListParams = {}): Promise<PaginatedRecipesResult> => {
    const resp = await requestRaw(buildRecipeListPath(params));
    const items: RecipeSummary[] = await resp.json();
    const limit = parseInt(resp.headers.get("X-Limit") ?? "", 10) || (params.limit ?? 50);
    const offset = parseInt(resp.headers.get("X-Offset") ?? "", 10) || (params.offset ?? 0);
    const rawTotal = resp.headers.get("X-Total-Count");
    const totalCount =
      rawTotal != null && rawTotal !== ""
        ? parseInt(rawTotal, 10)
        : offset + items.length;
    const hasMoreHeader = resp.headers.get("X-Has-More");
    const hasMore =
      hasMoreHeader != null ? hasMoreHeader === "true" : offset + items.length < totalCount;
    return { items, totalCount, limit, offset, hasMore };
  },
  getRecipe: (id: string) => request<RecipeDetail>(`/recipes/${id}`),
  createRecipe: (payload: RecipePayload) =>
    request<RecipeDetail>("/recipes", { method: "POST", body: JSON.stringify(payload) }),
  updateRecipe: (id: string, payload: Partial<RecipePayload>) =>
    request<RecipeDetail>(`/recipes/${id}`, { method: "PUT", body: JSON.stringify(payload) }),
  deleteRecipe: (id: string) => request<void>(`/recipes/${id}`, { method: "DELETE" }),
  rateRecipe: (id: string, rating: number) =>
    request<{ recipe_id: string; my_rating: number; average_rating: number; rating_count: number }>(
      `/recipes/${id}/rating`,
      { method: "PUT", body: JSON.stringify({ rating }) }
    ),

  // Recipe Notes & Cooking Log
  listRecipeNotes: (recipeId: string) => request<RecipeNote[]>(`/recipes/${recipeId}/notes`),
  createRecipeNote: (
    recipeId: string,
    body: { content?: string; note_type?: RecipeNoteType; cooked_at?: string | null }
  ) =>
    request<RecipeNote>(`/recipes/${recipeId}/notes`, {
      method: "POST",
      body: JSON.stringify({
        content: body.content ?? "",
        note_type: body.note_type ?? "note",
        cooked_at: body.cooked_at ?? null,
      }),
    }),
  updateRecipeNote: (
    recipeId: string,
    noteId: string,
    body: { content?: string; note_type?: RecipeNoteType; cooked_at?: string | null }
  ) =>
    request<RecipeNote>(`/recipes/${recipeId}/notes/${noteId}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  deleteRecipeNote: (recipeId: string, noteId: string) =>
    request<void>(`/recipes/${recipeId}/notes/${noteId}`, { method: "DELETE" }),

  // Public Share Links
  listShareLinks: (recipeId: string) =>
    request<RecipeShareLink[]>(`/recipes/${recipeId}/shares`),
  createShareLink: (
    recipeId: string,
    body: { duration_preset: ShareDurationPreset; expires_at?: string | null; label?: string | null }
  ) =>
    request<RecipeShareLink>(`/recipes/${recipeId}/shares`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  revokeShareLink: (recipeId: string, shareId: string) =>
    request<RecipeShareLink>(`/recipes/${recipeId}/shares/${shareId}/revoke`, {
      method: "POST",
    }),
  deleteShareLink: (recipeId: string, shareId: string) =>
    request<void>(`/recipes/${recipeId}/shares/${shareId}`, { method: "DELETE" }),

  getPublicSharedRecipe: async (token: string): Promise<PublicSharedRecipe> => {
    const resp = await fetch(`${API_BASE}/api/v1/share/${encodeURIComponent(token)}`, {
      method: "GET",
    });
    if (!resp.ok) {
      let detail = `Freigabe nicht gefunden (${resp.status})`;
      try {
        const errBody = await resp.json();
        if (errBody?.detail && typeof errBody.detail === "string") {
          detail = errBody.detail;
        }
      } catch {
        // ignore
      }
      throw new ApiError(resp.status, detail);
    }
    return resp.json() as Promise<PublicSharedRecipe>;
  },

  // Shopping List
  getShoppingList: () => request<ShoppingListResponse>("/shopping-list"),
  addShoppingItem: (body: {
    ingredient_id?: string | null;
    custom_name?: string | null;
    category?: string | null;
    amount?: number | null;
    unit?: string | null;
    note?: string | null;
    merge_existing?: boolean;
  }) =>
    request<ShoppingListItem>("/shopping-list/items", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  addRecipeToShoppingList: (
    recipeId: string,
    body: {
      scale_factor: number;
      exclude_pantry_staples: boolean;
      recipe_ingredient_ids?: string[];
    }
  ) =>
    request<ShoppingListFromRecipeResponse>(`/shopping-list/from-recipe/${recipeId}`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateShoppingItem: (
    itemId: string,
    body: {
      custom_name?: string;
      category?: string;
      amount?: number;
      unit?: string;
      note?: string;
      is_checked?: boolean;
    }
  ) =>
    request<ShoppingListItem>(`/shopping-list/items/${itemId}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  deleteShoppingItem: (itemId: string) =>
    request<void>(`/shopping-list/items/${itemId}`, { method: "DELETE" }),
  clearCheckedShoppingItems: () =>
    request<{ deleted_count: number }>("/shopping-list/checked", { method: "DELETE" }),
  clearShoppingList: () =>
    request<{ deleted_count: number }>("/shopping-list", { method: "DELETE" }),

  // Images
  uploadImage: (file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    return request<UploadedImage>("/images", { method: "POST", body: fd });
  },
  deleteImage: (id: string) => request<void>(`/images/${id}`, { method: "DELETE" }),

  // Cookbook Export & Import
  downloadCookbookFile: async (type: "pdf" | "zip"): Promise<{ blob: Blob; filename: string }> => {
    const headers = new Headers();
    const token = getStoredToken();
    if (token) headers.set("Authorization", `Bearer ${token}`);
    const hhId = getStoredHouseholdId();
    if (hhId) headers.set("X-Household-Id", hhId);

    const resp = await fetch(`${API_BASE}/api/v1/cookbook/export/${type}`, {
      method: "GET",
      headers,
      credentials: "include",
    });
    if (!resp.ok) {
      throw new ApiError(resp.status, `Export fehlgeschlagen (${resp.status})`);
    }
    const cd = resp.headers.get("Content-Disposition") ?? "";
    const match = cd.match(/filename="([^"]+)"/);
    const filename = match?.[1] ?? `kochbuch.${type}`;
    const blob = await resp.blob();
    return { blob, filename };
  },

  importCookbookZip: (
    file: File,
    options?: { only_indices?: number[]; allow_duplicates?: boolean }
  ) => {
    const fd = new FormData();
    fd.append("file", file);
    const sp = new URLSearchParams();
    options?.only_indices?.forEach((idx) => sp.append("only_indices", String(idx)));
    if (options?.allow_duplicates) {
      sp.set("allow_duplicates", "true");
    }
    const qs = sp.toString();
    return request<CookbookImportResult>(`/cookbook/import/zip${qs ? `?${qs}` : ""}`, {
      method: "POST",
      body: fd,
    });
  },

  fetchAgentGuide: async (includeCatalog = true): Promise<{ text: string; filename: string }> => {
    const headers = new Headers();
    const token = getStoredToken();
    if (token) headers.set("Authorization", `Bearer ${token}`);
    const hhId = getStoredHouseholdId();
    if (hhId) headers.set("X-Household-Id", hhId);

    const resp = await fetch(
      `${API_BASE}/api/v1/cookbook/agent-guide.md?include_catalog=${includeCatalog ? "true" : "false"}&download=true`,
      {
        method: "GET",
        headers,
        credentials: "include",
      }
    );
    if (!resp.ok) {
      throw new ApiError(resp.status, `Agent-Anleitung konnte nicht geladen werden (${resp.status})`);
    }
    const cd = resp.headers.get("Content-Disposition") ?? "";
    const match = cd.match(/filename="([^"]+)"/);
    const filename = match?.[1] ?? "agent-import-guide.md";
    const text = await resp.text();
    return { text, filename };
  },
};
