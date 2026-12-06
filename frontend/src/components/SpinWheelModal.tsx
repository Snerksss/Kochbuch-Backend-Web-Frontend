import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Dices, ExternalLink, RotateCw, Sparkles, X } from "lucide-react";
import type { RecipeSummary } from "../types";
import { difficultyLabel, formatDuration, getImageUrl } from "../utils/format";

interface SpinWheelModalProps {
  recipes: RecipeSummary[];
  onClose: () => void;
}

const SLICE_COLORS = [
  "#ea580c",
  "#d97706",
  "#059669",
  "#0284c7",
  "#7c3aed",
  "#db2777",
  "#dc2626",
  "#0d9488",
  "#ca8a04",
  "#4f46e5",
];

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function describeSlice(cx: number, cy: number, r: number, startAngle: number, endAngle: number) {
  const start = polarToCartesian(cx, cy, r, endAngle);
  const end = polarToCartesian(cx, cy, r, startAngle);
  const largeArc = endAngle - startAngle <= 180 ? "0" : "1";
  return `M ${cx} ${cy} L ${start.x} ${start.y} A ${r} ${r} 0 ${largeArc} 0 ${end.x} ${end.y} Z`;
}

export function SpinWheelModal({ recipes, onClose }: SpinWheelModalProps) {
  const navigate = useNavigate();
  const [rotation, setRotation] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const [winner, setWinner] = useState<RecipeSummary | null>(null);

  // Cap visible wheel slices at 16 for readability, randomly sampling if more
  const wheelItems = useMemo(() => {
    if (recipes.length <= 16) return recipes;
    const copy = [...recipes];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy.slice(0, 16);
  }, [recipes]);

  const sliceAngle = wheelItems.length > 0 ? 360 / wheelItems.length : 360;

  const spin = () => {
    if (spinning || wheelItems.length === 0) return;
    setSpinning(true);
    setWinner(null);

    const chosenIndex = Math.floor(Math.random() * wheelItems.length);
    // Pointer is at top (0 deg). Center of slice i is at (i + 0.5) * sliceAngle.
    // To bring slice i to 0 deg, wheel must rotate to -(i + 0.5) * sliceAngle (mod 360).
    const targetMod = (360 - ((chosenIndex + 0.5) * sliceAngle) % 360) % 360;
    const currentMod = ((rotation % 360) + 360) % 360;
    const delta = (targetMod - currentMod + 360) % 360;
    const extraSpins = (5 + Math.floor(Math.random() * 3)) * 360;
    const nextRotation = rotation + extraSpins + delta;

    setRotation(nextRotation);
    window.setTimeout(() => {
      setSpinning(false);
      setWinner(wheelItems[chosenIndex]);
    }, 4200);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/60 p-4 backdrop-blur-sm">
      <div className="relative w-full max-w-2xl rounded-3xl bg-white dark:bg-stone-900 p-6 shadow-2xl border border-stone-200 dark:border-stone-800 max-h-[92vh] overflow-y-auto">
        <button
          type="button"
          onClick={onClose}
          className="absolute right-4 top-4 rounded-full p-2 text-stone-400 hover:bg-stone-100 dark:hover:bg-stone-800 hover:text-stone-700 dark:hover:text-stone-200 cursor-pointer"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="text-center mb-5">
          <div className="inline-flex items-center gap-2 rounded-full bg-orange-100 dark:bg-orange-950 px-3 py-1 text-xs font-semibold text-orange-700 dark:text-orange-300 mb-2">
            <Dices className="h-3.5 w-3.5" />
            Zufalls-Glücksrad ({recipes.length} Rezepte)
          </div>
          <h2 className="text-2xl font-bold text-stone-900 dark:text-stone-100">Was kochen wir heute?</h2>
        </div>

        {wheelItems.length === 0 ? (
          <p className="py-12 text-center text-stone-500">
            Keine Rezepte in den aktuellen Suchergebnissen vorhanden.
          </p>
        ) : (
          <div className="flex flex-col items-center">
            {/* Wheel Container */}
            <div className="relative w-[300px] h-[300px] sm:w-[360px] sm:h-[360px] flex items-center justify-center">
              {/* Top Pointer */}
              <div className="absolute -top-2 left-1/2 -translate-x-1/2 z-20">
                <div className="w-0 h-0 border-l-[14px] border-r-[14px] border-t-[24px] border-l-transparent border-r-transparent border-t-stone-900 dark:border-t-stone-100 drop-shadow-md" />
              </div>

              {/* Rotating SVG */}
              <svg
                viewBox="0 0 360 360"
                className="w-full h-full drop-shadow-xl"
                style={{
                  transform: `rotate(${rotation}deg)`,
                  transition: spinning ? "transform 4.1s cubic-bezier(0.15, 0.85, 0.2, 1)" : "none",
                }}
              >
                <circle cx="180" cy="180" r="174" fill="#1c1917" />
                {wheelItems.length === 1 ? (
                  <g>
                    <circle cx="180" cy="180" r="168" fill={SLICE_COLORS[0]} />
                    <text
                      x="180"
                      y="180"
                      textAnchor="middle"
                      fill="white"
                      fontSize="16"
                      fontWeight="700"
                    >
                      {wheelItems[0].title.slice(0, 22)}
                    </text>
                  </g>
                ) : (
                  wheelItems.map((recipe, idx) => {
                    const start = idx * sliceAngle;
                    const end = (idx + 1) * sliceAngle;
                    const mid = start + sliceAngle / 2;
                    const labelPos = polarToCartesian(180, 180, 112, mid);
                    const labelText =
                      recipe.title.length > 16 ? `${recipe.title.slice(0, 15)}…` : recipe.title;

                    return (
                      <g key={recipe.id}>
                        <path
                          d={describeSlice(180, 180, 168, start, end)}
                          fill={SLICE_COLORS[idx % SLICE_COLORS.length]}
                          stroke="#ffffff"
                          strokeWidth="2"
                        />
                        <text
                          x={labelPos.x}
                          y={labelPos.y}
                          fill="#ffffff"
                          fontSize={wheelItems.length > 10 ? "10" : "12"}
                          fontWeight="700"
                          textAnchor="middle"
                          dominantBaseline="middle"
                          transform={`rotate(${mid - 90}, ${labelPos.x}, ${labelPos.y})`}
                        >
                          {labelText}
                        </text>
                      </g>
                    );
                  })
                )}
                <circle cx="180" cy="180" r="24" fill="#ffffff" stroke="#1c1917" strokeWidth="4" />
              </svg>
            </div>

            <button
              type="button"
              onClick={spin}
              disabled={spinning}
              className="mt-6 inline-flex items-center gap-2 rounded-2xl bg-gradient-to-r from-orange-600 to-amber-500 px-8 py-3 text-base font-bold text-white shadow-lg hover:from-orange-700 hover:to-amber-600 disabled:opacity-60 active:scale-[0.98] transition cursor-pointer"
            >
              <RotateCw className={`h-5 w-5 ${spinning ? "animate-spin" : ""}`} />
              {spinning ? "Glücksrad dreht..." : winner ? "Nochmal drehen!" : "Jetzt drehen!"}
            </button>

            {winner && !spinning && (
              <div className="mt-6 w-full rounded-2xl border-2 border-orange-200 bg-orange-50/70 p-4 flex flex-col sm:flex-row items-center gap-4">
                {winner.cover_image_id && (
                  <img
                    src={getImageUrl(winner.cover_image_id, "thumb")}
                    alt={winner.title}
                    className="h-20 w-20 rounded-xl object-cover shrink-0"
                  />
                )}
                <div className="flex-1 text-center sm:text-left">
                  <div className="inline-flex items-center gap-1 text-xs font-bold uppercase tracking-wider text-orange-600">
                    <Sparkles className="h-3.5 w-3.5" />
                    Gewonnen!
                  </div>
                  <h3 className="text-lg font-bold text-stone-900">{winner.title}</h3>
                  <p className="text-sm text-stone-600">
                    {difficultyLabel(winner.difficulty)} · {formatDuration(winner.total_time_minutes)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    navigate(`/recipes/${winner.id}`);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-stone-800 cursor-pointer shrink-0"
                >
                  Rezept öffnen
                  <ExternalLink className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
