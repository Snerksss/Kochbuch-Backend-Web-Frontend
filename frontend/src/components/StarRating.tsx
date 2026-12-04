import { useState } from "react";
import { Star } from "lucide-react";

interface StarRatingProps {
  value: number | null;
  count?: number;
  interactive?: boolean;
  size?: "sm" | "md" | "lg";
  onChange?: (rating: number) => void;
}

export function StarRating({
  value,
  count,
  interactive = false,
  size = "md",
  onChange,
}: StarRatingProps) {
  const [hovered, setHovered] = useState<number | null>(null);
  const display = hovered ?? value ?? 0;

  const iconSize = size === "sm" ? "h-3.5 w-3.5" : size === "lg" ? "h-6 w-6" : "h-4 w-4";

  return (
    <div className="inline-flex items-center gap-1">
      <div className="flex items-center gap-0.5">
        {[1, 2, 3, 4, 5].map((star) => {
          const filled = star <= Math.round(display);
          return (
            <button
              key={star}
              type="button"
              disabled={!interactive}
              onMouseEnter={() => interactive && setHovered(star)}
              onMouseLeave={() => interactive && setHovered(null)}
              onClick={() => interactive && onChange?.(star)}
              className={`${
                interactive ? "cursor-pointer hover:scale-110 transition-transform" : "cursor-default"
              }`}
              aria-label={`${star} Sterne`}
            >
              <Star
                className={`${iconSize} ${
                  filled ? "fill-amber-400 text-amber-400" : "text-stone-300 dark:text-stone-600"
                }`}
              />
            </button>
          );
        })}
      </div>
      {value != null && (
        <span className="text-xs font-medium text-stone-600 dark:text-stone-400 ml-0.5">
          {value.toFixed(1)}
          {count != null ? ` (${count})` : ""}
        </span>
      )}
    </div>
  );
}
