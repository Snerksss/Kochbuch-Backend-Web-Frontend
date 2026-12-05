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

export interface Ingredient {
  id: string;
  name: string;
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
  is_pantry_staple: boolean;
  amount: number;
  unit: string;
  note: string | null;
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
