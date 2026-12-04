import type { RecipeStepIngredient } from "../types";
import { formatAmount } from "../utils/format";

interface StepTextRendererProps {
  instruction: string;
  stepIngredients: RecipeStepIngredient[];
  scaleFactor: number;
  large?: boolean;
}

/**
 * Replaces {{KEY}} placeholders in a step instruction with live-scaled ingredient badges.
 */
export function StepTextRenderer({
  instruction,
  stepIngredients,
  scaleFactor,
  large = false,
}: StepTextRendererProps) {
  const map = new Map<string, RecipeStepIngredient>();
  for (const si of stepIngredients) {
    map.set(si.placeholder_key, si);
  }

  const parts = instruction.split(/(\{\{[^}]+\}\})/g);

  return (
    <p
      className={`whitespace-pre-wrap leading-relaxed text-stone-700 dark:text-stone-300 ${
        large ? "text-lg sm:text-xl leading-9" : "text-sm sm:text-base"
      }`}
    >
      {parts.map((part, idx) => {
        const match = part.match(/^\{\{([^}]+)\}\}$/);
        if (!match) {
          return <span key={idx}>{part}</span>;
        }
        const key = match[1];
        const ing = map.get(key);
        if (!ing) {
          return (
            <span
              key={idx}
              className="mx-0.5 inline-flex items-center rounded-md bg-stone-200 dark:bg-stone-800 px-1.5 py-0.5 text-xs font-medium text-stone-700 dark:text-stone-300"
            >
              {key}
            </span>
          );
        }
        const scaledAmount = ing.resolved_amount * scaleFactor;
        return (
          <span
            key={idx}
            className={`mx-1 inline-flex items-baseline gap-1 rounded-lg border border-orange-200 dark:border-orange-800/70 bg-orange-50 dark:bg-orange-950/60 px-2 py-0.5 font-semibold text-orange-900 dark:text-orange-200 shadow-2xs ${
              large ? "text-base sm:text-lg" : "text-xs sm:text-sm"
            }`}
          >
            <span className="text-orange-700 dark:text-orange-400">
              {formatAmount(scaledAmount)} {ing.unit}
            </span>
            <span>{ing.ingredient_name}</span>
          </span>
        );
      })}
    </p>
  );
}
