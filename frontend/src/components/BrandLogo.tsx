const RESTAURANT_PATH =
  "M8.1,13.34l2.83,-2.83L3.91,3.5c-1.56,1.56 -1.56,4.09 0,5.66l4.19,4.18zM14.88,11.53c1.53,0.71 3.68,0.21 5.27,-1.38 1.91,-1.91 2.28,-4.65 0.81,-6.12 -1.46,-1.46 -4.2,-1.1 -6.12,0.81 -1.59,1.59 -2.09,3.74 -1.38,5.27L3.7,19.87l1.41,1.41L12,14.41l6.88,6.88 1.41,-1.41L13.41,13l1.47,-1.47z";

export function RestaurantMark({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d={RESTAURANT_PATH} />
    </svg>
  );
}

export function BrandLogo({
  size = "sm",
  className = "",
}: {
  size?: "sm" | "lg";
  className?: string;
}) {
  const boxClass =
    size === "lg"
      ? "h-14 w-14 rounded-2xl shadow-md"
      : "h-9 w-9 rounded-xl shadow-sm";
  const iconClass = size === "lg" ? "h-8 w-8" : "h-5 w-5";

  return (
    <div
      className={`flex items-center justify-center bg-[#EA580C] text-white ${boxClass} ${className}`}
    >
      <RestaurantMark className={iconClass} />
    </div>
  );
}

export function RecipeImagePlaceholder({
  className = "",
  iconClassName = "h-12 w-12",
}: {
  className?: string;
  iconClassName?: string;
}) {
  return (
    <div
      className={`flex h-full w-full items-center justify-center bg-[#FFEDD5] dark:bg-[#7C2D12] ${className}`}
    >
      <RestaurantMark
        className={`${iconClassName} text-[#EA580C]/50 dark:text-[#FB923C]/50`}
      />
    </div>
  );
}
