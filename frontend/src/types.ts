export interface User {
  id: string;
  email: string;
  display_name: string;
  avatar_image_id: string | null;
  created_at: string;
}

export interface TokenResponse {
  access_token: string;
  refresh_token: string;
  token_type: string;
  user: User;
}

export interface ValidateRegistrationKeyResponse {
  registration_token: string;
  expires_at: string;
}

export interface RegistrationKeyInfo {
  registration_key: string;
  created_at: string;
  used_count: number;
}

export interface Household {
  id: string;
  name: string;
  role: string;
  member_count: number;
  created_at: string;
}

export interface HouseholdResponseExtra {
  deleted_at: string;
}

export interface TrashedHousehold {
  id: string;
  name: string;
  role: string;
  member_count: number;
  recipe_count: number;
  created_at: string;
  deleted_at: string;
  purge_at: string;
  days_remaining: number;
}

export interface HouseholdMember {
  user_id: string;
  display_name: string;
  email: string;
  avatar_image_id: string | null;
  role: string;
  joined_at: string;
}

export interface InviteResponse {
  invite_code: string;
  expires_at: string;
}

export interface IngredientCategory {
  key: string;
  label: string;
  sort_order: number;
}

export interface Ingredient {
  id: string;
  name: string;
  category: string;
  is_pantry_staple: boolean;
  is_global: boolean;
}

export interface Label {
  id: string;
  name: string;
  color: string;
  is_default: boolean;
}

export interface Equipment {
  id: string;
  name: string;
  is_default: boolean;
}

export type Difficulty = "easy" | "medium" | "hard";
export type YieldType = "servings" | "count";
export type TimeMode = "manual" | "auto";
export type RecipeStatus = "draft" | "published";
export type IngredientFilterMode = "whitelist" | "blacklist" | "mix";

export interface RecipeIngredient {
  id: string;
  ingredient_id: string;
  ingredient_name: string;
  category: string;
  is_pantry_staple: boolean;
  amount: number;
  unit: string;
  note: string | null;
  group_name: string | null;
  sort_order: number;
}

export interface RecipeStepIngredient {
  id: string;
  recipe_ingredient_id: string;
  ingredient_id: string;
  ingredient_name: string;
  unit: string;
  base_ingredient_amount: number;
  allocation_mode: "percent" | "amount";
  allocation_value: number;
  resolved_amount: number;
  placeholder_key: string;
}

export interface RecipeStep {
  id: string;
  step_number: number;
  group_name: string | null;
  title: string | null;
  instruction: string;
  duration_minutes: number | null;
  duration_type: "active" | "passive";
  step_ingredients: RecipeStepIngredient[];
  image_ids: string[];
}

export interface RecipeSummary {
  id: string;
  household_id: string;
  status: RecipeStatus;
  title: string;
  description: string | null;
  cover_image_id: string | null;
  yield_type: YieldType;
  yield_value: number;
  yield_unit: string;
  difficulty: Difficulty;
  time_mode: TimeMode;
  total_time_minutes: number | null;
  average_rating: number | null;
  rating_count: number;
  my_rating: number | null;
  labels: Label[];
  equipment: Equipment[];
  ingredient_count: number;
  step_count: number;
  last_cooked_at: string | null;
  cook_count: number;
  created_at: string;
  updated_at: string;
}

export interface RecipeDetail extends RecipeSummary {
  prep_time_minutes: number | null;
  cook_time_minutes: number | null;
  ingredients: RecipeIngredient[];
  steps: RecipeStep[];
}

export interface RecipeIngredientInput {
  client_id?: string;
  ingredient_id: string;
  amount: number;
  unit: string;
  note?: string | null;
  group_name?: string | null;
  sort_order?: number;
}

export interface RecipeStepIngredientInput {
  recipe_ingredient_ref: string;
  allocation_mode: "percent" | "amount";
  allocation_value: number;
  placeholder_key: string;
}

export interface RecipeStepInput {
  step_number: number;
  group_name?: string | null;
  title?: string | null;
  instruction: string;
  duration_minutes?: number | null;
  duration_type: "active" | "passive";
  step_ingredients: RecipeStepIngredientInput[];
  image_ids: string[];
}

export interface RecipePayload {
  title: string;
  description?: string | null;
  status: RecipeStatus;
  cover_image_id?: string | null;
  yield_type: YieldType;
  yield_value: number;
  yield_unit: string;
  difficulty: Difficulty;
  time_mode: TimeMode;
  prep_time_minutes?: number | null;
  cook_time_minutes?: number | null;
  total_time_minutes?: number | null;
  label_ids: string[];
  equipment_ids: string[];
  ingredients: RecipeIngredientInput[];
  steps: RecipeStepInput[];
}

export interface UploadedImage {
  id: string;
  width: number;
  height: number;
  mime_type: string;
  created_at: string;
}

export type RecipeNoteType = "note" | "cooked";

export interface RecipeNote {
  id: string;
  recipe_id: string;
  author_id: string | null;
  author_name: string | null;
  author_avatar_image_id: string | null;
  note_type: RecipeNoteType;
  content: string;
  cooked_at: string | null;
  created_at: string;
  updated_at: string;
}

export type ShareDurationPreset = "24h" | "7d" | "30d" | "never" | "custom";

export interface RecipeShareLink {
  id: string;
  recipe_id: string;
  token: string;
  share_path: string;
  label: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  is_active: boolean;
  access_count: number;
  last_accessed_at: string | null;
  created_at: string;
}

export interface PublicSharedRecipe {
  title: string;
  description: string | null;
  cover_image_id: string | null;
  yield_type: YieldType;
  yield_value: number;
  yield_unit: string;
  difficulty: Difficulty;
  time_mode: TimeMode;
  prep_time_minutes: number | null;
  cook_time_minutes: number | null;
  total_time_minutes: number | null;
  labels: Label[];
  equipment: Equipment[];
  ingredients: RecipeIngredient[];
  steps: RecipeStep[];
  expires_at: string | null;
  shared_at: string;
}

export interface ShoppingListItem {
  id: string;
  ingredient_id: string | null;
  display_name: string;
  category: string;
  category_label: string;
  is_pantry_staple: boolean;
  amount: number | null;
  unit: string | null;
  note: string | null;
  is_checked: boolean;
  source_recipe_id: string | null;
  source_recipe_title: string | null;
  created_at: string;
  updated_at: string;
}

export interface ShoppingListResponse {
  items: ShoppingListItem[];
  unchecked_count: number;
  checked_count: number;
}

export interface ShoppingListFromRecipeResponse {
  added_count: number;
  merged_count: number;
  skipped_pantry_count: number;
  items: ShoppingListItem[];
}

export interface ImportedRecipeOutcome {
  index: number;
  recipe_id: string;
  title: string;
  status: RecipeStatus;
}

export interface SkippedDuplicateRecipeOutcome {
  index: number;
  title: string;
  status: RecipeStatus;
  existing_recipe_id: string;
  existing_recipe_title: string;
  ingredient_count: number;
  step_count: number;
}

export interface CookbookImportResult {
  imported_recipes: number;
  skipped_duplicates_count: number;
  imported_images: number;
  created_ingredients: number;
  created_labels: number;
  created_equipment: number;
  added_recipes: ImportedRecipeOutcome[];
  skipped_duplicates: SkippedDuplicateRecipeOutcome[];
}

export interface PaginatedRecipesResult {
  items: RecipeSummary[];
  totalCount: number;
  limit: number;
  offset: number;
  hasMore: boolean;
}
